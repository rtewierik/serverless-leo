'use strict'

/**
 * Minimal CloudFormation intrinsics resolver.
 *
 * Covers `Ref`, `Fn::Sub`, `Fn::Join`, `Fn::ImportValue`, `Fn::GetAtt`,
 * `Fn::Split`, `Fn::Select`, and pseudo parameters (`AWS::Region`,
 * `AWS::AccountId`, `AWS::Partition`, `AWS::StackName`) so we can materialize
 * physical resource names and property strings before calling LocalStack APIs.
 *
 * Unsupported intrinsics return `{ unresolved: true, reason }` so callers can
 * skip the resource with a warning rather than crashing.
 */

class UnresolvedIntrinsicError extends Error {
  constructor (reason, node) {
    super(`Unresolved CloudFormation intrinsic: ${reason}`)
    this.name = 'UnresolvedIntrinsicError'
    this.reason = reason
    this.node = node
  }
}

function isObject (v) {
  return v != null && typeof v === 'object' && !Array.isArray(v)
}

function createContext ({ serverless, importValueRegistry = {}, refs = {}, attrs = {} } = {}) {
  const provider = (serverless && serverless.service && serverless.service.provider) || {}
  const stage = provider.stage || 'dev'
  const region = provider.region || 'us-east-1'
  const accountId = '000000000000'
  const partition = 'aws'
  const stackName = provider.stackName || `${(serverless && serverless.service && serverless.service.service) || 'service'}-${stage}`

  const pseudo = {
    'AWS::Region': region,
    'AWS::AccountId': accountId,
    'AWS::Partition': partition,
    'AWS::StackName': stackName,
    'AWS::NoValue': undefined,
    'AWS::URLSuffix': 'amazonaws.com'
  }

  return {
    serverless,
    provider,
    pseudo,
    importValueRegistry,
    refs,
    attrs
  }
}

function resolve (node, ctx) {
  if (node == null) return node
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    return node
  }
  if (Array.isArray(node)) {
    return node.map((item) => resolve(item, ctx))
  }
  if (!isObject(node)) return node

  const keys = Object.keys(node)
  if (keys.length === 1) {
    const [key] = keys
    const value = node[key]
    switch (key) {
      case 'Ref':
        return resolveRef(value, ctx)
      case 'Fn::Sub':
        return resolveSub(value, ctx)
      case 'Fn::Join':
        return resolveJoin(value, ctx)
      case 'Fn::ImportValue':
        return resolveImportValue(value, ctx)
      case 'Fn::GetAtt':
        return resolveGetAtt(value, ctx)
      case 'Fn::Split':
        return resolveSplit(value, ctx)
      case 'Fn::Select':
        return resolveSelect(value, ctx)
      case 'Fn::If':
        return resolveIf(value, ctx)
      default:
        break
    }
  }

  const out = {}
  for (const [k, v] of Object.entries(node)) {
    out[k] = resolve(v, ctx)
  }
  return out
}

function resolveRef (name, ctx) {
  if (ctx.pseudo && Object.prototype.hasOwnProperty.call(ctx.pseudo, name)) {
    return ctx.pseudo[name]
  }
  if (ctx.refs && Object.prototype.hasOwnProperty.call(ctx.refs, name)) {
    return ctx.refs[name]
  }
  // Common serverless-generated refs we can ignore (e.g. ServerlessDeploymentBucket)
  throw new UnresolvedIntrinsicError(`Ref: ${name}`, { Ref: name })
}

function resolveSub (value, ctx) {
  let template
  let vars = {}
  if (typeof value === 'string') {
    template = value
  } else if (Array.isArray(value)) {
    template = value[0]
    const rawVars = value[1] || {}
    for (const [k, v] of Object.entries(rawVars)) {
      vars[k] = resolve(v, ctx)
    }
  } else {
    throw new UnresolvedIntrinsicError('Fn::Sub with invalid shape', value)
  }

  return template.replace(/\$\{([^}]+)\}/g, (match, token) => {
    const trimmed = token.trim()
    if (Object.prototype.hasOwnProperty.call(vars, trimmed)) {
      const v = vars[trimmed]
      return v == null ? '' : String(v)
    }
    if (Object.prototype.hasOwnProperty.call(ctx.pseudo, trimmed)) {
      const v = ctx.pseudo[trimmed]
      return v == null ? '' : String(v)
    }
    if (ctx.refs && Object.prototype.hasOwnProperty.call(ctx.refs, trimmed)) {
      const v = ctx.refs[trimmed]
      return v == null ? '' : String(v)
    }
    // Fn::Sub also supports `${Resource.Attribute}` syntax
    if (trimmed.includes('.')) {
      const [resource, attr] = trimmed.split('.')
      if (ctx.attrs && ctx.attrs[resource] && ctx.attrs[resource][attr] != null) {
        return String(ctx.attrs[resource][attr])
      }
    }
    throw new UnresolvedIntrinsicError(`Fn::Sub variable ${trimmed}`, value)
  })
}

