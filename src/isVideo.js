const { loadFileTypesConfig, normalize } = require('./fileTypesConfig')

// Routing to the frame-extraction pipeline follows the process.videos group
// in file-types.config.json, so adding a video extension there is enough.
module.exports = ({ ext }) => {
  const n = normalize(ext)
  if (!n) return false
  return loadFileTypesConfig().videoExts.has(n)
}
