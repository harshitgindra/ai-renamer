const test = require('node:test')
const assert = require('node:assert')

const {
  parseCandidates,
  rankCandidates,
  scoreCandidate
} = require('../src/recommendation')

test('recommendation: parses JSON objects, arrays, and strings', () => {
  assert.deepStrictEqual(
    parseCandidates('{"candidates":["Acme Invoice",{"stem":"January Billing","confidence":0.8}]}'),
    [
      { name: 'Acme Invoice', confidence: 0.5, evidence: [] },
      { name: 'January Billing', confidence: 0.8, evidence: [] }
    ]
  )

  assert.deepStrictEqual(
    parseCandidates('[{"name":"Board Notes","evidence":"meeting title"}]'),
    [{ name: 'Board Notes', confidence: 0.5, evidence: ['meeting title'] }]
  )
})

test('recommendation: falls back to the most filename-like plain response', () => {
  const candidates = parseCandidates('Here is the filename:\nacme-invoice-january\nExplanation follows.')
  assert.strictEqual(candidates[0].name, 'acme-invoice-january')
})

test('recommendation: returns no candidates for empty or unusable structured output', () => {
  assert.deepStrictEqual(parseCandidates(''), [])
  assert.deepStrictEqual(parseCandidates('{"other":[]}'), [])
  assert.deepStrictEqual(parseCandidates('{"candidates":[null,42]}'), [])
  assert.deepStrictEqual(parseCandidates('{"candidates":['), [])
})

test('recommendation: ranking rewards supported specific names over generic ones', () => {
  const candidates = rankCandidates([
    { name: 'generic document', confidence: 0.9, evidence: [] },
    { name: 'acme january invoice', confidence: 0.86, evidence: ['Acme', 'January'] }
  ])

  assert.strictEqual(candidates[0].name, 'acme january invoice')
  assert.ok(scoreCandidate(candidates[0]) > scoreCandidate(candidates[1]))
})
