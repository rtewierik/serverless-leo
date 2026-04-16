'use strict'

const path = require('path')
const { getLocalStackConfig, endpoint } = require('./index-config')
const { getRStreamsConfigValue } = require('./leo-bus-template')

const PRELOAD_PATH = path.resolve(__dirname, 'preload.js')

/**
 * Append our --require shim to NODE_OPTIONS without clobbering existing
 * values (e.g. serverless-webpack's source-map-support registration).
 */
function appendNodeOptions (current, addition) {
  if (!current || current.trim().length === 0) return addition
  if (current.includes(addition)) return current
  return `${current} ${addition}`
}

/**
 * Build the LocalStack-flavored RSTREAMS_CONFIG value.
 */
function buildRStreamsConfig (cfg) {
  return JSON.stringify(getRStreamsConfigValue(cfg))
}

/**
 * Mutate `process.env` and `serverless.service.provider.environment` so that
 * the in-process Lambda handler spawned by `invoke:local` sees LocalStack
 * endpoints instead of real AWS.
 *
 * Must be called after `provision.run` completes so that dynamic resource
 * ARNs (e.g. KMS key, bucket names) are available via `provisionSummary.refs`
 * / `provisionSummary.attrs`.
 */
function injectEnv (serverless, { options = {}, provisionSummary = null } = {}) {
  const cfg = getLocalStackConfig(serverless, options)
  const lsEndpoint = endpoint(cfg)

  // 1. Process env: consumed by AWS SDK v3 for `AWS_ENDPOINT_URL` and by our
  // preload shim for aws-sdk v2 monkey-patching + S3 path-style override.
  process.env.AWS_ENDPOINT_URL = lsEndpoint
  process.env.AWS_ACCESS_KEY_ID = cfg.accessKeyId
  process.env.AWS_SECRET_ACCESS_KEY = cfg.secretAccessKey
  // Leave AWS_SESSION_TOKEN unset - LocalStack does not verify it and some
  // SDKs fail if a stale token from the shell is present.
  delete process.env.AWS_SESSION_TOKEN
  process.env.AWS_REGION = cfg.region
  process.env.AWS_DEFAULT_REGION = cfg.region

  // Belt-and-suspenders: neutralize every alternative credential source the
  // AWS SDK default provider chain would consult after the env-var keys.
  // Without these deletes a developer with `AWS_PROFILE=prod` or an active
  // SSO session could still have handlers inadvertently authenticate
  // against real AWS (e.g. if a piece of code constructs a client with an
  // explicit `credentials: fromIni(...)` bypassing our env override).
  delete process.env.AWS_PROFILE
  delete process.env.AWS_DEFAULT_PROFILE
  delete process.env.AWS_SDK_LOAD_CONFIG
  delete process.env.AWS_SHARED_CREDENTIALS_FILE
  delete process.env.AWS_CONFIG_FILE
  delete process.env.AWS_ROLE_ARN
  delete process.env.AWS_WEB_IDENTITY_TOKEN_FILE
  delete process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI
  delete process.env.AWS_CONTAINER_CREDENTIALS_FULL_URI
  delete process.env.AWS_CONTAINER_AUTHORIZATION_TOKEN

  // Flag for the preload shim so it knows whether to install
  process.env.SERVERLESS_LEO_LOCALSTACK_ENDPOINT = lsEndpoint
  process.env.SERVERLESS_LEO_LOCALSTACK_REGION = cfg.region
  process.env.SERVERLESS_LEO_LOCALSTACK_S3_FORCE_PATH_STYLE = 'true'

  // 2. NODE_OPTIONS preload - loaded before any handler `require` so aws-sdk v2
  // (used transitively by leo-sdk) is patched before leo-sdk reads it.
  const preloadArg = `--require ${PRELOAD_PATH}`
  process.env.NODE_OPTIONS = appendNodeOptions(process.env.NODE_OPTIONS, preloadArg)

  // 3. Push the same overrides into provider.environment so that the variables
  // survive `removeExternallyProvidedServerlessEnvironmentVariables` which
  // overlays process.env onto provider/function env.
  const provider = serverless.service.provider
  provider.environment = provider.environment || {}
  provider.environment.AWS_ENDPOINT_URL = lsEndpoint
  provider.environment.AWS_ACCESS_KEY_ID = cfg.accessKeyId
  provider.environment.AWS_SECRET_ACCESS_KEY = cfg.secretAccessKey
  provider.environment.AWS_REGION = cfg.region
  provider.environment.AWS_DEFAULT_REGION = cfg.region

  // 4. Replace RSTREAMS_CONFIG with the mock bus pointer. `generateConfig.js`
  // sets this at deploy time with real Fn::Sub / Fn::ImportValue refs; at
  // local-invoke time with LocalStack enabled we override it with a static
  // JSON that points at the provisioned mock Leo bus.
  const rstreamsConfig = buildRStreamsConfig(cfg)
  provider.environment.RSTREAMS_CONFIG = rstreamsConfig
  process.env.RSTREAMS_CONFIG = rstreamsConfig

  // 5. Remap dynamic ARNs (KMS keys, secret ARNs, bucket names) from the
  // provisioning summary so that app env vars that reference template
  // resources via `!GetAtt X.Arn` / `!Ref X` resolve to LocalStack values.
  if (provisionSummary && provisionSummary.attrs) {
    remapEnvReferences(provider.environment, provisionSummary.attrs, provisionSummary.refs)
  }

  return {
    endpoint: lsEndpoint,
    rstreamsConfig,
    preloadPath: PRELOAD_PATH
  }
}

/**
 * Walk provider.environment looking for values that are still CFN intrinsics
 * targeting resources we just provisioned, and replace them with the
 * LocalStack-issued physical names/ARNs. This catches cases where the
 * environment was set via `!GetAtt KmsKey.Arn` etc.
 */
function remapEnvReferences (env, attrs, refs) {
  for (const [key, value] of Object.entries(env)) {
    if (value == null) continue
    if (typeof value === 'object') {
      if (value['Fn::GetAtt'] && Array.isArray(value['Fn::GetAtt'])) {
        const [resource, attr] = value['Fn::GetAtt']
        if (attrs[resource] && attrs[resource][attr] != null) {
          env[key] = attrs[resource][attr]
        }
      } else if (value.Ref && refs[value.Ref] != null) {
        env[key] = refs[value.Ref]
      }
    }
  }
}

module.exports = {
  PRELOAD_PATH,
  injectEnv,
  appendNodeOptions,
  buildRStreamsConfig,
  remapEnvReferences
}
