const fs = require('fs')
const crypto = require('crypto')

// Compute a stable SHA-256 of the file's raw bytes. Because it hashes content
// (not the path), a file keeps the same hash after being renamed, which makes
// re-runs idempotent.
module.exports = ({ filePath }) => {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('error', reject)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}
