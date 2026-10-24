const test = require('node:test')
const assert = require('node:assert/strict')
const {
  sanitizeFilenamePart,
  truncateAtBoundary,
  validateBaseName
} = require('../src/filename')

test('filename: sanitizes separators, controls, and Windows-invalid characters', () => {
  assert.strictEqual(sanitizeFilenamePart('a/b\\c\n:d?'), 'a b c d')
})

test('filename: rejects empty, dot-only, and non-string names', () => {
  assert.throws(() => validateBaseName('...  '), /empty or unsafe/)
  assert.throws(() => validateBaseName(''), /empty or unsafe/)
  assert.throws(() => validateBaseName(null), /must be text/)
})

test('filename: truncates by Unicode code points and respects platform reserved names', () => {
  assert.strictEqual(validateBaseName('CON', { maxChars: 20 }), 'CON_file')
  assert.strictEqual(validateBaseName('📄annual-report', { maxChars: 3 }), '📄an')
})

test('filename: never returns a path component or trailing dot', () => {
  assert.strictEqual(validateBaseName('../secret. '), 'secret')
  assert.strictEqual(validateBaseName('invoice/name'), 'invoice name')
})

test('filename: enforces UTF-8 byte bounds for multibyte text', () => {
  const name = validateBaseName('💾'.repeat(100), { maxChars: 100, maxBytes: 31 })
  assert.ok(Buffer.byteLength(name, 'utf8') <= 31)
})

test('filename: truncates at a useful word boundary when possible', () => {
  assert.strictEqual(
    truncateAtBoundary('quarterly-revenue-report', 20),
    'quarterly-revenue'
  )
  assert.strictEqual(
    truncateAtBoundary('averylongunbrokenfilename', 10),
    'averylongu'
  )
})
