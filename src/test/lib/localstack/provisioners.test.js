'use strict'

const expect = require('chai').expect
const dynamodb = require('../../../lib/localstack/provisioners/dynamodb')
const s3 = require('../../../lib/localstack/provisioners/s3')
const secretsmanager = require('../../../lib/localstack/provisioners/secretsmanager')
const ssm = require('../../../lib/localstack/provisioners/ssm')
const kms = require('../../../lib/localstack/provisioners/kms')
const { createContext } = require('../../../lib/localstack/intrinsics')

function noopLogger () {}

function makeDynamoClientStub (initialTables = []) {
  const tables = new Set(initialTables)
  const created = []
  return {
    tables,
    created,
    send: async (command) => {
      const name = command.constructor.name
      const input = command.input
      if (name === 'ListTablesCommand') return { TableNames: Array.from(tables) }
      if (name === 'CreateTableCommand') {
        tables.add(input.TableName)
        created.push(input)
        return {}
      }
      if (name === 'DeleteTableCommand') {
        tables.delete(input.TableName)
        return {}
      }
      if (name === 'UpdateTimeToLiveCommand') return {}
      throw new Error(`unexpected DynamoDB command ${name}`)
    }
  }
}

// The waitUntil* helpers poll the client; we can short-circuit them by
// monkey-patching the module after first require. A simpler approach: the
// provisioner's `waitUntilTableExists` uses dynamic require of the sdk, so
// stubbing it requires providing our own. We do that via require.cache.
function stubSdkWaiters () {
  const sdkPath = require.resolve('@aws-sdk/client-dynamodb')
  const actual = require(sdkPath)
  const patched = Object.assign({}, actual, {
    waitUntilTableExists: async () => ({ state: 'SUCCESS' }),
    waitUntilTableNotExists: async () => ({ state: 'SUCCESS' })
  })
  require.cache[sdkPath].exports = patched
}
try { stubSdkWaiters() } catch (err) { /* SDK not installed in test env; skip */ }

