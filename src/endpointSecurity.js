const net = require('net')

const validateBaseUrl = (value, { provider } = {}) => {
  let parsed
  try {
    parsed = new URL(value)
  } catch (err) {
    throw new Error('Model base URL must be a valid absolute URL')
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Model base URL must use HTTP or HTTPS')
  if (parsed.username || parsed.password) throw new Error('Do not embed credentials in the model base URL')
  if (parsed.search || parsed.hash) throw new Error('Model base URL must not contain a query string or fragment')
  if (provider === 'openai' && parsed.protocol !== 'https:') throw new Error('OpenAI endpoints must use HTTPS')
  return parsed.toString().replace(/\/$/, '')
}

const isPrivateIPv4 = (address) => {
  if (!net.isIPv4(address)) return false
  const octets = address.split('.').map(Number)
  return octets[0] === 10 || octets[0] === 127 || octets[0] === 0 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168) ||
    (octets[0] === 169 && octets[1] === 254) ||
    (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127)
}

const isLoopbackHost = (host) => {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, '')
  return normalized === 'localhost' || normalized.endsWith('.localhost') ||
    normalized === '::1' || (normalized.startsWith('::ffff:') && isPrivateIPv4(normalized.slice(7))) ||
    (net.isIPv4(normalized) && normalized.split('.')[0] === '127')
}

// Classify a host as private/loopback by inspecting the hostname STRING only.
// This is a best-effort egress hint for the "data may leave this device"
// warning, NOT an SSRF control: it does not resolve DNS, so a public name that
// resolves to a private/loopback address (DNS rebinding) is classified as
// non-private here. Do not rely on it to block requests to internal targets.
const isPrivateHost = (host) => {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, '')
  return isLoopbackHost(normalized) || isPrivateIPv4(normalized) ||
    /^f[cd][0-9a-f]{2}:/i.test(normalized) || /^fe[89ab][0-9a-f]:/i.test(normalized)
}

const isNonLocalUrl = (value) => !isPrivateHost(new URL(value).hostname)

module.exports = { validateBaseUrl, isLoopbackHost, isPrivateHost, isNonLocalUrl }
