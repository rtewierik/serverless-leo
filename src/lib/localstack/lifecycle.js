'use strict'

const { spawnSync } = require('child_process')
const http = require('http')
const { getLocalStackConfig } = require('./index-config')

function log (serverless, msg) {
  if (serverless && serverless.cli && typeof serverless.cli.log === 'function') {
    serverless.cli.log(`[localstack] ${msg}`)
  } else {
    // eslint-disable-next-line no-console
    console.log(`[localstack] ${msg}`)
  }
}

function runDocker (args, { allowFailure = false } = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8' })
  if (result.error) {
    const err = new Error(`docker ${args.join(' ')} failed to spawn: ${result.error.message}`)
    err.cause = result.error
    throw err
  }
  if (!allowFailure && result.status !== 0) {
    throw new Error(`docker ${args.join(' ')} exited with ${result.status}: ${result.stderr || result.stdout}`)
  }
  return result
}

function isDockerAvailable () {
  try {
    const res = runDocker(['version', '--format', '{{.Server.Version}}'], { allowFailure: true })
    return res.status === 0
  } catch (err) {
    return false
  }
}

function inspectContainer (containerName) {
  const res = runDocker(
    ['inspect', '--format', '{{.State.Running}}|{{.State.Status}}', containerName],
    { allowFailure: true }
  )
  if (res.status !== 0) {
    return { exists: false, running: false, status: null }
  }
  const [running, status] = (res.stdout || '').trim().split('|')
  return {
    exists: true,
    running: running === 'true',
    status: status
  }
}

function httpGetJson (url, { timeoutMs = 2000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(body))
          } catch (err) {
            resolve(body)
          }
        } else {
          reject(new Error(`GET ${url} -> ${res.statusCode}: ${body}`))
        }
      })
    })
    req.on('error', reject)
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`GET ${url} timed out after ${timeoutMs}ms`))
    })
  })
}

async function waitForHealth (port, services, { timeoutMs = 120000, intervalMs = 1000, logger } = {}) {
  const deadline = Date.now() + timeoutMs
  const url = `http://localhost:${port}/_localstack/health`
  let lastErr
  while (Date.now() < deadline) {
    try {
      const health = await httpGetJson(url, { timeoutMs: 2000 })
      const serviceHealth = (health && health.services) || {}
      const required = services || Object.keys(serviceHealth)
      const unhealthy = required.filter((svc) => {
        const state = serviceHealth[svc]
        return state !== 'running' && state !== 'available'
      })
      if (unhealthy.length === 0) {
        return health
      }
      lastErr = new Error(`services not ready: ${unhealthy.join(', ')}`)
    } catch (err) {
      lastErr = err
    }
    if (logger) logger(`waiting for LocalStack health: ${lastErr.message}`)
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error(`LocalStack did not become healthy within ${timeoutMs}ms: ${lastErr && lastErr.message}`)
}

function startContainer (cfg, { logger } = {}) {
  const env = []
  if (cfg.services && cfg.services.length > 0) {
    env.push('-e', `SERVICES=${cfg.services.join(',')}`)
  }
  env.push('-e', 'DEBUG=0')
  env.push('-e', 'LS_LOG=warn')

  const args = [
    'run', '-d',
    '--name', cfg.containerName,
    '-p', `${cfg.port}:4566`,
    '-p', `${cfg.port + 1}:4571`,
    '-v', '/var/run/docker.sock:/var/run/docker.sock'
  ].concat(env).concat([cfg.image])

  if (logger) logger(`starting docker container ${cfg.containerName} (${cfg.image})`)
  runDocker(args)
}

async function isRunning (serverless, options = {}) {
  const cfg = getLocalStackConfig(serverless, options)
  const info = inspectContainer(cfg.containerName)
  return info.running === true
}

async function ensureUp (serverless, options = {}) {
  const cfg = getLocalStackConfig(serverless, options)
  const logger = (msg) => log(serverless, msg)

  if (!isDockerAvailable()) {
    throw new Error('Docker is required for serverless-leo LocalStack mode, but `docker` is not available on PATH. Install Docker Desktop or colima and try again.')
  }

  const info = inspectContainer(cfg.containerName)
  if (info.exists && info.running) {
    logger(`reusing running container ${cfg.containerName}`)
  } else if (info.exists && !info.running) {
    logger(`container ${cfg.containerName} exists but is stopped; starting`)
    runDocker(['start', cfg.containerName])
  } else {
    startContainer(cfg, { logger })
  }

  await waitForHealth(cfg.port, cfg.services, {
    timeoutMs: cfg.startupTimeoutMs,
    logger
  })
  logger(`LocalStack is up on http://localhost:${cfg.port}`)
  return cfg
}

async function teardown (serverless, options = {}) {
  const cfg = getLocalStackConfig(serverless, options)
  const logger = (msg) => log(serverless, msg)

  if (!isDockerAvailable()) {
    logger('docker not available; nothing to teardown')
    return
  }

  const info = inspectContainer(cfg.containerName)
  if (!info.exists) {
    logger(`no container named ${cfg.containerName}; nothing to teardown`)
    return
  }

  logger(`stopping container ${cfg.containerName}`)
  runDocker(['stop', cfg.containerName], { allowFailure: true })
  logger(`removing container ${cfg.containerName}`)
  runDocker(['rm', '-f', cfg.containerName], { allowFailure: true })
  logger('teardown complete')
}

async function status (serverless, options = {}) {
  const cfg = getLocalStackConfig(serverless, options)
  const logger = (msg) => log(serverless, msg)

  if (!isDockerAvailable()) {
    logger('docker not available')
    return { dockerAvailable: false }
  }

  const info = inspectContainer(cfg.containerName)
  logger(`container ${cfg.containerName}: ${info.exists ? info.status : 'not found'}`)

  let health = null
  if (info.running) {
    try {
      health = await httpGetJson(`http://localhost:${cfg.port}/_localstack/health`, { timeoutMs: 2000 })
      logger(`health: ${JSON.stringify(health.services || {})}`)
    } catch (err) {
      logger(`health check failed: ${err.message}`)
    }
  }

  return { dockerAvailable: true, container: info, health, config: cfg }
}

module.exports = {
  ensureUp,
  teardown,
  status,
  isRunning,
  isDockerAvailable,
  inspectContainer,
  waitForHealth,
  // Exposed for tests
  _runDocker: runDocker,
  _httpGetJson: httpGetJson
}
