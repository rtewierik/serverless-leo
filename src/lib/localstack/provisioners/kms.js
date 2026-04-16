'use strict'

const { tryResolve } = require('../intrinsics')

const KEY_TYPE = 'AWS::KMS::Key'
const ALIAS_TYPE = 'AWS::KMS::Alias'

async function findKeyByAlias (client, aliasName) {
  const { ListAliasesCommand } = require('@aws-sdk/client-kms')
  let nextMarker
  do {
    const res = await client.send(new ListAliasesCommand({ Marker: nextMarker }))
    for (const alias of (res.Aliases || [])) {
      if (alias.AliasName === aliasName) return alias
    }
    nextMarker = res.NextMarker
  } while (nextMarker)
  return null
}

async function provisionKey ({ clients, logicalId, resource, ctx, reset, logger }) {
  if (resource.Type !== KEY_TYPE) return null
  const { CreateKeyCommand, ScheduleKeyDeletionCommand } = require('@aws-sdk/client-kms')
  const client = clients.kms
  const properties = resource.Properties || {}
  const resolvedProps = tryResolve(properties, ctx)
  if (resolvedProps.unresolved) {
    logger(`skipping ${logicalId}: cannot resolve KMS key properties (${resolvedProps.reason})`)
    return null
  }
  const props = resolvedProps.resolved

  // KMS keys don't have natural physical names; cache by logicalId in ctx.refs
  if (ctx.refs[logicalId] && !reset) {
    logger(`KMS key ${logicalId} already provisioned (${ctx.refs[logicalId]})`)
    return { KeyId: ctx.refs[logicalId], reused: true }
  }
  if (reset && ctx.refs[logicalId]) {
    try {
      await client.send(new ScheduleKeyDeletionCommand({ KeyId: ctx.refs[logicalId], PendingWindowInDays: 7 }))
    } catch (err) {
      logger(`warning: failed to schedule deletion for prior ${logicalId}: ${err.message}`)
    }
  }

  const res = await client.send(new CreateKeyCommand({
    Description: props.Description || `serverless-leo local key for ${logicalId}`,
    KeyUsage: props.KeyUsage || 'ENCRYPT_DECRYPT'
  }))
  const keyId = res.KeyMetadata.KeyId
  const arn = res.KeyMetadata.Arn
  logger(`created KMS key ${logicalId} -> ${keyId}`)

  ctx.refs[logicalId] = keyId
  ctx.attrs[logicalId] = Object.assign({}, ctx.attrs[logicalId], {
    Arn: arn,
    KeyId: keyId
  })
  return { KeyId: keyId, Arn: arn, reused: false }
}

async function provisionAlias ({ clients, logicalId, resource, ctx, reset, logger }) {
  if (resource.Type !== ALIAS_TYPE) return null
  const { CreateAliasCommand, DeleteAliasCommand } = require('@aws-sdk/client-kms')
  const client = clients.kms
  const properties = resource.Properties || {}
  const resolvedAliasName = tryResolve(properties.AliasName, ctx)
  const resolvedTargetKey = tryResolve(properties.TargetKeyId, ctx)
  if (resolvedAliasName.unresolved || resolvedTargetKey.unresolved) {
    const reason = resolvedAliasName.unresolved ? resolvedAliasName.reason : resolvedTargetKey.reason
    logger(`skipping ${logicalId}: cannot resolve alias (${reason})`)
    return null
  }
  const aliasName = String(resolvedAliasName.resolved)
  const targetKeyId = String(resolvedTargetKey.resolved)

  const existing = await findKeyByAlias(client, aliasName)
  if (existing) {
    if (reset) {
      await client.send(new DeleteAliasCommand({ AliasName: aliasName }))
    } else {
      logger(`KMS alias ${aliasName} already exists; skipping`)
      ctx.refs[logicalId] = aliasName
      return { AliasName: aliasName, reused: true }
    }
  }

  await client.send(new CreateAliasCommand({
    AliasName: aliasName,
    TargetKeyId: targetKeyId
  }))
  logger(`created KMS alias ${aliasName} -> ${targetKeyId}`)
  ctx.refs[logicalId] = aliasName
  return { AliasName: aliasName, reused: false }
}

async function provisionResource (ctxArgs) {
  const { resource } = ctxArgs
  if (resource.Type === KEY_TYPE) return provisionKey(ctxArgs)
  if (resource.Type === ALIAS_TYPE) return provisionAlias(ctxArgs)
  return null
}

module.exports = {
  KEY_TYPE,
  ALIAS_TYPE,
  provisionKey,
  provisionAlias,
  provisionResource,
  findKeyByAlias
}
