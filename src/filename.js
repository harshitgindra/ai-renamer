const path = require('path')
const changeCase = require('./changeCase')

// eslint-disable-next-line no-control-regex -- intentionally strips C0/DEL control chars
const CONTROL_OR_INVALID = /[\x00-\x1f\x7f/\\<>:"|?*]/g
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

const sanitizeFilenamePart = (value) => String(value)
  .normalize('NFKC')
  .replace(CONTROL_OR_INVALID, ' ')
  .replace(/[. ]+$/g, '')
  .replace(/^\.+/g, '')
  .replace(/\s+/g, ' ')
  .trim()

const truncateAtBoundary = (value, maxChars) => {
  const points = Array.from(value)
  if (points.length <= maxChars) return value

  const bounded = points.slice(0, maxChars).join('')
  const boundary = Math.max(
    bounded.lastIndexOf(' '),
    bounded.lastIndexOf('-'),
    bounded.lastIndexOf('_'),
    bounded.lastIndexOf('.')
  )
  if (boundary >= Math.floor(maxChars * 0.6)) {
    return bounded.slice(0, boundary)
  }
  return bounded
}

const validateBaseName = (value, { maxChars = 48, maxBytes = 255 } = {}) => {
  if (typeof value !== 'string') throw new TypeError('Generated filename must be text')
  const cleaned = sanitizeFilenamePart(value)
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Generated filename is empty or unsafe')
  }

  const bounded = truncateAtBoundary(cleaned, maxChars).replace(/[._ -]+$/g, '')
  if (!bounded) throw new Error('Generated filename is empty after applying the character limit')

  let safe = WINDOWS_RESERVED.test(bounded) ? `${bounded}_file` : bounded
  while (Buffer.byteLength(safe, 'utf8') > maxBytes) {
    const points = Array.from(safe)
    points.pop()
    safe = points.join('').replace(/[. ]+$/g, '')
    if (!safe) throw new Error('Generated filename exceeds the filesystem byte limit')
  }
  if (path.basename(safe) !== safe || safe === '.' || safe === '..') {
    throw new Error('Generated filename must be a single path component')
  }
  return safe
}

const generateSafeFilename = async ({ text, _case, chars }) => {
  const maxChars = Math.max(1, Math.min(255, Number(chars) || 48))
  const converted = await changeCase({ text: sanitizeFilenamePart(text), _case })
  return validateBaseName(converted, { maxChars })
}

module.exports = {
  sanitizeFilenamePart,
  truncateAtBoundary,
  validateBaseName,
  generateSafeFilename
}
