const test = require('node:test')
const assert = require('node:assert/strict')
const { validateBaseUrl, isPrivateHost } = require('../src/endpointSecurity')

test('endpoint validation preserves loopback URLs and rejects bad protocols and credentials', () => {
  assert.strictEqual(validateBaseUrl('http://127.0.0.1:11434/', { provider: 'ollama' }), 'http://127.0.0.1:11434')
  assert.throws(() => validateBaseUrl('file:///etc/passwd'), /HTTP or HTTPS/)
  assert.throws(() => validateBaseUrl('http://user:pass@localhost'), /credentials/)
  assert.strictEqual(validateBaseUrl('http://localhost:1234', { provider: 'lm-studio' }), 'http://localhost:1234')
  assert.throws(() => validateBaseUrl('http://example.org', { provider: 'openai' }), /HTTPS/)
})

test('endpoint privacy check identifies public versus private hosts', () => {
  assert.strictEqual(isPrivateHost('127.0.0.1'), true)
  assert.strictEqual(isPrivateHost('10.1.2.3'), true)
  assert.strictEqual(isPrivateHost('192.168.1.5'), true)
  assert.strictEqual(isPrivateHost('100.64.0.1'), true)
  assert.strictEqual(isPrivateHost('2001:db8::1'), false)
  assert.strictEqual(isPrivateHost('8.8.8.8'), false)
})
