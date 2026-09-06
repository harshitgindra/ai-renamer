const test = require('node:test')
const assert = require('node:assert')
const path = require('path')

// Replace getModelResponse in the require cache with a stub before loading
// getNewName, so we control the "model" output deterministically.
const gmrPath = require.resolve('../src/getModelResponse')

let stubbedResponse = ''
let shouldThrow = false
require.cache[gmrPath] = {
  id: gmrPath,
  filename: gmrPath,
  loaded: true,
  exports: async () => {
    if (shouldThrow) throw new Error('model failed')
    return stubbedResponse
  }
}

const getNewName = require('../src/getNewName')

const baseOpts = { _case: 'kebabCase', chars: 20, content: 'some content', language: 'English', relativeFilePath: 'x.txt' }

test('getNewName: returns cased filename from a clean response', async () => {
  stubbedResponse = 'Quarterly Report'
  shouldThrow = false
  const name = await getNewName({ ...baseOpts })
  assert.strictEqual(name, 'quarterly-report')
})

test('getNewName: takes the last non-empty line (ignores preamble)', async () => {
  stubbedResponse = 'Sure, here is the filename:\nquarterly report'
  const name = await getNewName({ ...baseOpts })
  // must NOT be corrupted with the leading prose
  assert.strictEqual(name, 'quarterly-report')
})

test('getNewName: reads from the start (no garbage prefix from slicing tail)', async () => {
  stubbedResponse = 'meaningful-financial-summary-of-the-year'
  const name = await getNewName({ ...baseOpts, chars: 10 })
  assert.ok(name.startsWith('meaningful'), `got: ${name}`)
})

test('getNewName: returns null on empty model response', async () => {
  stubbedResponse = '   \n  '
  const name = await getNewName({ ...baseOpts })
  assert.strictEqual(name, null)
})

test('getNewName: returns null when model throws', async () => {
  shouldThrow = true
  const name = await getNewName({ ...baseOpts })
  assert.strictEqual(name, null)
  shouldThrow = false
})

test('getNewName: includes videoPrompt and customPrompt branches', async () => {
  stubbedResponse = 'holiday montage'
  shouldThrow = false
  const name = await getNewName({
    ...baseOpts,
    content: null,
    videoPrompt: 'Analyze these frames',
    customPrompt: 'Focus on the location'
  })
  assert.strictEqual(name, 'holiday-montage')
})

test('getNewName: cleanup restores module cache', () => {
  delete require.cache[gmrPath]
  assert.ok(path.isAbsolute(gmrPath))
})
