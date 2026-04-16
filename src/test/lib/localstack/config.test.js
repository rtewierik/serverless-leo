'use strict'

const expect = require('chai').expect
const path = require('path')
const { injectEnv, appendNodeOptions, buildRStreamsConfig, PRELOAD_PATH } = require('../../../lib/localstack/config')

function makeServerless (customOverrides = {}) {
  return {
    service: {
      service: 'test-service',
      custom: Object.assign({
        leo: {
          localstack: { enabled: true }
        }
      }, customOverrides),
      provider: {
        stage: 'test',
        region: 'us-east-1',
        environment: {}
      }
    }
  }
}

describe('localstack/config', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    for (const k of Object.keys(process.env)) {
      if (k.startsWith('AWS_') || k === 'RSTREAMS_CONFIG' || k === 'NODE_OPTIONS' || k.startsWith('SERVERLESS_LEO_')) {
        delete process.env[k]
      }
    }
  })

  after(() => {
    for (const k of Object.keys(process.env)) delete process.env[k]
    Object.assign(process.env, originalEnv)
  })

  describe('appendNodeOptions', () => {
    it('sets value when current is empty', () => {
      expect(appendNodeOptions('', '--require /preload.js')).to.equal('--require /preload.js')
      expect(appendNodeOptions(undefined, '--require /preload.js')).to.equal('--require /preload.js')
    })

    it('appends when different', () => {
      expect(appendNodeOptions('--inspect', '--require /preload.js'))
        .to.equal('--inspect --require /preload.js')
    })

    it('does not duplicate when already present', () => {
      expect(appendNodeOptions('--inspect --require /preload.js', '--require /preload.js'))
        .to.equal('--inspect --require /preload.js')
    })
  })

  describe('buildRStreamsConfig', () => {
    it('produces valid JSON pointing at mock Leo bus tables', () => {
      const cfg = { region: 'us-east-1' }
      const json = buildRStreamsConfig(cfg)
      const parsed = JSON.parse(json)
      expect(parsed.region).to.equal('us-east-1')
      expect(parsed.s3).to.equal('leo-s3')
      expect(parsed.resources.LeoStream).to.equal('LeoStream')
      expect(parsed.resources.LeoEvent).to.equal('LeoEvent')
      expect(parsed.resources.LeoCron).to.equal('LeoCron')
      expect(parsed.resources.LeoSettings).to.equal('LeoSettings')
      expect(parsed.resources.LeoSystem).to.equal('LeoSystem')
    })
  })

  describe('injectEnv', () => {
    it('sets AWS endpoint + credential env vars', () => {
      const serverless = makeServerless()
      injectEnv(serverless)
      expect(process.env.AWS_ENDPOINT_URL).to.equal('http://localhost:4566')
      expect(process.env.AWS_ACCESS_KEY_ID).to.equal('test')
      expect(process.env.AWS_SECRET_ACCESS_KEY).to.equal('test')
      expect(process.env.AWS_REGION).to.equal('us-east-1')
    })

    it('appends preload script to NODE_OPTIONS', () => {
      const serverless = makeServerless()
      injectEnv(serverless)
      expect(process.env.NODE_OPTIONS).to.contain(`--require ${PRELOAD_PATH}`)
      // The preload file must actually exist at the documented path
      expect(require('fs').existsSync(PRELOAD_PATH)).to.equal(true)
      expect(path.basename(PRELOAD_PATH)).to.equal('preload.js')
    })

    it('writes a LocalStack-flavored RSTREAMS_CONFIG into provider env and process.env', () => {
      const serverless = makeServerless()
      injectEnv(serverless)
      const providerCfg = JSON.parse(serverless.service.provider.environment.RSTREAMS_CONFIG)
      expect(providerCfg.resources.LeoStream).to.equal('LeoStream')
      expect(providerCfg.s3).to.equal('leo-s3')
      expect(process.env.RSTREAMS_CONFIG).to.equal(serverless.service.provider.environment.RSTREAMS_CONFIG)
    })

    it('remaps Fn::GetAtt env references from provisioning attrs', () => {
      const serverless = makeServerless()
      serverless.service.provider.environment.ENCRYPTION_KEY_ARN = {
        'Fn::GetAtt': ['EncryptionKey', 'Arn']
      }
      serverless.service.provider.environment.DATA_BUCKET = { Ref: 'DataBucket' }
      injectEnv(serverless, {
        provisionSummary: {
          refs: { DataBucket: 'test-service-test-data' },
          attrs: { EncryptionKey: { Arn: 'arn:aws:kms:us-east-1:000000000000:key/abc' } }
        }
      })
      expect(serverless.service.provider.environment.ENCRYPTION_KEY_ARN)
        .to.equal('arn:aws:kms:us-east-1:000000000000:key/abc')
      expect(serverless.service.provider.environment.DATA_BUCKET).to.equal('test-service-test-data')
    })

    it('clears stale AWS_SESSION_TOKEN to prevent signature mismatch', () => {
      process.env.AWS_SESSION_TOKEN = 'stale-token'
      const serverless = makeServerless()
      injectEnv(serverless)
      expect(process.env.AWS_SESSION_TOKEN).to.equal(undefined)
    })

    it('neutralizes alternative AWS credential sources to block accidental real-AWS traffic', () => {
      process.env.AWS_PROFILE = 'production'
      process.env.AWS_DEFAULT_PROFILE = 'production'
      process.env.AWS_SDK_LOAD_CONFIG = '1'
      process.env.AWS_SHARED_CREDENTIALS_FILE = '/Users/me/.aws/credentials'
      process.env.AWS_CONFIG_FILE = '/Users/me/.aws/config'
      process.env.AWS_ROLE_ARN = 'arn:aws:iam::123456789012:role/real-role'
      process.env.AWS_WEB_IDENTITY_TOKEN_FILE = '/tmp/token'
      process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI = '/creds'
      process.env.AWS_CONTAINER_CREDENTIALS_FULL_URI = 'http://169.254.170.2/creds'
      process.env.AWS_CONTAINER_AUTHORIZATION_TOKEN = 'token'

      const serverless = makeServerless()
      injectEnv(serverless)

      expect(process.env.AWS_PROFILE).to.equal(undefined)
      expect(process.env.AWS_DEFAULT_PROFILE).to.equal(undefined)
      expect(process.env.AWS_SDK_LOAD_CONFIG).to.equal(undefined)
      expect(process.env.AWS_SHARED_CREDENTIALS_FILE).to.equal(undefined)
      expect(process.env.AWS_CONFIG_FILE).to.equal(undefined)
      expect(process.env.AWS_ROLE_ARN).to.equal(undefined)
      expect(process.env.AWS_WEB_IDENTITY_TOKEN_FILE).to.equal(undefined)
      expect(process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI).to.equal(undefined)
      expect(process.env.AWS_CONTAINER_CREDENTIALS_FULL_URI).to.equal(undefined)
      expect(process.env.AWS_CONTAINER_AUTHORIZATION_TOKEN).to.equal(undefined)
    })
  })
})
