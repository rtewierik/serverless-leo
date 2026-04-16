'use strict'

const expect = require('chai').expect
const { getLeoBusManifest, getRStreamsConfigValue, getImportValueRegistry, LEO_BUS_RESOURCE_NAMES } = require('../../../lib/localstack/leo-bus-template')

describe('localstack/leo-bus-template', () => {
  it('returns manifest with the five core Leo tables and leo-s3 bucket', () => {
    const manifest = getLeoBusManifest()
    const tableNames = manifest.tables.map((t) => t.TableName)
    expect(tableNames).to.have.members(['LeoStream', 'LeoCron', 'LeoEvent', 'LeoSettings', 'LeoSystem'])
    expect(manifest.buckets.map((b) => b.Bucket)).to.include('leo-s3')
  })

  it('uses PAY_PER_REQUEST billing for every table', () => {
    for (const table of getLeoBusManifest().tables) {
      expect(table.BillingMode).to.equal('PAY_PER_REQUEST')
    }
  })

  it('builds RSTREAMS_CONFIG that matches leo-sdk ConfigurationResources shape', () => {
    const value = getRStreamsConfigValue({ region: 'us-west-2' })
    expect(value.region).to.equal('us-west-2')
    expect(value.kinesis).to.equal(LEO_BUS_RESOURCE_NAMES.LeoKinesisStream)
    expect(value.s3).to.equal(LEO_BUS_RESOURCE_NAMES.LeoS3)
    expect(value.firehose).to.equal(LEO_BUS_RESOURCE_NAMES.LeoFirehoseStream)
    expect(value.resources).to.have.all.keys([
      'LeoStream', 'LeoCron', 'LeoEvent', 'LeoSettings', 'LeoSystem',
      'LeoS3', 'LeoKinesisStream', 'LeoFirehoseStream', 'Region'
    ])
  })

  it('registers import-value keys with and without leoStack prefix', () => {
    const registry = getImportValueRegistry('TestBus')
    expect(registry['TestBus-LeoStream']).to.equal('LeoStream')
    expect(registry['TestBus-LeoEvent']).to.equal('LeoEvent')
    expect(registry.LeoStream).to.equal('LeoStream')
    expect(registry.LeoCron).to.equal('LeoCron')
  })

  it('registers keys without prefix when leoStack is missing', () => {
    const registry = getImportValueRegistry()
    expect(registry.LeoStream).to.equal('LeoStream')
    expect(registry['-LeoStream']).to.equal(undefined)
  })
})
