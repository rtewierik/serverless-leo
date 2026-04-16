'use strict'

const { tryResolve } = require('../intrinsics')

const SUPPORTED_TYPE = 'AWS::S3::Bucket'

async function bucketExists (client, name) {
  const { HeadBucketCommand } = require('@aws-sdk/client-s3')
  try {
    await client.send(new HeadBucketCommand({ Bucket: name }))
    return true
  } catch (err) {
    if (err.$metadata && err.$metadata.httpStatusCode === 404) return false
    if (err.name === 'NotFound' || err.name === 'NoSuchBucket') return false
    throw err
  }
}

async function emptyAndDelete (client, name, logger) {
  const { ListObjectsV2Command, DeleteObjectsCommand, DeleteBucketCommand } = require('@aws-sdk/client-s3')
  let continuationToken
  do {
    const list = await client.send(new ListObjectsV2Command({ Bucket: name, ContinuationToken: continuationToken }))
    const objects = (list.Contents || []).map((o) => ({ Key: o.Key }))
    if (objects.length > 0) {
      await client.send(new DeleteObjectsCommand({ Bucket: name, Delete: { Objects: objects } }))
    }
    continuationToken = list.IsTruncated ? list.NextContinuationToken : undefined
  } while (continuationToken)
  await client.send(new DeleteBucketCommand({ Bucket: name }))
  logger(`deleted S3 bucket ${name}`)
}

async function provisionBucketManifest (clients, manifest, logger) {
  const { CreateBucketCommand } = require('@aws-sdk/client-s3')
  const client = clients.s3
  if (await bucketExists(client, manifest.Bucket)) {
    logger(`S3 bucket ${manifest.Bucket} already exists; skipping`)
    return { Bucket: manifest.Bucket, reused: true }
  }
  await client.send(new CreateBucketCommand({ Bucket: manifest.Bucket }))
  logger(`created S3 bucket ${manifest.Bucket}`)
  return { Bucket: manifest.Bucket, reused: false }
}

async function provisionResource ({ clients, logicalId, resource, ctx, reset, logger }) {
  if (resource.Type !== SUPPORTED_TYPE) return null

  const { CreateBucketCommand } = require('@aws-sdk/client-s3')
  const client = clients.s3
  const properties = resource.Properties || {}

  const resolved = tryResolve(properties.BucketName, ctx)
  if (resolved.unresolved) {
    logger(`skipping ${logicalId}: cannot resolve BucketName (${resolved.reason})`)
    return null
  }
  const name = resolved.resolved
  if (name == null) {
    // Serverless auto-generates deployment bucket names; not critical for local invoke
    logger(`skipping ${logicalId}: no BucketName`)
    return null
  }
  const physicalName = String(name).toLowerCase()

  const exists = await bucketExists(client, physicalName)
  if (exists) {
    if (reset) {
      await emptyAndDelete(client, physicalName, logger)
    } else {
      logger(`S3 bucket ${physicalName} exists; skipping`)
      ctx.refs[logicalId] = physicalName
      ctx.attrs[logicalId] = Object.assign({}, ctx.attrs[logicalId], {
        Arn: `arn:aws:s3:::${physicalName}`,
        DomainName: `${physicalName}.s3.localhost.localstack.cloud`
      })
      return { physicalName, reused: true }
    }
  }

  await client.send(new CreateBucketCommand({ Bucket: physicalName }))
  logger(`created S3 bucket ${physicalName}`)

  ctx.refs[logicalId] = physicalName
  ctx.attrs[logicalId] = Object.assign({}, ctx.attrs[logicalId], {
    Arn: `arn:aws:s3:::${physicalName}`,
    DomainName: `${physicalName}.s3.localhost.localstack.cloud`
  })
  return { physicalName, reused: false }
}

module.exports = {
  SUPPORTED_TYPE,
  provisionResource,
  provisionBucketManifest,
  bucketExists
}
