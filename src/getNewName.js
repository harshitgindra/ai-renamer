const changeCase = require('./changeCase')
const logger = require('./logger')
const getModelResponse = require('./getModelResponse')

module.exports = async options => {
  const { _case, chars, content, language, videoPrompt, customPrompt, relativeFilePath } = options

  try {
    const promptLines = [
      'Generate filename:',
      '',
      `Use ${_case}`,
      `Max ${chars} characters`,
      `${language} only`,
      'No file extension',
      'No special chars',
      'Only key elements',
      'One word if possible',
      'Noun-verb format',
      '',
      'Respond ONLY with filename.'
    ]

    if (videoPrompt) {
      promptLines.unshift(videoPrompt, '')
    }

    if (content) {
      promptLines.push('', 'Content:', content)
    }

    if (customPrompt) {
      promptLines.push('', 'Custom instructions:', customPrompt)
    }

    const prompt = promptLines.join('\n')

    const modelResult = await getModelResponse({ ...options, prompt })

    if (!modelResult || typeof modelResult !== 'string') {
      throw new Error('Empty model response')
    }

    // The model should reply with just the filename, but may add a preamble
    // like "Sure, here is the filename:". Models put the answer last, so take
    // the LAST non-empty line and read from the START (not the tail).
    const lines = modelResult
      .trim()
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 0)
    const lastLine = lines.length > 0 ? lines[lines.length - 1] : ''

    const text = lastLine.slice(0, chars + 10)
    const filename = await changeCase({ text, _case })

    if (!filename || filename.trim() === '') {
      throw new Error('Generated filename is empty')
    }

    return filename
  } catch (err) {
    logger.error(`Model error: ${err.message} (${relativeFilePath})`)
    return null
  }
}
