'use strict'

const { DEFAULT_CONFIG, getLocalStackConfig, isEnabled, endpoint } = require('./index-config')
const lifecycle = require('./lifecycle')
const provision = require('./provision')
const config = require('./config')
const clients = require('./clients')
const leoBusTemplate = require('./leo-bus-template')
const intrinsics = require('./intrinsics')

module.exports = {
  DEFAULT_CONFIG,
  getLocalStackConfig,
  isEnabled,
  endpoint,
  lifecycle,
  provision,
  config,
  clients,
  intrinsics,
  leoBusTemplate
}
