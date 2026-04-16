'use strict'

/**
 * Minimum Leo/RStreams bus surface required by `leo-sdk` (see
 * https://leoplatform.github.io/Nodejs/interfaces/index.ConfigurationResources.html).
 *
 * `leo-sdk` reads `RSTREAMS_CONFIG` and treats each `resources.*` entry as a
 * physical DynamoDB table / bucket name. For a LocalStack-hosted mock bus we
 * provision tables with the literal logical names (`LeoStream`, `LeoCron`,
 * `LeoEvent`, `LeoSettings`, `LeoSystem`) and a bucket `leo-s3`, then wire
 * those into `RSTREAMS_CONFIG` via `config.injectEnv`.
 *
 * Key schemas mirror the upstream Leo bootstrap CloudFormation from
 * https://github.com/LeoPlatform/Leo so `leo-sdk` read/write paths work
 * against the local tables without modification.
 */

const LEO_BUS_RESOURCE_NAMES = {
  LeoStream: 'LeoStream',
  LeoCron: 'LeoCron',
  LeoEvent: 'LeoEvent',
  LeoSettings: 'LeoSettings',
  LeoSystem: 'LeoSystem',
  LeoS3: 'leo-s3',
  LeoKinesisStream: 'LeoKinesisStream',
  LeoFirehoseStream: 'LeoFirehoseStream'
}

/**
 * Structured manifest (not a real CloudFormation template) consumed directly
 * by the provisioners.
 */
function getLeoBusManifest () {
  return {
    tables: [
      {
        TableName: LEO_BUS_RESOURCE_NAMES.LeoStream,
        AttributeDefinitions: [
          { AttributeName: 'event', AttributeType: 'S' },
          { AttributeName: 'end', AttributeType: 'S' }
        ],
        KeySchema: [
          { AttributeName: 'event', KeyType: 'HASH' },
          { AttributeName: 'end', KeyType: 'RANGE' }
        ],
        BillingMode: 'PAY_PER_REQUEST'
      },
      {
        TableName: LEO_BUS_RESOURCE_NAMES.LeoCron,
        AttributeDefinitions: [
          { AttributeName: 'id', AttributeType: 'S' }
        ],
        KeySchema: [
          { AttributeName: 'id', KeyType: 'HASH' }
        ],
        BillingMode: 'PAY_PER_REQUEST'
      },
      {
        TableName: LEO_BUS_RESOURCE_NAMES.LeoEvent,
        AttributeDefinitions: [
          { AttributeName: 'event', AttributeType: 'S' }
        ],
        KeySchema: [
          { AttributeName: 'event', KeyType: 'HASH' }
        ],
        BillingMode: 'PAY_PER_REQUEST'
      },
      {
        TableName: LEO_BUS_RESOURCE_NAMES.LeoSettings,
        AttributeDefinitions: [
          { AttributeName: 'id', AttributeType: 'S' }
        ],
        KeySchema: [
          { AttributeName: 'id', KeyType: 'HASH' }
        ],
        BillingMode: 'PAY_PER_REQUEST'
      },
      {
        TableName: LEO_BUS_RESOURCE_NAMES.LeoSystem,
        AttributeDefinitions: [
          { AttributeName: 'system', AttributeType: 'S' }
        ],
        KeySchema: [
          { AttributeName: 'system', KeyType: 'HASH' }
        ],
        BillingMode: 'PAY_PER_REQUEST'
      }
    ],
    buckets: [
      { Bucket: LEO_BUS_RESOURCE_NAMES.LeoS3 }
    ]
  }
}

/**
 * Build the `RSTREAMS_CONFIG` JSON pointing at this mock Leo bus.
 * Matches the schema produced by `generateConfig.js` at deploy time.
 */
function getRStreamsConfigValue (cfg) {
  return {
    region: cfg.region,
    kinesis: LEO_BUS_RESOURCE_NAMES.LeoKinesisStream,
    s3: LEO_BUS_RESOURCE_NAMES.LeoS3,
    firehose: LEO_BUS_RESOURCE_NAMES.LeoFirehoseStream,
    resources: Object.assign({}, LEO_BUS_RESOURCE_NAMES, { Region: cfg.region })
  }
}

/**
 * Import-value lookup table used by the intrinsics resolver. CloudFormation
 * `Fn::ImportValue: ${leoStack}-LeoStream` style references resolve to the
 * physical names of the mock Leo bus resources regardless of the configured
 * `leoStack`.
 */
function getImportValueRegistry (leoStack) {
  const registry = {}
  const stackPrefix = leoStack ? `${leoStack}-` : ''
  Object.entries(LEO_BUS_RESOURCE_NAMES).forEach(([key, value]) => {
    registry[`${stackPrefix}${key}`] = value
    registry[key] = value
  })
  return registry
}

module.exports = {
  LEO_BUS_RESOURCE_NAMES,
  getLeoBusManifest,
  getRStreamsConfigValue,
  getImportValueRegistry
}
