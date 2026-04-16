'use strict'

const { tryResolve } = require('../intrinsics')

const SUPPORTED_TYPE = 'AWS::DynamoDB::Table'

async function listExistingTables (client) {
  const { ListTablesCommand } = require('@aws-sdk/client-dynamodb')
  const result = await client.send(new ListTablesCommand({}))
  return new Set(result.TableNames || [])
}

async function deleteTable (client, tableName, logger) {
  const { DeleteTableCommand, DescribeTableCommand, waitUntilTableNotExists } = require('@aws-sdk/client-dynamodb')
  try {
    await client.send(new DeleteTableCommand({ TableName: tableName }))
    await waitUntilTableNotExists({ client, maxWaitTime: 60 }, { TableName: tableName })
    logger(`deleted DynamoDB table ${tableName}`)
  } catch (err) {
    if (err.name !== 'ResourceNotFoundException') throw err
  }
}

function buildCreateInput (physicalName, properties) {
  const input = {
    TableName: physicalName,
    AttributeDefinitions: properties.AttributeDefinitions || [],
    KeySchema: properties.KeySchema || [],
    BillingMode: properties.BillingMode || 'PAY_PER_REQUEST'
  }
  if (properties.GlobalSecondaryIndexes) {
    input.GlobalSecondaryIndexes = properties.GlobalSecondaryIndexes.map((gsi) => {
      const { ContributorInsightsSpecification, OnDemandThroughput, ...rest } = gsi
      if (!input.BillingMode || input.BillingMode === 'PAY_PER_REQUEST') {
        // PAY_PER_REQUEST tables cannot declare ProvisionedThroughput on GSIs
        const { ProvisionedThroughput, ...gsiClean } = rest
        return gsiClean
      }
      return rest
    })
  }
  if (properties.LocalSecondaryIndexes) {
    input.LocalSecondaryIndexes = properties.LocalSecondaryIndexes
  }
  if (properties.StreamSpecification) {
    input.StreamSpecification = properties.StreamSpecification
  }
  if (properties.TimeToLiveSpecification) {
    input.TimeToLiveSpecification = properties.TimeToLiveSpecification
  }
  return input
}

async function provisionTableManifest (clients, manifest, logger) {
  const { CreateTableCommand, waitUntilTableExists, UpdateTimeToLiveCommand } = require('@aws-sdk/client-dynamodb')
  const client = clients.dynamodb
  const existing = await listExistingTables(client)
  if (existing.has(manifest.TableName)) {
    logger(`DynamoDB table ${manifest.TableName} already exists; skipping`)
    return { TableName: manifest.TableName, reused: true }
  }
  const { TimeToLiveSpecification, ...createInput } = manifest
  await client.send(new CreateTableCommand(createInput))
  await waitUntilTableExists({ client, maxWaitTime: 60 }, { TableName: manifest.TableName })
  if (TimeToLiveSpecification) {
    await client.send(new UpdateTimeToLiveCommand({
      TableName: manifest.TableName,
      TimeToLiveSpecification
    }))
  }
  logger(`created DynamoDB table ${manifest.TableName}`)
  return { TableName: manifest.TableName, reused: false }
}

async function provisionResource ({ clients, logicalId, resource, ctx, reset, logger }) {
  if (resource.Type !== SUPPORTED_TYPE) return null

  const { CreateTableCommand, waitUntilTableExists, UpdateTimeToLiveCommand } = require('@aws-sdk/client-dynamodb')
  const client = clients.dynamodb
  const properties = resource.Properties || {}

  const resolvedName = tryResolve(properties.TableName, ctx)
  if (resolvedName.unresolved) {
    logger(`skipping ${logicalId}: cannot resolve TableName (${resolvedName.reason})`)
    return null
  }
  if (resolvedName.resolved == null) {
    logger(`skipping ${logicalId}: no TableName`)
    return null
  }
  const physicalName = String(resolvedName.resolved)

  const resolvedProps = tryResolve(properties, ctx)
  if (resolvedProps.unresolved) {
    logger(`skipping ${logicalId}: cannot resolve properties (${resolvedProps.reason})`)
    return null
  }
  const props = resolvedProps.resolved

  const existing = await listExistingTables(client)
  if (existing.has(physicalName)) {
    if (reset) {
      await deleteTable(client, physicalName, logger)
    } else {
      logger(`DynamoDB table ${physicalName} exists; skipping`)
      ctx.refs[logicalId] = physicalName
      ctx.attrs[logicalId] = Object.assign({}, ctx.attrs[logicalId], {
        Arn: `arn:aws:dynamodb:${ctx.provider.region || 'us-east-1'}:000000000000:table/${physicalName}`,
        StreamArn: `arn:aws:dynamodb:${ctx.provider.region || 'us-east-1'}:000000000000:table/${physicalName}/stream/local`
      })
      return { physicalName, reused: true }
    }
  }

  const input = buildCreateInput(physicalName, props)
  const { TimeToLiveSpecification, ...createInput } = input
  await client.send(new CreateTableCommand(createInput))
  await waitUntilTableExists({ client, maxWaitTime: 60 }, { TableName: physicalName })
  if (TimeToLiveSpecification) {
    try {
      await client.send(new UpdateTimeToLiveCommand({
        TableName: physicalName,
        TimeToLiveSpecification
      }))
    } catch (err) {
      logger(`warning: could not set TTL on ${physicalName}: ${err.message}`)
    }
  }
  logger(`created DynamoDB table ${physicalName}`)

  ctx.refs[logicalId] = physicalName
  ctx.attrs[logicalId] = Object.assign({}, ctx.attrs[logicalId], {
    Arn: `arn:aws:dynamodb:${ctx.provider.region || 'us-east-1'}:000000000000:table/${physicalName}`,
    StreamArn: `arn:aws:dynamodb:${ctx.provider.region || 'us-east-1'}:000000000000:table/${physicalName}/stream/local`
  })
  return { physicalName, reused: false }
}

module.exports = {
  SUPPORTED_TYPE,
  provisionResource,
  provisionTableManifest,
  listExistingTables,
  deleteTable,
  buildCreateInput
}
