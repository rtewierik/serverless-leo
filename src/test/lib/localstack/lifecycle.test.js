'use strict'

const expect = require('chai').expect
const Module = require('module')

// Stub child_process.spawnSync before the lifecycle module is loaded so we
// can drive docker interactions deterministically.
const originalLoad = Module._load
const spawnCalls = []
let spawnResponder = () => ({ status: 0, stdout: '', stderr: '' })

function installStub () {
  Module._load = function (request, parent, isMain) {
    if (request === 'child_process') {
      return {
        spawnSync: (cmd, args) => {
          spawnCalls.push([cmd].concat(args))
          return spawnResponder(cmd, args)
        }
      }
    }
    return originalLoad.call(this, request, parent, isMain)
  }
}
function uninstallStub () {
  Module._load = originalLoad
}

describe('localstack/lifecycle (docker interactions)', () => {
  let lifecycle

  before(() => {
    installStub()
    // Purge the lifecycle module from the cache so our stub takes effect
    const lifecyclePath = require.resolve('../../../lib/localstack/lifecycle')
    delete require.cache[lifecyclePath]
    lifecycle = require('../../../lib/localstack/lifecycle')
  })

  beforeEach(() => {
    spawnCalls.length = 0
    spawnResponder = () => ({ status: 0, stdout: '', stderr: '' })
  })

  after(() => {
    uninstallStub()
    delete require.cache[require.resolve('../../../lib/localstack/lifecycle')]
  })

  it('isDockerAvailable returns true when `docker version` exits 0', () => {
    spawnResponder = () => ({ status: 0, stdout: '24.0.0', stderr: '' })
    expect(lifecycle.isDockerAvailable()).to.equal(true)
  })

  it('isDockerAvailable returns false when docker is missing', () => {
    spawnResponder = () => ({ status: 1, stdout: '', stderr: 'docker: command not found' })
    expect(lifecycle.isDockerAvailable()).to.equal(false)
  })

  it('inspectContainer parses running + status from docker inspect', () => {
    spawnResponder = (cmd, args) => {
      expect(cmd).to.equal('docker')
      expect(args).to.include('inspect')
      return { status: 0, stdout: 'true|running\n', stderr: '' }
    }
    const info = lifecycle.inspectContainer('foo')
    expect(info).to.deep.equal({ exists: true, running: true, status: 'running' })
  })

  it('inspectContainer returns exists=false on non-zero exit', () => {
    spawnResponder = () => ({ status: 1, stdout: '', stderr: 'No such object: foo' })
    const info = lifecycle.inspectContainer('foo')
    expect(info).to.deep.equal({ exists: false, running: false, status: null })
  })

  it('teardown stops and removes the container', async () => {
    // First call: docker version check. Then inspect (exists). Then stop, rm.
    let callIndex = 0
    spawnResponder = (cmd, args) => {
      callIndex++
      if (args[0] === 'version') return { status: 0, stdout: '24.0.0', stderr: '' }
      if (args[0] === 'inspect') return { status: 0, stdout: 'true|running', stderr: '' }
      return { status: 0, stdout: '', stderr: '' }
    }
    await lifecycle.teardown({ cli: { log: () => {} }, service: { custom: { leo: { localstack: { enabled: true } } } } })
    const subcommands = spawnCalls.map((c) => c[1])
    expect(subcommands).to.include('stop')
    expect(subcommands).to.include('rm')
    expect(callIndex).to.be.at.least(3)
  })
})
