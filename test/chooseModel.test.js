const test = require('node:test')
const assert = require('node:assert')
const http = require('http')

const chooseModel = require('../src/chooseModel')
const { chooseModels, selectModels } = chooseModel

const withServer = async (handler, run) => {
  const server = http.createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address()
    return await run(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('chooseModel: routes text and vision work to suitable installed models', () => {
  const selected = selectModels({
    models: [
      { name: 'llava:13b' },
      { name: 'qwen2.5:14b' },
      { name: 'deepseek-coder:latest' }
    ]
  })

  assert.strictEqual(selected.textModel, 'qwen2.5:14b')
  assert.strictEqual(selected.visionModel, 'llava:13b')
})

test('chooseModel: uses one capable model when it is the only option', () => {
  const selected = selectModels({ models: [{ name: 'gemma3:12b' }] })

  assert.strictEqual(selected.textModel, 'gemma3:12b')
  assert.strictEqual(selected.visionModel, 'gemma3:12b')
})

test('chooseModel: falls back to the text model when no vision model is installed', () => {
  const selected = selectModels({ models: [{ name: 'mistral:7b' }] })

  assert.strictEqual(selected.textModel, 'mistral:7b')
  assert.strictEqual(selected.visionModel, 'mistral:7b')
})

test('chooseModel: discovers and routes Ollama models', async () => {
  await withServer((req, res) => {
    assert.strictEqual(req.url, '/api/tags')
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({
      models: [{ name: 'llava:13b' }, { name: 'qwen2.5:14b' }]
    }))
  }, async baseURL => {
    const selected = await chooseModels({ provider: 'ollama', baseURL })
    assert.deepStrictEqual(selected, {
      textModel: 'qwen2.5:14b',
      visionModel: 'llava:13b'
    })
  })
})

test('chooseModel: discovers LM Studio model ids and supports vision purpose', async () => {
  await withServer((req, res) => {
    assert.strictEqual(req.url, '/v1/models')
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({
      data: [{ id: 'mistral:7b' }, { id: 'qwen2-vl:7b' }]
    }))
  }, async baseURL => {
    const model = await chooseModel({
      provider: 'lm-studio',
      baseURL,
      purpose: 'vision'
    })
    assert.strictEqual(model, 'qwen2-vl:7b')
  })
})

test('chooseModel: uses the built-in OpenAI model list', async () => {
  const selected = await chooseModels({
    provider: 'openai',
    baseURL: 'https://api.openai.com'
  })
  assert.deepStrictEqual(selected, {
    textModel: 'gpt-4o',
    visionModel: 'gpt-4o'
  })
})

test('chooseModel: rejects unsupported providers and empty model lists', async () => {
  await assert.rejects(
    () => chooseModels({ provider: 'unsupported', baseURL: 'http://127.0.0.1:1' }),
    /No supported provider/
  )

  await withServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ models: [] }))
  }, async baseURL => {
    await assert.rejects(
      () => chooseModels({ provider: 'ollama', baseURL }),
      /No suitable model/
    )
  })
})

test('chooseModel: rejects model records without an id or name', async () => {
  await withServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ data: [{ other: 'value' }] }))
  }, async baseURL => {
    await assert.rejects(
      () => chooseModels({ provider: 'lm-studio', baseURL }),
      /does not contain id or name/
    )
  })
})
