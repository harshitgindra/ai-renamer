const os = require('os')
const path = require('path')
const fs = require('fs').promises

const logger = require('./logger')

const DEFAULT_MANIFEST = path.join(os.homedir(), '.ai-renamer-manifest.json')

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

// Acquire a simple cross-process lock by exclusively creating a .lock file.
// Retries briefly, and steals stale locks (older than 30s) so a crashed run
// can't block future runs forever.
const acquireLock = async (lockPath) => {
  const STALE_MS = 30000
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const handle = await fs.open(lockPath, 'wx')
      await handle.close()
      return true
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      try {
        const stat = await fs.stat(lockPath)
        if (Date.now() - stat.mtimeMs > STALE_MS) {
          await fs.rm(lockPath, { force: true })
          continue
        }
      } catch (statErr) {
        // lock disappeared; retry immediately
      }
      await sleep(100)
    }
  }
  return false
}

const releaseLock = async (lockPath) => {
  await fs.rm(lockPath, { force: true }).catch(() => {})
}

// The manifest maps a content hash -> details of the rename we already did.
// Keying by content hash (not path) means a renamed file is still recognised
// on the next run, so we never re-process (and re-mangle) it.
const createManifest = async ({ manifestFile } = {}) => {
  const filePath = manifestFile ? path.resolve(manifestFile) : DEFAULT_MANIFEST
  const lockPath = `${filePath}.lock`

  let data = { version: 1, entries: {} }
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && parsed.entries) {
      data = parsed
    }
  } catch (err) {
    // no manifest yet (first run) or unreadable -> start fresh
  }

  return {
    filePath,
    has: (hash) => Boolean(data.entries[hash]),
    get: (hash) => data.entries[hash],
    add: ({ hash, newName, originalName }) => {
      data.entries[hash] = {
        newName,
        originalName,
        processedAt: new Date().toISOString()
      }
    },
    save: async () => {
      const locked = await acquireLock(lockPath).catch(() => false)
      try {
        // Merge with any entries other processes wrote while we were running,
        // so concurrent runs don't clobber each other's data.
        try {
          const raw = await fs.readFile(filePath, 'utf8')
          const onDisk = JSON.parse(raw)
          if (onDisk && onDisk.entries) {
            data.entries = { ...onDisk.entries, ...data.entries }
          }
        } catch (err) {
          // nothing on disk yet
        }

        // Atomic write: write to a temp file then rename into place.
        const tmpPath = `${filePath}.${process.pid}.tmp`
        await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), { mode: 0o600 })
        await fs.rename(tmpPath, filePath)
      } catch (err) {
        logger.warn(`Could not write manifest (${err.message})`)
      } finally {
        if (locked) await releaseLock(lockPath)
      }
    }
  }
}

module.exports = { createManifest, DEFAULT_MANIFEST }
