const os = require('os')
const path = require('path')
const fs = require('fs').promises

const crypto = require('crypto')

const DEFAULT_MANIFEST = path.join(os.homedir(), '.ai-renamer-manifest.json')
const SAVE_BATCH_SIZE = 25
const NAMING_PIPELINE_VERSION = 2

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

const HOSTNAME = os.hostname()

// A crashed run leaves its lock file behind. We steal a lock only when we can
// prove its holder is gone: same host + a PID that no longer exists. When we
// cannot prove liveness (the lock was created on a different host, so its PID
// is meaningless here), we fall back to a generous age bound so a dead
// cross-host run can't wedge the manifest forever, but a live local holder is
// never stolen from mid-write.
const STALE_FALLBACK_MS = 5 * 60 * 1000 // 5 min: only for unprovable (cross-host) holders

const holderIsAlive = (info) => {
  // Different host: we can't inspect its process table, so treat as alive
  // until the age fallback decides otherwise.
  if (!info || info.host !== HOSTNAME || typeof info.pid !== 'number') return true
  if (info.pid === process.pid) return true
  try {
    // Signal 0 performs existence/permission checks without sending a signal.
    process.kill(info.pid, 0)
    return true
  } catch (err) {
    // ESRCH = no such process (dead). EPERM = alive but not ours to signal.
    return err.code !== 'ESRCH'
  }
}

const readLockInfo = async (lockPath) => {
  try {
    const raw = await fs.readFile(lockPath, 'utf8')
    return JSON.parse(raw)
  } catch (err) {
    return null
  }
}

// Acquire a cross-process lock by exclusively creating a .lock file whose
// contents identify the holder (pid + host + creation time). Retries with
// exponential backoff, and steals a lock only when its holder is provably
// dead (see holderIsAlive) or, for an unprovable cross-host holder, older than
// STALE_FALLBACK_MS. Returns a token the caller passes to releaseLock so a
// lock we no longer own (because it was stolen) is never deleted.
const acquireLock = async (lockPath, options = {}) => {
  const {
    maxAttempts = 30,
    maxBackoffMs = 1000,
    staleFallbackMs = STALE_FALLBACK_MS
  } = options
  const token = JSON.stringify({ pid: process.pid, host: HOSTNAME, createdAt: Date.now() })
  // Exponential backoff capped at maxBackoffMs per wait; the default ~30
  // attempts gives a total budget on the order of 25-30s under contention
  // instead of a hard 5s.
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const handle = await fs.open(lockPath, 'wx')
      await handle.writeFile(token)
      await handle.close()
      return token
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      const info = await readLockInfo(lockPath)
      let stealable = false
      if (!holderIsAlive(info)) {
        stealable = true // same host, dead PID
      } else if (info && info.host !== HOSTNAME && typeof info.createdAt === 'number') {
        stealable = Date.now() - info.createdAt > staleFallbackMs
      } else if (!info) {
        // Unparseable/empty lock from an older version or a partial write:
        // fall back to mtime age so it can't wedge forever.
        try {
          const stat = await fs.stat(lockPath)
          stealable = Date.now() - stat.mtimeMs > staleFallbackMs
        } catch (statErr) {
          // lock vanished; retry immediately
          continue
        }
      }
      if (stealable) {
        await fs.rm(lockPath, { force: true }).catch(() => {})
        continue
      }
      await sleep(Math.min(maxBackoffMs, 50 * 2 ** Math.min(attempt, 5)))
    }
  }
  return null
}

// Release a lock only if we still own it: a lock that was stolen from us (our
// token no longer matches what's on disk) belongs to another writer now, so
// deleting it would hand a third writer a false acquire.
const releaseLock = async (lockPath, token) => {
  try {
    const raw = await fs.readFile(lockPath, 'utf8')
    if (token && raw !== token) return // not ours anymore
  } catch (err) {
    return // already gone
  }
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
    textModel: settings.textModel || '',
    visionModel: settings.visionModel || '',
    provider: settings.provider || '',
    _case: settings._case || '',
    chars: settings.chars || 0,
    frames: settings.frames || 0,
    language: settings.language || '',
    customPrompt: settings.customPrompt || '',
    pipelineVersion: settings.pipelineVersion || NAMING_PIPELINE_VERSION
  }))
  .digest('hex')

const createManifest = async ({ manifestFile, settings, lockOptions } = {}) => {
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
    const token = await acquireLock(lockPath, lockOptions).catch(() => null)
    if (!token) throw new Error(`Could not acquire manifest lock: ${lockPath}`)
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
      await releaseLock(lockPath, token)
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

module.exports = {
  createManifest,
  DEFAULT_MANIFEST,
  settingsFingerprint,
  SAVE_BATCH_SIZE,
  NAMING_PIPELINE_VERSION,
  acquireLock,
  releaseLock
}
