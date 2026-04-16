'use strict'

const dynamodb = require('./dynamodb')
const s3 = require('./s3')
const kms = require('./kms')
const secretsmanager = require('./secretsmanager')
const ssm = require('./ssm')

const SUPPORTED_TYPES = new Set([
  dynamodb.SUPPORTED_TYPE,
  s3.SUPPORTED_TYPE,
  kms.KEY_TYPE,
  kms.ALIAS_TYPE,
  secretsmanager.SUPPORTED_TYPE,
  ssm.SUPPORTED_TYPE
])

async function dispatch (args) {
  const { resource } = args
  switch (resource.Type) {
    case dynamodb.SUPPORTED_TYPE:
      return dynamodb.provisionResource(args)
    case s3.SUPPORTED_TYPE:
      return s3.provisionResource(args)
    case kms.KEY_TYPE:
    case kms.ALIAS_TYPE:
      return kms.provisionResource(args)
    case secretsmanager.SUPPORTED_TYPE:
      return secretsmanager.provisionResource(args)
    case ssm.SUPPORTED_TYPE:
      return ssm.provisionResource(args)
    default:
      return null
  }
}

module.exports = {
  SUPPORTED_TYPES,
  dispatch,
  dynamodb,
  s3,
  kms,
  secretsmanager,
  ssm
}
