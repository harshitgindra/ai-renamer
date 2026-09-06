const fs = require('fs')
const axios = require('axios')

const REQUEST_TIMEOUT = 120000 // 2 minutes
const MAX_RETRIES = 3

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

// Retry transient network/5xx errors with exponential backoff. Client errors
// (4xx) and other non-transient failures are thrown immediately.
const requestWithRetry = async (config) => {
  let lastErr
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await axios({ timeout: REQUEST_TIMEOUT, ...config })
    } catch (err) {
      lastErr = err
      const status = err?.response?.status
      const isClientError = status >= 400 && status < 500
      if (isClientError || attempt === MAX_RETRIES) break
      await sleep(2 ** attempt * 500)
    }
  }
  throw lastErr
}

const ollamaApis = async ({ model, prompt, images, baseURL }) => {
  try {
    const url = `${baseURL}/api/generate`

    const data = {
      model,
      prompt,
      stream: false,
      // deterministic output so the same content yields the same filename
      options: {
        temperature: 0,
        seed: 42
      }
    }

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
      headers: { 'Content-Type': 'application/json' }
    })

    return apiResult.data.response
  } catch (err) {
    throw new Error(err?.response?.data?.error?.message || err?.response?.data?.error || err.message)
  }
}

const openaiApis = async ({ model, prompt, images, apiKey, baseURL }) => {
  try {
    const url = `${baseURL}/v1/chat/completions`

    const data = {
      model,
      stream: false,
      // deterministic output so the same content yields the same filename
      temperature: 0,
      seed: 42
    }

    const messages = [{
      role: 'user',
      content: [
        { type: 'text', text: prompt }
      ]
    }]

    if (images && images.length > 0) {
      for (const imagePath of images) {
        const imageData = await fs.promises.readFile(imagePath)
        messages[0].content.push({
          type: 'image_url',
          image_url: { url: `data:image/jpeg;base64,${imageData.toString('base64')}` }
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
      }
    })

    return apiResult.data.choices[0].message.content
  } catch (err) {
    throw new Error(err?.response?.data?.error?.message || err?.response?.data?.error || err.message)
  }
}

module.exports = async options => {
  try {
    const { provider } = options

    if (provider === 'ollama') {
      return ollamaApis(options)
    } else if (provider === 'openai' || provider === 'lm-studio') {
      return openaiApis(options)
    } else {
      throw new Error('🔴 No supported provider found')
    }
  } catch (err) {
    throw new Error(err.message)
  }
}
