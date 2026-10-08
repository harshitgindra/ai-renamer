const path = require('path')
const fs = require('fs').promises

const { validateBaseName } = require('./filename')
const logger = require('./logger')

const MAX_COLLISION_ATTEMPTS = 10000
const samePath = (left, right) => path.resolve(left) === path.resolve(right)

const isSameFile = async (left, right) => {
  try {
    const [leftStat, rightStat] = await Promise.all([fs.stat(left), fs.stat(right)])
    return leftStat.dev === rightStat.dev && leftStat.ino === rightStat.ino
  } catch (err) {
    if (['ENOENT', 'ENOTDIR'].includes(err.code)) return false
    throw err
  }
}

const candidateName = (baseName, ext, counter) => `${baseName}${counter ? counter : ''}${ext}`

const chooseTargetName = async ({ ext, newName, filePath }) => {
  const dir = path.dirname(filePath)
  const currentName = path.basename(filePath)
  const baseName = validateBaseName(newName, {
    maxChars: 255,
    maxBytes: Math.max(1, 255 - Buffer.byteLength(ext, 'utf8'))
  })

  if (samePath(currentName, baseName + ext) || await isSameFile(filePath, path.join(dir, baseName + ext))) return currentName

  for (let counter = 0; counter < MAX_COLLISION_ATTEMPTS; counter++) {
    const candidate = candidateName(baseName, ext, counter)
    const target = path.join(dir, candidate)
    if (samePath(target, filePath) || await isSameFile(filePath, target)) return currentName
    try {
      await fs.lstat(target)
    } catch (err) {
      if (err.code === 'ENOENT') return candidate
      throw err
    }
  }
  throw new Error(`Could not find an available filename after ${MAX_COLLISION_ATTEMPTS} attempts`)
}

const renameNoClobber = async ({ source, destination, candidate }) => {
  try {
    await fs.link(source, destination)
  } catch (err) {
    if (err.code === 'EEXIST') return null
    if (['EPERM', 'EXDEV', 'ENOTSUP', 'EOPNOTSUPP'].includes(err.code)) {
      throw new Error(`Filesystem does not support safe no-clobber rename for ${source}; refusing a potentially overwriting fallback (${err.code})`)
    }
    throw err
  }

  try {
    await fs.unlink(source)
  } catch (err) {
    const partial = new Error(`Created ${destination} but could not remove original ${source}: ${err.message}`)
    partial.code = 'ERR_PARTIAL_RENAME'
    partial.destination = destination
    partial.candidate = candidate
    throw partial
  }
  return candidate
}

const renameFile = async ({ ext, newName, filePath }) => {
  const dir = path.dirname(filePath)
  const currentName = path.basename(filePath)
  const baseName = validateBaseName(newName, {
    maxChars: 255,
    maxBytes: Math.max(1, 255 - Buffer.byteLength(ext, 'utf8'))
  })

  if (samePath(currentName, baseName + ext) || await isSameFile(filePath, path.join(dir, baseName + ext))) return currentName

  for (let counter = 0; counter < MAX_COLLISION_ATTEMPTS; counter++) {
    const candidate = candidateName(baseName, ext, counter)
    const destination = path.join(dir, candidate)
    if (samePath(destination, filePath) || await isSameFile(filePath, destination)) return currentName
    try {
      const result = await renameNoClobber({ source: filePath, destination, candidate })
      if (result) return result
    } catch (err) {
      if (err.code === 'EEXIST') continue
      throw err
    }
  }
  throw new Error(`Could not find an available filename after ${MAX_COLLISION_ATTEMPTS} attempts`)
}

module.exports = async ({ ext, newName, filePath }) => {
  try {
    return await renameFile({ ext, newName, filePath })
  } catch (err) {
    logger.error(err.message)
    return null
  }
}

module.exports.chooseTargetName = chooseTargetName
module.exports.renameFile = renameFile
module.exports.MAX_COLLISION_ATTEMPTS = MAX_COLLISION_ATTEMPTS
