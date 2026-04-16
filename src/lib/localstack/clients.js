'use strict'

const { endpoint } = require('./index-config')

/**
 * Lazy client factories. The AWS SDK v3 client packages are listed as
 * `dependencies` in this plugin's package.json, but we `require` them lazily
 * so that consumers who don't enable LocalStack mode never pay the load cost.
 */
function baseClientConfig (cfg) {
  return {
    endpoint: endpoint(cfg),
    region: cfg.region,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey
    }
  }
}

function requireSdk (pkgName) {
  try {
    return require(pkgName)
  } catch (err) {
    const msg = `serverless-leo LocalStack mode requires '${pkgName}' to be installed. ` +
      `Add it to your plugin dependencies or install it in your project.`
    const error = new Error(msg)
    error.cause = err
    throw error
  }
}

function dynamodb (cfg) {
  const { DynamoDBClient } = requireSdk('@aws-sdk/client-dynamodb')
  return new DynamoDBClient(baseClientConfig(cfg))
}

function s3 (cfg) {
  const { S3Client } = requireSdk('@aws-sdk/client-s3')
  return new S3Client(Object.assign({}, baseClientConfig(cfg), { forcePathStyle: true }))
}

function kms (cfg) {
  const { KMSClient } = requireSdk('@aws-sdk/client-kms')
  return new KMSClient(baseClientConfig(cfg))
}

function secretsManager (cfg) {
  const { SecretsManagerClient } = requireSdk('@aws-sdk/client-secrets-manager')
  return new SecretsManagerClient(baseClientConfig(cfg))
}

function ssm (cfg) {
  const { SSMClient } = requireSdk('@aws-sdk/client-ssm')
  return new SSMClient(baseClientConfig(cfg))
}

function buildAll (cfg) {
  return {
    dynamodb: dynamodb(cfg),
    s3: s3(cfg),
    kms: kms(cfg),
    secretsManager: secretsManager(cfg),
    ssm: ssm(cfg)
  }
}

module.exports = {
  baseClientConfig,
  dynamodb,
  s3,
  kms,
  secretsManager,
  ssm,
  buildAll
}
