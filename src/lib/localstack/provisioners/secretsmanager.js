'use strict'

const fs = require('fs')
const path = require('path')
const { tryResolve } = require('../intrinsics')

const SUPPORTED_TYPE = 'AWS::SecretsManager::Secret'

async function secretExists (client, name) {
  const { DescribeSecretCommand } = require('@aws-sdk/client-secrets-manager')
  try {
    await client.send(new DescribeSecretCommand({ SecretId: name }))
    return true
  } catch (err) {
    if (err.name === 'ResourceNotFoundException') return false
    throw err
  }
}

async function deleteSecret (client, name, logger) {
  const { DeleteSecretCommand } = require('@aws-sdk/client-secrets-manager')
  try {
    await client.send(new DeleteSecretCommand({ SecretId: name, ForceDeleteWithoutRecovery: true }))
    logger(`deleted secret ${name}`)
  } catch (err) {
    if (err.name !== 'ResourceNotFoundException') throw err
  }
}

function toSecretString (value) {
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

function loadSeedValue (seedRef, serviceDir) {
  if (seedRef == null) return null
  if (typeof seedRef === 'object') return toSecretString(seedRef)
  if (typeof seedRef !== 'string') return String(seedRef)
  if (seedRef.startsWith('./') || seedRef.startsWith('../') || seedRef.startsWith('/')) {
    const abs = path.isAbsolute(seedRef) ? seedRef : path.resolve(serviceDir || process.cwd(), seedRef)
    const raw = fs.readFileSync(abs, 'utf8')
    return raw
  }
  return seedRef
}

async function provisionSecretManifest (clients, name, value, { reset = false, logger }) {
  const { CreateSecretCommand, PutSecretValueCommand } = require('@aws-sdk/client-secrets-manager')
  const client = clients.secretsManager
  const exists = await secretExists(client, name)
  if (exists && reset) {
    await deleteSecret(client, name, logger)
  }
  if (exists && !reset) {
    if (value != null) {
      await client.send(new PutSecretValueCommand({ SecretId: name, SecretString: toSecretString(value) }))
      logger(`updated secret ${name}`)
    } else {
      logger(`secret ${name} exists; skipping`)
    }
    return { Name: name, reused: !reset }
  }
  await client.send(new CreateSecretCommand({
    Name: name,
    SecretString: value == null ? '{}' : toSecretString(value)
  }))
  logger(`created secret ${name}`)
  return { Name: name, reused: false }
}

async function provisionResource ({ clients, logicalId, resource, ctx, reset, logger, seed, serviceDir }) {
  if (resource.Type !== SUPPORTED_TYPE) return null
  const properties = resource.Properties || {}
  const resolvedName = tryResolve(properties.Name, ctx)
  if (resolvedName.unresolved || resolvedName.resolved == null) {
    logger(`skipping ${logicalId}: cannot resolve secret Name (${resolvedName.reason})`)
    return null
  }
  const name = String(resolvedName.resolved)

  let value = null
  const resolvedSecretString = tryResolve(properties.SecretString, ctx)
  if (!resolvedSecretString.unresolved && resolvedSecretString.resolved != null) {
    value = resolvedSecretString.resolved
  }
  // Seed overlay wins over template SecretString for local integration tests
  if (seed && seed.secretsmanager && seed.secretsmanager[name] != null) {
    try {
      value = loadSeedValue(seed.secretsmanager[name], serviceDir)
    } catch (err) {
      logger(`warning: failed to load seed for ${name}: ${err.message}`)
    }
  }

  const result = await provisionSecretManifest(clients, name, value, { reset, logger })
  ctx.refs[logicalId] = `arn:aws:secretsmanager:${ctx.provider.region || 'us-east-1'}:000000000000:secret:${name}`
  ctx.attrs[logicalId] = Object.assign({}, ctx.attrs[logicalId], {
    Arn: ctx.refs[logicalId]
  })
  return result
}

module.exports = {
  SUPPORTED_TYPE,
  provisionResource,
  provisionSecretManifest,
  loadSeedValue,
  secretExists,
  deleteSecret
}
