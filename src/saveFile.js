const path = require('path')
const fs = require('fs').promises

const logger = require('./logger')

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

const sanitizeName = (name) => {
  let safe = name
  if (WINDOWS_RESERVED.test(safe)) {
    safe = `${safe}_file`
  }
  return safe
}

module.exports = async ({ ext, newName, filePath }) => {
  try {
    const dir = path.dirname(filePath)
    const currentName = path.basename(filePath)
    const baseName = sanitizeName(newName)

    // Already named correctly (e.g. an idempotent re-run) -> nothing to do.
    if (currentName === baseName + ext) {
      return currentName
    }

    let counter = 0
    while (true) {
      const candidate = counter === 0 ? `${baseName}${ext}` : `${baseName}${counter}${ext}`
      const newPath = path.join(dir, candidate)

      // Renaming onto itself is not a collision.
      if (path.resolve(newPath) === path.resolve(filePath)) {
        return currentName
      }

      try {
        // Atomic-ish: only link if the target does not already exist, which
        // avoids the check-then-rename (TOCTOU) race.
        await fs.link(filePath, newPath)
        await fs.unlink(filePath)
        return candidate
      } catch (err) {
        if (err.code === 'EEXIST') {
          counter++
          continue
        }
        // Some filesystems don't support hardlinks (EPERM/EXDEV) -> fall back
        // to a plain rename after an existence check.
        if (err.code === 'EPERM' || err.code === 'EXDEV' || err.code === 'ENOTSUP') {
          try {
            await fs.access(newPath)
            counter++
            continue
          } catch (accessErr) {
            await fs.rename(filePath, newPath)
            return candidate
          }
        }
        throw err
      }
    }
  } catch (err) {
    logger.error(err.message)
    return null
  }
}
