'use strict'

const expect = require('chai').expect
const { isEnabled, getLocalStackConfig, DEFAULT_CONFIG } = require('../../../lib/localstack/index-config')

function makeServerless (localstackConfig) {
  return {
    service: {
      custom: localstackConfig == null ? {} : { leo: { localstack: localstackConfig } }
    }
  }
}

describe('localstack/index-config', () => {
  const originalEnv = { ...process.env }
  afterEach(() => {
    for (const k of Object.keys(process.env)) delete process.env[k]
    Object.assign(process.env, originalEnv)
  })

  it('is disabled by default', () => {
    expect(isEnabled(makeServerless())).to.equal(false)
    expect(isEnabled(makeServerless({}))).to.equal(false)
  })

  it('enables via serverless.yml custom.leo.localstack.enabled', () => {
    expect(isEnabled(makeServerless({ enabled: true }))).to.equal(true)
  })

  it('CLI --localstack flag overrides yml=false', () => {
    expect(isEnabled(makeServerless({ enabled: false }), { localstack: true })).to.equal(true)
  })

  it('--reset-localstack sets resetOnStart', () => {
    const cfg = getLocalStackConfig(makeServerless({ enabled: true }), { 'reset-localstack': true })
    expect(cfg.resetOnStart).to.equal(true)
  })

  it('SERVERLESS_LEO_LOCALSTACK env var enables mode for CI', () => {
    process.env.SERVERLESS_LEO_LOCALSTACK = 'true'
    expect(isEnabled(makeServerless({ enabled: false }))).to.equal(true)
  })

  it('merges defaults with user config', () => {
    const cfg = getLocalStackConfig(makeServerless({ enabled: true, port: 4567 }))
    expect(cfg.port).to.equal(4567)
    expect(cfg.image).to.equal(DEFAULT_CONFIG.image)
    expect(cfg.services).to.deep.equal(DEFAULT_CONFIG.services)
  })
})
