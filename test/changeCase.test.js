const test = require('node:test')
const assert = require('node:assert')

const changeCase = require('../src/changeCase')

test('changeCase: applies known case styles', async () => {
  assert.strictEqual(await changeCase({ text: 'two words', _case: 'kebabCase' }), 'two-words')
  assert.strictEqual(await changeCase({ text: 'two words', _case: 'snakeCase' }), 'two_words')
  assert.strictEqual(await changeCase({ text: 'two words', _case: 'camelCase' }), 'twoWords')
  assert.strictEqual(await changeCase({ text: 'two words', _case: 'pascalCase' }), 'TwoWords')
})

test('changeCase: falls back to kebabCase for unknown style', async () => {
  const result = await changeCase({ text: 'two words', _case: 'notARealCase' })
  assert.strictEqual(result, 'two-words')
})

test('changeCase: does not treat prototype props as valid cases', async () => {
  // e.g. "toString" exists on objects but is not a real case fn -> fallback
  const result = await changeCase({ text: 'two words', _case: 'toString' })
  assert.strictEqual(result, 'two-words')
})
