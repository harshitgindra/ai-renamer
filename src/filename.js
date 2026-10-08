const path = require('path')
const changeCase = require('./changeCase')

const CONTROL_OR_INVALID = /[\x00-\x1f\x7f/\\<>:"|?*]/g
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

const sanitizeFilenamePart = (value) => String(value)
  .normalize('NFKC')
  .replace(CONTROL_OR_INVALID, ' ')
  .replace(/[. ]+$/g, '')
  .replace(/^\.+/g, '')
  .replace(/\s+/g, ' ')
  .trim()

const validateBaseName = (value, { maxChars = 20 } = {}) => {
  if (typeof value !== 'string') throw new TypeError('Generated filename must be text')
  const cleaned = sanitizeFilenamePart(value)
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Generated filename is empty or unsafe')
  }

  const bounded = Array.from(cleaned).slice(0, maxChars).join('').replace(/[. ]+$/g, '')
  if (!bounded) throw new Error('Generated filename is empty after applying the character limit')

  const safe = WINDOWS_RESERVED.test(bounded) ? `${bounded}_file` : bounded
  if (path.basename(safe) !== safe || safe === '.' || safe === '..') {
    throw new Error('Generated filename must be a single path component')
  }
  return safe
}

const generateSafeFilename = async ({ text, _case, chars }) => {
  const maxChars = Math.max(1, Math.min(255, Number(chars) || 20))
  const converted = await changeCase({ text: sanitizeFilenamePart(text), _case })
  return validateBaseName(converted, { maxChars })
}

module.exports = { sanitizeFilenamePart, validateBaseName, generateSafeFilename }