describe('localstack/provisioners', () => {
  describe('dynamodb.provisionResource', () => {
    it('creates a table when it does not exist and populates refs/attrs', async function () {
      if (!canLoadSdk('@aws-sdk/client-dynamodb')) return this.skip()
      const client = makeDynamoClientStub()
      const ctx = createContext({ serverless: { service: { provider: { stage: 'test', region: 'us-east-1' } } } })
      const resource = {
        Type: 'AWS::DynamoDB::Table',
        Properties: {
          TableName: 'example-data-test',
          AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }],
          KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
          BillingMode: 'PAY_PER_REQUEST'
        }
      }
      const result = await dynamodb.provisionResource({
        clients: { dynamodb: client },
        logicalId: 'ExampleTable',
        resource,
        ctx,
        reset: false,
        logger: noopLogger
      })
      expect(result.physicalName).to.equal('example-data-test')
      expect(result.reused).to.equal(false)
      expect(client.tables.has('example-data-test')).to.equal(true)
      expect(ctx.refs.ExampleTable).to.equal('example-data-test')
      expect(ctx.attrs.ExampleTable.Arn).to.match(/table\/example-data-test$/)
      expect(ctx.attrs.ExampleTable.StreamArn).to.match(/stream\/local$/)
    })

    it('is idempotent: skips when table already exists', async function () {
      if (!canLoadSdk('@aws-sdk/client-dynamodb')) return this.skip()
      const client = makeDynamoClientStub(['shipping-label-data-test'])
      const ctx = createContext({ serverless: { service: { provider: { stage: 'test', region: 'us-east-1' } } } })
      const resource = {
        Type: 'AWS::DynamoDB::Table',
        Properties: {
          TableName: 'example-data-test',
          AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }],
          KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }]
        }
      }
      const result = await dynamodb.provisionResource({
        clients: { dynamodb: client },
        logicalId: 'ExampleTable',
        resource,
        ctx,
        reset: false,
        logger: noopLogger
      })
      expect(result.reused).to.equal(true)
      expect(client.created.length).to.equal(0)
    })

    it('deletes and re-creates under --reset-localstack', async function () {
      if (!canLoadSdk('@aws-sdk/client-dynamodb')) return this.skip()
      const client = makeDynamoClientStub(['example-data-test'])
      const ctx = createContext({ serverless: { service: { provider: { stage: 'test', region: 'us-east-1' } } } })
      const resource = {
        Type: 'AWS::DynamoDB::Table',
        Properties: {
          TableName: 'example-data-test',
          AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }],
          KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }]
        }
      }
      await dynamodb.provisionResource({
        clients: { dynamodb: client },
        logicalId: 'ExampleTable',
        resource,
        ctx,
        reset: true,
        logger: noopLogger
      })
      expect(client.created.length).to.equal(1)
    })

    it('returns null when TableName cannot be resolved', async function () {
      if (!canLoadSdk('@aws-sdk/client-dynamodb')) return this.skip()
      const client = makeDynamoClientStub()
      const ctx = createContext({ serverless: { service: { provider: { stage: 'test', region: 'us-east-1' } } } })
      const resource = {
        Type: 'AWS::DynamoDB::Table',
        Properties: { TableName: { Ref: 'UnknownParam' } }
      }
      const result = await dynamodb.provisionResource({
        clients: { dynamodb: client },
        logicalId: 'T',
        resource,
        ctx,
        reset: false,
        logger: noopLogger
      })
      expect(result).to.equal(null)
    })
  })

  describe('s3.provisionResource', () => {
    it('lowercases bucket names and creates idempotently', async function () {
      if (!canLoadSdk('@aws-sdk/client-s3')) return this.skip()
      const buckets = new Set()
      const client = {
        send: async (command) => {
          const name = command.constructor.name
          if (name === 'HeadBucketCommand') {
            if (buckets.has(command.input.Bucket)) return {}
            const err = new Error('not found')
            err.$metadata = { httpStatusCode: 404 }
            err.name = 'NotFound'
            throw err
          }
          if (name === 'CreateBucketCommand') {
            buckets.add(command.input.Bucket)
            return {}
          }
          throw new Error(`unexpected S3 command ${name}`)
        }
      }
      const ctx = createContext({ serverless: { service: { provider: { stage: 'test' } } } })
      const resource = {
        Type: 'AWS::S3::Bucket',
        Properties: { BucketName: 'Example-Test-Bucket' }
      }
      const first = await s3.provisionResource({
        clients: { s3: client }, logicalId: 'ExampleBucket', resource, ctx, reset: false, logger: noopLogger
      })
      const second = await s3.provisionResource({
        clients: { s3: client }, logicalId: 'ExampleBucket', resource, ctx, reset: false, logger: noopLogger
      })
      expect(first.physicalName).to.equal('example-test-bucket')
      expect(first.reused).to.equal(false)
      expect(second.reused).to.equal(true)
      expect(buckets.size).to.equal(1)
    })
  })

  describe('secretsmanager.provisionResource', () => {
    it('creates a secret with literal SecretString', async function () {
      if (!canLoadSdk('@aws-sdk/client-secrets-manager')) return this.skip()
      const store = new Map()
      const client = {
        send: async (command) => {
          const name = command.constructor.name
          if (name === 'DescribeSecretCommand') {
            if (!store.has(command.input.SecretId)) {
              const err = new Error('not found')
              err.name = 'ResourceNotFoundException'
              throw err
            }
            return {}
          }
          if (name === 'CreateSecretCommand') {
            store.set(command.input.Name, command.input.SecretString)
            return {}
          }
          if (name === 'PutSecretValueCommand') {
            store.set(command.input.SecretId, command.input.SecretString)
            return {}
          }
          throw new Error(`unexpected secrets command ${name}`)
        }
      }
      const ctx = createContext({ serverless: { service: { provider: { stage: 'test', region: 'us-east-1' } } } })
      const resource = {
        Type: 'AWS::SecretsManager::Secret',
        Properties: { Name: 'example-service/test/auth-token', SecretString: '{"token":"abc"}' }
      }
      await secretsmanager.provisionResource({
        clients: { secretsManager: client },
        logicalId: 'AuthToken', resource, ctx, reset: false, logger: noopLogger
      })
      expect(store.get('example-service/test/auth-token')).to.equal('{"token":"abc"}')
    })
  })

  describe('ssm.provisionResource', () => {
    it('puts a parameter with the resolved value', async function () {
      if (!canLoadSdk('@aws-sdk/client-ssm')) return this.skip()
      const store = new Map()
      const client = {
        send: async (command) => {
          const name = command.constructor.name
          if (name === 'PutParameterCommand') {
            store.set(command.input.Name, command.input.Value)
            return {}
          }
          if (name === 'DeleteParameterCommand') {
            store.delete(command.input.Name)
            return {}
          }
          throw new Error(`unexpected ssm command ${name}`)
        }
      }
      const ctx = createContext({ serverless: { service: { provider: { stage: 'test', region: 'us-east-1' } } } })
      const resource = {
        Type: 'AWS::SSM::Parameter',
        Properties: { Name: 'some-param', Type: 'String', Value: 'hello' }
      }
      await ssm.provisionResource({
        clients: { ssm: client },
        logicalId: 'P', resource, ctx, reset: false, logger: noopLogger
      })
      expect(store.get('some-param')).to.equal('hello')
    })
  })

  describe('kms.provisionResource', () => {
    it('creates a key and caches the logical reference', async function () {
      if (!canLoadSdk('@aws-sdk/client-kms')) return this.skip()
      const client = {
        send: async (command) => {
          const name = command.constructor.name
          if (name === 'CreateKeyCommand') {
            return {
              KeyMetadata: {
                KeyId: 'abc-123',
                Arn: 'arn:aws:kms:us-east-1:000000000000:key/abc-123'
              }
            }
          }
          throw new Error(`unexpected kms command ${name}`)
        }
      }
      const ctx = createContext({ serverless: { service: { provider: { stage: 'test', region: 'us-east-1' } } } })
      const resource = {
        Type: 'AWS::KMS::Key',
        Properties: { Description: 'test' }
      }
      const result = await kms.provisionResource({
        clients: { kms: client },
        logicalId: 'ExampleEncryptionKey',
        resource, ctx, reset: false, logger: noopLogger
      })
      expect(result.KeyId).to.equal('abc-123')
      expect(ctx.refs.ExampleEncryptionKey).to.equal('abc-123')
      expect(ctx.attrs.ExampleEncryptionKey.Arn).to.match(/^arn:aws:kms/)
    })
  })
})

function canLoadSdk (pkg) {
  try {
    require(pkg)
    return true
  } catch (err) {
    return false
  }
}
