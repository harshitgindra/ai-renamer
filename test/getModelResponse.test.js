const os = require('os')
const fs = require('fs')
const http = require('http')
const path = require('path')
const test = require('node:test')
const assert = require('node:assert')

const getModelResponse = require('../src/getModelResponse')

// Spin up a throwaway HTTP server that records requests and can be scripted
// to fail a number of times before succeeding (to exercise retry logic).
const startServer = (handler) => new Promise(resolve => {
  const server = http.createServer(handler)
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    resolve({ server, baseURL: `http://127.0.0.1:${port}` })
  })
})

test('getModelResponse: ollama returns response and sends deterministic opts', async () => {
  let received
  let requestHeaders
  let requestPath
  const { server, baseURL } = await startServer((req, res) => {
    requestHeaders = req.headers
    requestPath = req.url
    let body = ''
    req.on('data', c => { body += c })
    req.on('end', () => {
      received = JSON.parse(body)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ response: 'my-file' }))
    })
  })
  const result = await getModelResponse({
    provider: 'ollama',
    model: 'm',
    prompt: 'p',
    systemPrompt: 'system rules',
    baseURL
  })
  assert.strictEqual(result, 'my-file')
  assert.strictEqual(received.options.temperature, 0)
  assert.strictEqual(received.options.seed, 42)
  assert.strictEqual(received.system, 'system rules')
  assert.strictEqual(requestPath, '/api/generate')
  assert.ok(Number(requestHeaders['content-length']) < 1024 * 1024)
  server.close()
})

test('getModelResponse: openai/lm-studio path parses choices', async () => {
  const { server, baseURL } = await startServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: 'lm-name' } }] }))
  })
  const result = await getModelResponse({ provider: 'lm-studio', model: 'm', prompt: 'p', baseURL })
  assert.strictEqual(result, 'lm-name')
  server.close()
})

test('getModelResponse: retries transient 500s then succeeds', async () => {
  let hits = 0
  const { server, baseURL } = await startServer((req, res) => {
    hits++
    if (hits < 3) {
      res.statusCode = 500
      res.end('server error')
      return
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ response: 'after-retry' }))
  })
  const result = await getModelResponse({ provider: 'ollama', model: 'm', prompt: 'p', baseURL })
  assert.strictEqual(result, 'after-retry')
  assert.strictEqual(hits, 3)
  server.close()
})

test('getModelResponse: openai image payload declares the MIME type of each file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmr-'))
  const png = path.join(dir, 'photo.PNG')
  const jpg = path.join(dir, 'frame_001.jpg')
  const tif = path.join(dir, 'scan.tiff')
  fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff]))
  fs.writeFileSync(tif, Buffer.from([0x49, 0x49, 0x2a, 0x00]))

  let received
  const { server, baseURL } = await startServer((req, res) => {
    let body = ''
    req.on('data', c => { body += c })
    req.on('end', () => {
      received = JSON.parse(body)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }))
    })
  })
  await getModelResponse({
    provider: 'openai',
    model: 'm',
    prompt: 'p',
    systemPrompt: 'system rules',
    baseURL,
    images: [png, jpg, tif]
  })
  assert.strictEqual(received.messages[0].role, 'system')
  const urls = received.messages[1].content
    .filter(part => part.type === 'image_url')
    .map(part => part.image_url.url)
  assert.match(urls[0], /^data:image\/png;base64,/)
  assert.match(urls[1], /^data:image\/jpeg;base64,/)
  assert.match(urls[2], /^data:image\/tiff;base64,/)
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('getModelResponse: throws for unsupported provider', async () => {
  await assert.rejects(
    () => getModelResponse({ provider: 'nope', model: 'm', prompt: 'p', baseURL: 'http://127.0.0.1:1' }),
    /No supported provider/
  )
})
