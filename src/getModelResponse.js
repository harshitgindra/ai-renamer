const fs = require('fs')
const path = require('path')
const axios = require('axios')

const REQUEST_TIMEOUT = 120000 // Keep local model cold-start allowance.
const MAX_RETRIES = 3
const MAX_RESPONSE_BYTES = 1024 * 1024
const MAX_REQUEST_BYTES = 20 * 1024 * 1024

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

// MIME types for the image formats accepted by file-types.config.json plus
// the .jpg frames ffmpeg extracts from videos. Endpoints can reject payloads
// whose data: URL declares the wrong type, so derive it from the extension.
const IMAGE_MIME_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff'
}

const imageMimeType = (imagePath) =>
  IMAGE_MIME_TYPES[path.extname(imagePath).toLowerCase()] || 'image/jpeg'

const requestWithRetry = async (config) => {
  let lastErr
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await axios({
        timeout: REQUEST_TIMEOUT,
        maxContentLength: MAX_RESPONSE_BYTES,
        maxBodyLength: config.maxBodyLength || MAX_REQUEST_BYTES,
        ...config
      })
    } catch (err) {
      lastErr = err
      const status = err?.response?.status
      const isTransient = !status || status === 408 || status === 429 || status >= 500
      if (!isTransient || config.signal?.aborted || attempt === MAX_RETRIES) break
      await sleep(2 ** attempt * 500)
    }
  }
  throw lastErr
}

const ollamaApis = async ({ model, prompt, systemPrompt, images, baseURL, signal }) => {
  try {
    const url = `${baseURL}/api/generate`
    const data = {
      model,
      prompt,
      stream: false,
      options: { temperature: 0, seed: 42 }
    }
    if (systemPrompt) data.system = systemPrompt

    if (images && images.length > 0) {
      data.images = await Promise.all(images.map(async imagePath => {
        const imageData = await fs.promises.readFile(imagePath)
        return imageData.toString('base64')
      }))
    }

    const apiResult = await requestWithRetry({
      url,
      data,
      method: 'post',
      headers: { 'Content-Type': 'application/json' },
      maxBodyLength: MAX_REQUEST_BYTES,
      signal
    })
    return apiResult.data.response
  } catch (err) {
    throw new Error(err?.response?.data?.error?.message || err?.response?.data?.error || err.message)
  }
}

const openaiApis = async ({ model, prompt, systemPrompt, images, apiKey, baseURL, signal }) => {
  try {
    const url = `${baseURL}/v1/chat/completions`
    const data = {
      model,
      stream: false,
      temperature: 0,
      seed: 42
    }
    const messages = []
    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt })
    }
    const userMessage = {
      role: 'user',
      content: [{ type: 'text', text: prompt }]
    }
    messages.push(userMessage)

    if (images && images.length > 0) {
      for (const imagePath of images) {
        const imageData = await fs.promises.readFile(imagePath)
        userMessage.content.push({
          type: 'image_url',
          image_url: { url: `data:${imageMimeType(imagePath)};base64,${imageData.toString('base64')}` }
        })
      }
    }

    data.messages = messages
    const apiResult = await requestWithRetry({
      url,
      data,
      method: 'post',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey && { Authorization: `Bearer ${apiKey}` })
      },
      maxBodyLength: MAX_REQUEST_BYTES,
      signal
    })
    return apiResult.data.choices[0].message.content
  } catch (err) {
    throw new Error(err?.response?.data?.error?.message || err?.response?.data?.error || err.message)
  }
}

module.exports = async options => {
  const { provider } = options
  if (provider === 'ollama') return ollamaApis(options)
  if (provider === 'openai' || provider === 'lm-studio') return openaiApis(options)
  throw new Error('No supported provider found')
}
