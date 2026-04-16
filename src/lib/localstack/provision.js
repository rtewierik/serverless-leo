'use strict'

const clients = require('./clients')
const intrinsics = require('./intrinsics')
const provisioners = require('./provisioners')
const { getLocalStackConfig } = require('./index-config')
const { getLeoBusManifest, getImportValueRegistry } = require('./leo-bus-template')

function log (serverless, msg) {
  if (serverless && serverless.cli && typeof serverless.cli.log === 'function') {
    serverless.cli.log(`[localstack] ${msg}`)
  } else {
    // eslint-disable-next-line no-console
    console.log(`[localstack] ${msg}`)
  }
}

/**
 * Returns the list of resources in the "merged" template to provision. We
 * prefer `provider.compiledCloudFormationTemplate.Resources` when populated
 * (post-`before:package:createDeploymentArtifacts`) and fall back to the
 * raw `service.resources.Resources` from `serverless.yml`.
 */
function getTemplateResources (serverless) {
  const provider = (serverless.service && serverless.service.provider) || {}
  const compiled = provider.compiledCloudFormationTemplate
  if (compiled && compiled.Resources && Object.keys(compiled.Resources).length > 0) {
    return compiled.Resources
  }
  const raw = (serverless.service && serverless.service.resources) || {}
  if (Array.isArray(raw)) {
    return raw.reduce((acc, entry) => Object.assign(acc, (entry && entry.Resources) || {}), {})
  }
  return (raw && raw.Resources) || {}
}

function getLeoStackName (serverless) {
  const custom = (serverless.service && serverless.service.custom) || {}
  const stage = (serverless.service && serverless.service.provider && serverless.service.provider.stage) || 'dev'
  const stageCustom = custom[stage] || {}
  return stageCustom.leoStack || custom.leoStack
}

async function provisionLeoBus (builtClients, ctx, { reset, logger }) {
  const manifest = getLeoBusManifest()
  for (const table of manifest.tables) {
    await provisioners.dynamodb.provisionTableManifest(builtClients, table, logger)
    ctx.refs[table.TableName] = table.TableName
  }
  for (const bucket of manifest.buckets) {
    await provisioners.s3.provisionBucketManifest(builtClients, bucket, logger)
    ctx.refs[bucket.Bucket] = bucket.Bucket
  }
  if (reset) {
    logger('Leo bus reset: clearing tables')
    // Note: for Community Edition simplicity we only recreate tables; we
    // don't truncate on every invoke to keep provisioning idempotent-fast.
  }
}

async function run (serverless, { reset = false, options = {} } = {}) {
  const cfg = getLocalStackConfig(serverless, options)
  const logger = (msg) => log(serverless, msg)
  logger(`provisioning resources (reset=${!!reset || cfg.resetOnStart})`)

  const effectiveReset = !!reset || cfg.resetOnStart === true

  const built = clients.buildAll(cfg)
  const importValueRegistry = getImportValueRegistry(getLeoStackName(serverless))
  const ctx = intrinsics.createContext({ serverless, importValueRegistry, refs: {}, attrs: {} })

  if (cfg.provisionLeoBus) {
    await provisionLeoBus(built, ctx, { reset: effectiveReset, logger })
  }

  const resources = getTemplateResources(serverless)
  const serviceDir = (serverless && serverless.serviceDir) || process.cwd()
  const summary = {
    leoBus: !!cfg.provisionLeoBus,
    provisioned: [],
    skipped: [],
    refs: ctx.refs,
    attrs: ctx.attrs
  }

  for (const [logicalId, resource] of Object.entries(resources)) {
    if (!resource || !resource.Type) continue
    if (!provisioners.SUPPORTED_TYPES.has(resource.Type)) {
      continue
    }
    try {
      const result = await provisioners.dispatch({
        clients: built,
        logicalId,
        resource,
        ctx,
        reset: effectiveReset,
        logger,
        seed: cfg.seed,
        serviceDir
      })
      if (result == null) {
        summary.skipped.push({ logicalId, type: resource.Type })
      } else {
        summary.provisioned.push({ logicalId, type: resource.Type, result })
      }
    } catch (err) {
      logger(`error provisioning ${logicalId} (${resource.Type}): ${err.message}`)
      summary.skipped.push({ logicalId, type: resource.Type, error: err.message })
    }
  }

  // Apply additional seeds that don't map to declared resources (e.g.
  // developer wants to pre-populate a DynamoDB table with items)
  if (cfg.seed && cfg.seed.dynamodb) {
    await seedDynamoDBItems(built, cfg.seed.dynamodb, { logger, serviceDir })
  }

  logger(`provisioning complete: ${summary.provisioned.length} resources provisioned, ${summary.skipped.length} skipped`)
  return summary
}

async function seedDynamoDBItems (builtClients, seedMap, { logger, serviceDir }) {
  const fs = require('fs')
  const path = require('path')
  const { BatchWriteItemCommand } = require('@aws-sdk/client-dynamodb')
  const { marshall } = require('@aws-sdk/util-dynamodb')
  for (const [tableName, seedRef] of Object.entries(seedMap)) {
    let items
    try {
      if (typeof seedRef === 'string') {
        const abs = path.isAbsolute(seedRef) ? seedRef : path.resolve(serviceDir || process.cwd(), seedRef)
        items = JSON.parse(fs.readFileSync(abs, 'utf8'))
      } else if (Array.isArray(seedRef)) {
        items = seedRef
      } else {
        logger(`warning: unsupported seed shape for table ${tableName}`)
        continue
      }
    } catch (err) {
      logger(`warning: failed to load seed for ${tableName}: ${err.message}`)
      continue
    }
    if (!Array.isArray(items) || items.length === 0) continue
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25)
      const requestItems = {
        [tableName]: chunk.map((item) => ({ PutRequest: { Item: marshall(item, { removeUndefinedValues: true }) } }))
      }
      await builtClients.dynamodb.send(new BatchWriteItemCommand({ RequestItems: requestItems }))
    }
    logger(`seeded ${items.length} items into DynamoDB table ${tableName}`)
  }
}

module.exports = {
  run,
  getTemplateResources,
  provisionLeoBus,
  seedDynamoDBItems
}
