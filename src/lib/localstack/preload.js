'use strict'

/**
 * Loaded via `node --require <preload.js>` inside the Lambda handler process
 * that `serverless invoke local` spawns. Runs BEFORE any user `require`
 * (including `leo-sdk`'s transitive `aws-sdk` v2 load), ensuring AWS SDK
 * clients built inside handler modules pick up our LocalStack endpoint +
 * test credentials.
 *
 * Responsibilities:
 *   1. Patch AWS SDK v2 globals (`aws-sdk`.config + service prototypes) for
 *      `leo-sdk`, which uses v2 internally.
 *   2. Monkey-patch `@aws-sdk/client-s3`'s `S3Client` to force
 *      `forcePathStyle: true` (LocalStack virtual-host-style quirk).
 *   3. No-op safely when the SDK package isn't installed.
 *
 * Activation:
 *   - Only runs when `SERVERLESS_LEO_LOCALSTACK_ENDPOINT` env var is set
 *     (which `config.injectEnv` does). Outside of LocalStack mode this file
 *     is a no-op.
 */

const endpoint = process.env.SERVERLESS_LEO_LOCALSTACK_ENDPOINT
const region = process.env.SERVERLESS_LEO_LOCALSTACK_REGION || 'us-east-1'

if (endpoint) {
  try {
    patchAwsSdkV2(endpoint, region)
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[serverless-leo/localstack] aws-sdk v2 patch skipped: ${err.message}`)
  }
  try {
    patchAwsSdkV3S3()
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[serverless-leo/localstack] @aws-sdk/client-s3 patch skipped: ${err.message}`)
  }
}

function patchAwsSdkV2 (endpointUrl, defaultRegion) {
  let awsSdk
  try {
    awsSdk = require('aws-sdk')
  } catch (err) {
    // aws-sdk v2 not installed (handler doesn't use leo-sdk); nothing to patch
    return
  }
  awsSdk.config.update({
    endpoint: endpointUrl,
    region: defaultRegion,
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'test',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'test',
    s3ForcePathStyle: true,
    sslEnabled: false
  })

  // aws-sdk v2 caches service endpoints on service instantiation. Overwrite
  // the service constructor prototypes so `new AWS.DynamoDB({...})` with no
  // endpoint picks up the override even if `config` was read at module load.
  const services = ['DynamoDB', 'S3', 'KMS', 'SecretsManager', 'SSM', 'Kinesis', 'Firehose', 'Lambda', 'SNS', 'SQS', 'STS', 'CloudWatch', 'CloudFormation']
  for (const name of services) {
    const Svc = awsSdk[name]
    if (!Svc || !Svc.prototype) continue
    const OrigClass = Svc
    // Wrap via Proxy-like factory: replace export with a subclass whose
    // constructor merges our endpoint defaults into the user options.
    const PatchedSvc = function PatchedSvc (options) {
      const merged = Object.assign({
        endpoint: endpointUrl,
        region: defaultRegion,
        sslEnabled: false,
        s3ForcePathStyle: true
      }, options || {})
      // Always force endpoint to LocalStack, but keep other user options
      merged.endpoint = endpointUrl
      return new OrigClass(merged)
    }
    PatchedSvc.prototype = OrigClass.prototype
    // Preserve DocumentClient (used by leo-sdk + leo-connector-entity-table)
    if (OrigClass.DocumentClient) {
      PatchedSvc.DocumentClient = OrigClass.DocumentClient
    }
    Object.assign(PatchedSvc, OrigClass)
    try {
      awsSdk[name] = PatchedSvc
    } catch (err) {
      // Some AWS exports are non-writable (read-only ESM interop); ignore.
    }
  }
}

function patchAwsSdkV3S3 () {
  let s3Pkg
  try {
    s3Pkg = require('@aws-sdk/client-s3')
  } catch (err) {
    return
  }
  const { S3Client } = s3Pkg
  if (!S3Client) return

  // Overwrite the constructor once
  if (S3Client.__serverlessLeoPatched) return
  const OrigClient = S3Client

  function PatchedS3Client (config = {}) {
    const merged = Object.assign({ forcePathStyle: true }, config)
    // If user explicitly sets forcePathStyle:false, respect it but warn
    if (config && config.forcePathStyle === false) {
      // eslint-disable-next-line no-console
      console.warn('[serverless-leo/localstack] S3Client forcePathStyle=false may fail against LocalStack')
      merged.forcePathStyle = false
    }
    return new OrigClient(merged)
  }
  PatchedS3Client.prototype = OrigClient.prototype
  PatchedS3Client.__serverlessLeoPatched = true
  Object.assign(PatchedS3Client, OrigClient)
  try {
    s3Pkg.S3Client = PatchedS3Client
  } catch (err) {
    // Module export is frozen under some bundlers; ignore.
  }
}

module.exports = {
  patchAwsSdkV2,
  patchAwsSdkV3S3
}
