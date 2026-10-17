const assert = require('node:assert')
const { test } = require('node:test')
const Module = require('node:module')

const preflight = require('../src/preflight')
const { checkDependencies } = preflight

test('preflight: passes when pdfjs-dist is installed', () => {
  // pdfjs-dist is a declared runtime dependency, so it resolves in a healthy
  // checkout. preflight() returns undefined (does not throw) in that case.
  assert.strictEqual(checkDependencies().length, 0)
  assert.doesNotThrow(() => preflight())
})

test('preflight: fails loud with an actionable message when a dep is missing', () => {
  // Simulate the "stale node_modules" case by making require.resolve throw for
  // the pdfjs-dist specifier only, leaving every other module resolvable.
  const original = Module._resolveFilename
  Module._resolveFilename = function (request, ...rest) {
    if (request === 'pdfjs-dist/legacy/build/pdf.mjs') {
      const err = new Error("Cannot find package 'pdfjs-dist'")
      err.code = 'MODULE_NOT_FOUND'
      throw err
    }
    return original.call(this, request, ...rest)
  }

  try {
    const missing = checkDependencies()
    assert.strictEqual(missing.length, 1)
    assert.strictEqual(missing[0].pkg, 'pdfjs-dist')

    assert.throws(
      () => preflight(),
      (err) => {
        assert.match(err.message, /Missing required dependencies/)
        assert.match(err.message, /pdfjs-dist/)
        assert.match(err.message, /npm install/)
        return true
      }
    )
  } finally {
    Module._resolveFilename = original
  }
})
