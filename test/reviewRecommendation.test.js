const test = require('node:test')
const assert = require('node:assert')

const reviewRecommendation = require('../src/reviewRecommendation')

const recommendation = {
  name: 'acme-invoice',
  confidence: 0.9,
  candidates: [
    { name: 'acme-invoice', confidence: 0.9 },
    { name: 'january-billing', confidence: 0.8 }
  ]
}

test('reviewRecommendation: accepts the default or selects an alternative', async () => {
  const accepted = await reviewRecommendation({
    recommendation,
    relativeFilePath: 'invoice.pdf',
    _case: 'kebabCase',
    chars: 48,
    ask: async () => ''
  })
  assert.deepStrictEqual(accepted, { action: 'accept', name: 'acme-invoice' })

  const chosen = await reviewRecommendation({
    recommendation,
    relativeFilePath: 'invoice.pdf',
    _case: 'kebabCase',
    chars: 48,
    ask: async () => '2'
  })
  assert.deepStrictEqual(chosen, { action: 'choice', name: 'january-billing' })
})

test('reviewRecommendation: sanitizes edited names', async () => {
  const answers = ['edit', 'Acme / January Invoice']
  const reviewed = await reviewRecommendation({
    recommendation,
    relativeFilePath: 'invoice.pdf',
    _case: 'kebabCase',
    chars: 48,
    ask: async () => answers.shift()
  })
  assert.deepStrictEqual(reviewed, {
    action: 'edit',
    name: 'acme-january-invoice'
  })
})

test('reviewRecommendation: supports skip and rejects invalid choices', async () => {
  const skipped = await reviewRecommendation({
    recommendation,
    relativeFilePath: 'invoice.pdf',
    _case: 'kebabCase',
    chars: 48,
    ask: async () => 'skip'
  })
  assert.deepStrictEqual(skipped, { action: 'skip', name: null })

  await assert.rejects(
    () => reviewRecommendation({
      recommendation,
      relativeFilePath: 'invoice.pdf',
      _case: 'kebabCase',
      chars: 48,
      ask: async () => '9'
    }),
    /Invalid review choice/
  )
})

test('reviewRecommendation: requires a TTY when no input adapter is supplied', async () => {
  if (process.stdin.isTTY && process.stdout.isTTY) return
  await assert.rejects(
    () => reviewRecommendation.defaultAsk('Choose: '),
    /interactive terminal/
  )
})
