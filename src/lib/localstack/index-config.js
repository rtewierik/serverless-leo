'use strict'

const DEFAULT_CONFIG = {
  enabled: false,
  image: 'localstack/localstack:latest',
  port: 4566,
  containerName: 'serverless-leo-localstack',
  services: ['dynamodb', 's3', 'kms', 'secretsmanager', 'ssm'],
  resetOnStart: false,
  provisionLeoBus: true,
  startupTimeoutMs: 120000,
  region: 'us-east-1',
  accessKeyId: 'test',
  secretAccessKey: 'test',
  seed: {}
}

function getLocalStackConfig (serverless, options = {}) {
  const custom = (serverless && serverless.service && serverless.service.custom) || {}
  const leo = custom.leo || {}
  const userConfig = leo.localstack || {}
  const merged = Object.assign({}, DEFAULT_CONFIG, userConfig)

  // CLI flags override serverless.yml config
  if (options && options.localstack === true) {
    merged.enabled = true
  }
  if (options && options['reset-localstack'] === true) {
    merged.resetOnStart = true
  }

  if (process.env.SERVERLESS_LEO_LOCALSTACK === 'true' ||
      process.env.SERVERLESS_LEO_LOCALSTACK === '1') {
    merged.enabled = true
  }

  return merged
}

function isEnabled (serverless, options = {}) {
  return getLocalStackConfig(serverless, options).enabled === true
}

function endpoint (cfg) {
  return `http://localhost:${cfg.port}`
}

module.exports = {
  DEFAULT_CONFIG,
  getLocalStackConfig,
  isEnabled,
  endpoint
}
