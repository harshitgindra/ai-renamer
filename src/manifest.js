const os = require('os')
const path = require('path')
const fs = require('fs').promises

const crypto = require('crypto')

const DEFAULT_MANIFEST = path.join(os.homedir(), '.ai-renamer-manifest.json')
const SAVE_BATCH_SIZE = 25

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

// The manifest tracks which files have already been named so re-runs are
// idempotent. Entries are keyed by "<hash>:<absolutePath>" so the SAME file at
// the SAME path is skipped on re-run, while identical content at a DIFFERENT
// path is still processed (duplicates get renamed too). A secondary byHash
// index lets us reuse the already-derived name for duplicate content without
// calling the model again.
const entryKey = (hash, absPath) => `${hash}:${absPath}`

const settingsFingerprint = (settings = {}) => crypto.createHash('sha256')
  .update(JSON.stringify({
    model: settings.model || '',
    provider: settings.provider || '',
    _case: settings._case || '',
    chars: settings.chars || 0,
    language: settings.language || '',
    customPrompt: settings.customPrompt || '',
    version: 1
  }))
  .digest('hex')

const createManifest = async ({ manifestFile, settings } = {}) => {
  const filePath = manifestFile ? path.resolve(manifestFile) : DEFAULT_MANIFEST
  const lockPath = `${filePath}.lock`
  const fingerprint = settingsFingerprint(settings)

  let data = { version: 2, entries: {} }
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && parsed.entries) {
      data = parsed
    }
  } catch (err) {
    // no manifest yet (first run) or unreadable -> start fresh
  }

  // Build an in-memory hash -> newName index from existing entries so we can
  // reuse a name for duplicate content (works for both v1 and v2 entries).
  //
  // Only entries derived under the CURRENT naming settings are reusable:
  // a name produced with different case/chars/language/model settings would
  // silently resurrect stale naming rules. Legacy v1 entries (keyed by hash
  // alone, no fingerprint recorded) are still reused because their settings
  // identity is unknowable — same leniency hasPath applies to fingerprint-less
  // v2 entries.
  const byHash = {}
  for (const [key, entry] of Object.entries(data.entries)) {
    const hash = key.includes(':') ? key.slice(0, key.indexOf(':')) : key
    const reusable = entry && entry.newName &&
      (!entry.settingsFingerprint || entry.settingsFingerprint === fingerprint)
    if (reusable && byHash[hash] === undefined) {
      byHash[hash] = entry.newName
    }
  }

  // Rewriting the full manifest after every rename is O(n^2) I/O on large
  // runs, so adds are batched: saveIfDue() persists once SAVE_BATCH_SIZE
  // entries are pending and flush() persists any remainder at the end of the
  // run (and on SIGINT). save() always writes, batching aside.
  let pendingAdds = 0

  const save = async () => {
    const locked = await acquireLock(lockPath).catch(() => false)
    if (!locked) throw new Error(`Could not acquire manifest lock: ${lockPath}`)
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
      pendingAdds = 0
    } catch (err) {
      throw new Error(`Could not write manifest (${err.message})`)
    } finally {
      if (locked) await releaseLock(lockPath)
    }
  }

  return {
    filePath,
    // A specific file (hash at this exact path) has been processed before.
    // Falls back to a hash-only match for legacy v1 entries (which had no path)
    // so upgrading the tool doesn't force a full re-process of everything.
    hasPath: (hash, absPath) => {
      const entry = data.entries[entryKey(hash, absPath)]
      if (entry) return !entry.settingsFingerprint || entry.settingsFingerprint === fingerprint
      // Legacy hash-only records have no path or settings identity. Reuse their
      // name for duplicate content, but do not treat every matching path as processed.
      return false
    },
    // Any file with this content hash has been processed (returns its name).
    getByHash: (hash) => byHash[hash],
    add: ({ hash, absPath, newName, originalName }) => {
      data.entries[entryKey(hash, absPath)] = {
        newName,
        originalName,
        path: absPath,
        processedAt: new Date().toISOString(),
        settingsFingerprint: fingerprint
      }
      if (byHash[hash] === undefined) byHash[hash] = newName
      pendingAdds++
    },
    save,
    saveIfDue: async () => {
      if (pendingAdds >= SAVE_BATCH_SIZE) await save()
    },
    flush: async () => {
      if (pendingAdds > 0) await save()
    }
  }
}

module.exports = { createManifest, DEFAULT_MANIFEST, settingsFingerprint, SAVE_BATCH_SIZE }