function resolveJoin (value, ctx) {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new UnresolvedIntrinsicError('Fn::Join with invalid shape', value)
  }
  const [delimiter, parts] = value
  const resolvedParts = resolve(parts, ctx)
  if (!Array.isArray(resolvedParts)) {
    throw new UnresolvedIntrinsicError('Fn::Join: second argument must resolve to an array', value)
  }
  return resolvedParts.filter((v) => v != null).map((v) => String(v)).join(delimiter)
}

function resolveImportValue (value, ctx) {
  const resolved = resolve(value, ctx)
  if (typeof resolved !== 'string') {
    throw new UnresolvedIntrinsicError('Fn::ImportValue: did not resolve to a string', value)
  }
  if (ctx.importValueRegistry && Object.prototype.hasOwnProperty.call(ctx.importValueRegistry, resolved)) {
    return ctx.importValueRegistry[resolved]
  }
  // Attempt a suffix match (e.g. `MyLeoStack-LeoStream` → `LeoStream`)
  const suffix = resolved.split('-').pop()
  if (suffix && ctx.importValueRegistry && Object.prototype.hasOwnProperty.call(ctx.importValueRegistry, suffix)) {
    return ctx.importValueRegistry[suffix]
  }
  throw new UnresolvedIntrinsicError(`Fn::ImportValue: ${resolved} not in import registry`, value)
}

function resolveGetAtt (value, ctx) {
  let resource
  let attr
  if (Array.isArray(value)) {
    [resource, attr] = value
  } else if (typeof value === 'string') {
    const idx = value.indexOf('.')
    resource = value.slice(0, idx)
    attr = value.slice(idx + 1)
  } else {
    throw new UnresolvedIntrinsicError('Fn::GetAtt with invalid shape', value)
  }
  if (ctx.attrs && ctx.attrs[resource] && ctx.attrs[resource][attr] != null) {
    return ctx.attrs[resource][attr]
  }
  throw new UnresolvedIntrinsicError(`Fn::GetAtt: ${resource}.${attr} not provisioned`, value)
}

function resolveSplit (value, ctx) {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new UnresolvedIntrinsicError('Fn::Split with invalid shape', value)
  }
  const [delimiter, source] = value
  const resolvedSource = resolve(source, ctx)
  if (typeof resolvedSource !== 'string') {
    throw new UnresolvedIntrinsicError('Fn::Split: source did not resolve to string', value)
  }
  return resolvedSource.split(delimiter)
}

function resolveSelect (value, ctx) {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new UnresolvedIntrinsicError('Fn::Select with invalid shape', value)
  }
  const [indexRaw, listRaw] = value
  const index = Number(resolve(indexRaw, ctx))
  const list = resolve(listRaw, ctx)
  if (!Array.isArray(list)) {
    throw new UnresolvedIntrinsicError('Fn::Select: list did not resolve to array', value)
  }
  return list[index]
}

function resolveIf (value) {
  // We have no Condition table, so always pick the "true" branch to avoid
  // surfacing false-branch `AWS::NoValue` noise. Callers can short-circuit
  // by pre-filtering resources that have a `Condition` they care about.
  if (!Array.isArray(value) || value.length !== 3) {
    throw new UnresolvedIntrinsicError('Fn::If with invalid shape', value)
  }
  return value[1]
}

function tryResolve (node, ctx) {
  try {
    return { resolved: resolve(node, ctx), unresolved: false }
  } catch (err) {
    if (err instanceof UnresolvedIntrinsicError) {
      return { resolved: null, unresolved: true, reason: err.reason, node: err.node }
    }
    throw err
  }
}

module.exports = {
  UnresolvedIntrinsicError,
  createContext,
  resolve,
  tryResolve
}
