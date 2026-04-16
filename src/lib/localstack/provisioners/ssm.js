'use strict'

const fs = require('fs')
const path = require('path')
const { tryResolve } = require('../intrinsics')

const SUPPORTED_TYPE = 'AWS::SSM::Parameter'

async function parameterExists (client, name) {
  const { GetParameterCommand } = require('@aws-sdk/client-ssm')
  try {
    await client.send(new GetParameterCommand({ Name: name }))
    return true
  } catch (err) {
    if (err.name === 'ParameterNotFound') return false
    throw err
  }
}

async function deleteParameter (client, name, logger) {
  const { DeleteParameterCommand } = require('@aws-sdk/client-ssm')
  try {
    await client.send(new DeleteParameterCommand({ Name: name }))
    logger(`deleted SSM parameter ${name}`)
  } catch (err) {
    if (err.name !== 'ParameterNotFound') throw err
  }
}

function loadSeedValue (seedRef, serviceDir) {
  if (seedRef == null) return null
  if (typeof seedRef === 'object') return JSON.stringify(seedRef)
  if (typeof seedRef !== 'string') return String(seedRef)
  if (seedRef.startsWith('./') || seedRef.startsWith('../') || seedRef.startsWith('/')) {
    const abs = path.isAbsolute(seedRef) ? seedRef : path.resolve(serviceDir || process.cwd(), seedRef)
    return fs.readFileSync(abs, 'utf8')
  }
  return seedRef
}

async function provisionParameterManifest (clients, name, value, type, { reset = false, logger }) {
  const { PutParameterCommand } = require('@aws-sdk/client-ssm')
  const client = clients.ssm
  if (reset) {
    await deleteParameter(client, name, logger)
  }
  await client.send(new PutParameterCommand({
    Name: name,
    Value: value == null ? '' : String(value),
    Type: type || 'String',
    Overwrite: true
  }))
  logger(`put SSM parameter ${name}`)
  return { Name: name, reused: false }
}

async function provisionResource ({ clients, logicalId, resource, ctx, reset, logger, seed, serviceDir }) {
  if (resource.Type !== SUPPORTED_TYPE) return null
  const properties = resource.Properties || {}
  const resolvedName = tryResolve(properties.Name, ctx)
  if (resolvedName.unresolved || resolvedName.resolved == null) {
    logger(`skipping ${logicalId}: cannot resolve Name (${resolvedName.reason})`)
    return null
  }
  const name = String(resolvedName.resolved)
  const resolvedType = tryResolve(properties.Type, ctx)
  const type = resolvedType.unresolved ? 'String' : (resolvedType.resolved || 'String')

  let value = null
  const resolvedValue = tryResolve(properties.Value, ctx)
  if (!resolvedValue.unresolved && resolvedValue.resolved != null) {
    value = resolvedValue.resolved
  }
  if (seed && seed.ssm && seed.ssm[name] != null) {
    try {
      value = loadSeedValue(seed.ssm[name], serviceDir)
    } catch (err) {
      logger(`warning: failed to load seed for ${name}: ${err.message}`)
    }
  }
  if (value == null) value = 'placeholder'

  await provisionParameterManifest(clients, name, value, type, { reset, logger })
  ctx.refs[logicalId] = name
  ctx.attrs[logicalId] = Object.assign({}, ctx.attrs[logicalId], {
    Value: value,
    Type: type
  })
  return { Name: name, reused: false }
}

module.exports = {
  SUPPORTED_TYPE,
  provisionResource,
  provisionParameterManifest,
  parameterExists,
  deleteParameter
}
