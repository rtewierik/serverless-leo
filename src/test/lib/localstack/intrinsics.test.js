'use strict'

const expect = require('chai').expect
const { createContext, resolve, tryResolve, UnresolvedIntrinsicError } = require('../../../lib/localstack/intrinsics')

describe('localstack/intrinsics', () => {
  const baseServerless = {
    service: {
      service: 'example-service',
      provider: { stage: 'test', region: 'us-east-1', stackName: 'example-service-test' }
    }
  }

  it('resolves pseudo parameters via Ref', () => {
    const ctx = createContext({ serverless: baseServerless })
    expect(resolve({ Ref: 'AWS::Region' }, ctx)).to.equal('us-east-1')
    expect(resolve({ Ref: 'AWS::Partition' }, ctx)).to.equal('aws')
    expect(resolve({ Ref: 'AWS::StackName' }, ctx)).to.equal('example-service-test')
  })

  it('resolves Fn::Sub with pseudo parameters and local vars', () => {
    const ctx = createContext({ serverless: baseServerless, refs: { Foo: 'bar' } })
    expect(resolve({ 'Fn::Sub': 'prefix-${AWS::Region}-${Foo}' }, ctx)).to.equal('prefix-us-east-1-bar')
    expect(resolve({ 'Fn::Sub': ['prefix-${Name}', { Name: 'local-var' }] }, ctx)).to.equal('prefix-local-var')
  })

  it('resolves Fn::Join', () => {
    const ctx = createContext({ serverless: baseServerless, refs: { B: 'banana' } })
    expect(resolve({ 'Fn::Join': ['-', ['a', { Ref: 'B' }, 'c']] }, ctx)).to.equal('a-banana-c')
  })

  it('resolves Fn::ImportValue against the registry', () => {
    const ctx = createContext({
      serverless: baseServerless,
      importValueRegistry: { 'TestBus-LeoStream': 'LeoStream', LeoStream: 'LeoStream' }
    })
    expect(resolve({ 'Fn::ImportValue': 'TestBus-LeoStream' }, ctx)).to.equal('LeoStream')
  })

  it('resolves Fn::ImportValue nested inside Fn::Sub', () => {
    const ctx = createContext({
      serverless: baseServerless,
      importValueRegistry: { 'TestBus-LeoStream': 'LeoStream' },
      refs: { LeoStack: 'TestBus' }
    })
    expect(resolve({
      'Fn::ImportValue': { 'Fn::Sub': '${LeoStack}-LeoStream' }
    }, ctx)).to.equal('LeoStream')
  })

  it('falls back on suffix match for Fn::ImportValue', () => {
    const ctx = createContext({
      serverless: baseServerless,
      importValueRegistry: { LeoEvent: 'LeoEvent' }
    })
    expect(resolve({ 'Fn::ImportValue': 'UnknownStack-LeoEvent' }, ctx)).to.equal('LeoEvent')
  })

  it('resolves Fn::GetAtt from attrs table', () => {
    const ctx = createContext({
      serverless: baseServerless,
      attrs: { KmsKey: { Arn: 'arn:aws:kms:us-east-1:000000000000:key/abc' } }
    })
    expect(resolve({ 'Fn::GetAtt': ['KmsKey', 'Arn'] }, ctx)).to.equal('arn:aws:kms:us-east-1:000000000000:key/abc')
    expect(resolve({ 'Fn::GetAtt': 'KmsKey.Arn' }, ctx)).to.equal('arn:aws:kms:us-east-1:000000000000:key/abc')
  })

  it('resolves Fn::Split and Fn::Select', () => {
    const ctx = createContext({ serverless: baseServerless })
    expect(resolve({ 'Fn::Split': [',', 'a,b,c'] }, ctx)).to.deep.equal(['a', 'b', 'c'])
    expect(resolve({ 'Fn::Select': [1, ['a', 'b', 'c']] }, ctx)).to.equal('b')
  })

  it('resolves Fn::If to its true branch', () => {
    const ctx = createContext({ serverless: baseServerless })
    expect(resolve({ 'Fn::If': ['IsProd', 'prod-value', 'dev-value'] }, ctx)).to.equal('prod-value')
  })

  it('recursively resolves nested structures', () => {
    const ctx = createContext({ serverless: baseServerless, refs: { TableName: 'my-table' } })
    const resolved = resolve({
      Properties: {
        TableName: { Ref: 'TableName' },
        Tags: [{ Key: 'region', Value: { Ref: 'AWS::Region' } }]
      }
    }, ctx)
    expect(resolved.Properties.TableName).to.equal('my-table')
    expect(resolved.Properties.Tags[0].Value).to.equal('us-east-1')
  })

  it('throws UnresolvedIntrinsicError for unknown Ref', () => {
    const ctx = createContext({ serverless: baseServerless })
    expect(() => resolve({ Ref: 'UnknownThing' }, ctx)).to.throw(UnresolvedIntrinsicError)
  })

  it('tryResolve returns unresolved flag instead of throwing', () => {
    const ctx = createContext({ serverless: baseServerless })
    const result = tryResolve({ Ref: 'UnknownThing' }, ctx)
    expect(result.unresolved).to.equal(true)
    expect(result.reason).to.match(/Ref: UnknownThing/)
  })
})
