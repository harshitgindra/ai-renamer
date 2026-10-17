const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

// Stub the network layer so no real model server is needed.
const gmrPath = require.resolve('../src/getModelResponse')
require.cache[gmrPath] = {
  id: gmrPath,
  filename: gmrPath,
  loaded: true,
  exports: async () => 'renamed file'
}

// Stub ffmpeg/ffprobe so video frame extraction works without ffmpeg.
const cpPath = require.resolve('child_process')
const realCp = require('child_process')
require.cache[cpPath] = {
  id: cpPath,
  filename: cpPath,
  loaded: true,
  exports: {
    ...realCp,
    execFile: (cmd, args, cb) => {
      if (cmd === 'ffprobe') { cb(null, '9.0\n', ''); return }
      const outArg = args.find(a => a.includes('frame_%03d.jpg'))
      const dir = path.dirname(outArg)
      for (let i = 1; i <= 3; i++) {
        fs.writeFileSync(path.join(dir, `frame_${String(i).padStart(3, '0')}.jpg`), 'jpeg')
      }
      cb(null, '', '')
    }
  }
}

const logger = require('../src/logger')
const processFile = require('../src/processFile')
const { collectFiles } = require('../src/processDirectory')
const { createManifest } = require('../src/manifest')

const setup = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'integ-'))
  return root
}

const baseOptions = (inputPath, extra = {}) => ({
  model: 'm',
  _case: 'kebabCase',
  chars: 20,
  frames: 3,
  provider: 'ollama',
  baseURL: 'http://127.0.0.1:1',
  language: 'English',
  inputPath,
  includeSubdirectories: false,
  ...extra
})

test('processFile: skips a file whose extension is not in the allow-list (.txt)', async () => {
  logger.reset()
  const root = setup()
  const file = path.join(root, 'doc.txt')
  fs.writeFileSync(file, 'quarterly numbers')
  const manifest = await createManifest({ manifestFile: path.join(root, 'm.json') })
  await processFile({ ...baseOptions(root, { manifest }), filePath: file })
  assert.strictEqual(logger.stats.skipped, 1)
  assert.strictEqual(logger.stats.renamed, 0)
  assert.ok(fs.existsSync(file))
  fs.rmSync(root, { recursive: true, force: true })
})

test('processFile: skips unsupported extension', async () => {
  logger.reset()
  const root = setup()
  const file = path.join(root, 'code.js')
  fs.writeFileSync(file, 'console.log(1)')
  await processFile({ ...baseOptions(root), filePath: file })
  assert.strictEqual(logger.stats.skipped, 1)
  assert.strictEqual(logger.stats.renamed, 0)
  fs.rmSync(root, { recursive: true, force: true })
})

test('processFile: unreadable content counts as unsupported, not an error', async () => {
  logger.reset()
  const root = setup()
  // Allow-listed by extension (.pdf) but not actually parseable -> extraction
  // throws. This must land in "unsupported", leaving errors at 0 and the
  // original file untouched.
  const file = path.join(root, 'broken.pdf')
  fs.writeFileSync(file, Buffer.from('%PDF-1.4 not a real pdf \x00 garbage'))
  await processFile({ ...baseOptions(root), filePath: file })
  assert.strictEqual(logger.stats.unsupported, 1)
  assert.strictEqual(logger.stats.errors, 0)
  assert.strictEqual(logger.stats.renamed, 0)
  assert.ok(fs.existsSync(file), 'unreadable file should be left in place')
  fs.rmSync(root, { recursive: true, force: true })
})

test('processFile: dry-run does not rename', async () => {
  logger.reset()
  const root = setup()
  const file = path.join(root, 'a.png')
  fs.writeFileSync(file, 'fakeimage')
  await processFile({ ...baseOptions(root, { dryRun: true }), filePath: file })
  assert.ok(fs.existsSync(file), 'original file should still exist in dry-run')
  assert.strictEqual(logger.stats.wouldRename, 1) // logged as would-rename, not renamed
  assert.strictEqual(logger.stats.renamed, 0)
  fs.rmSync(root, { recursive: true, force: true })
})

test('processFile: renames an image and is idempotent on re-run', async () => {
  logger.reset()
  const root = setup()
  const file = path.join(root, 'photo.png')
  fs.writeFileSync(file, 'fakeimage-bytes')
  const manifest = await createManifest({ manifestFile: path.join(root, 'm.json') })

  await processFile({ ...baseOptions(root, { manifest }), filePath: file })
  assert.strictEqual(logger.stats.renamed, 1)
  const renamed = fs.readdirSync(root).find(f => f.endsWith('.png'))
  assert.strictEqual(renamed, 'renamed-file.png')

  // Second run over the renamed file -> skipped by manifest
  logger.reset()
  await processFile({ ...baseOptions(root, { manifest }), filePath: path.join(root, renamed) })
  assert.strictEqual(logger.stats.renamed, 0)
  assert.ok(logger.stats.skipped >= 1)
  fs.rmSync(root, { recursive: true, force: true })
})

test('collectFiles: skips symlinks', async () => {
  logger.reset()
  const root = setup()
  const real = path.join(root, 'real.png')
  fs.writeFileSync(real, 'img')
  const link = path.join(root, 'link.png')
  try {
    fs.symlinkSync(real, link)
  } catch (err) {
    // symlink may fail on some CI; skip assertion in that case
    fs.rmSync(root, { recursive: true, force: true })
    return
  }
  const files = await collectFiles({ options: baseOptions(root), inputPath: root })
  const names = files.map(f => path.basename(f))
  assert.deepStrictEqual(names, ['real.png'], 'symlink should not be collected')
  assert.ok(logger.stats.skipped >= 1)
  fs.rmSync(root, { recursive: true, force: true })
})

test('processFile: processes a video and cleans up temp frames', async () => {
  logger.reset()
  const root = setup()
  const file = path.join(root, 'clip.mp4')
  fs.writeFileSync(file, 'fakevideobytes')
  const manifest = await createManifest({ manifestFile: path.join(root, 'm.json') })

  const tmpBefore = fs.readdirSync(path.join(os.tmpdir()))
    .filter(f => f === 'ai-renamer')

  await processFile({ ...baseOptions(root, { manifest }), filePath: file })
  assert.strictEqual(logger.stats.renamed, 1)
  const renamed = fs.readdirSync(root).find(f => f.endsWith('.mp4'))
  assert.strictEqual(renamed, 'renamed-file.mp4')

  // temp frames dir should be cleaned (no leftover uuid dirs beyond baseline)
  const aiTmp = path.join(os.tmpdir(), 'ai-renamer')
  if (fs.existsSync(aiTmp)) {
    const leftovers = fs.readdirSync(aiTmp)
    assert.strictEqual(leftovers.length, 0, `expected no leftover temp frames, found: ${leftovers}`)
  }
  assert.ok(Array.isArray(tmpBefore))
  fs.rmSync(root, { recursive: true, force: true })
})

test('processFile: skips hidden files (dotfiles)', async () => {
  logger.reset()
  const root = setup()
  const file = path.join(root, '.secret.png')
  fs.writeFileSync(file, 'img')
  await processFile({ ...baseOptions(root), filePath: file })
  assert.strictEqual(logger.stats.renamed, 0)
  assert.ok(logger.stats.skipped >= 1)
  assert.ok(fs.existsSync(file), 'hidden file should be left untouched')
  fs.rmSync(root, { recursive: true, force: true })
})

test('collectFiles: excludes hidden files and hidden subfolders', async () => {
  logger.reset()
  const root = setup()
  fs.writeFileSync(path.join(root, 'visible.png'), 'img')
  fs.writeFileSync(path.join(root, '.hidden.png'), 'img')
  fs.mkdirSync(path.join(root, '.git'))
  fs.writeFileSync(path.join(root, '.git', 'inside.png'), 'img')
  fs.mkdirSync(path.join(root, 'sub'))
  fs.writeFileSync(path.join(root, 'sub', 'deep.png'), 'img')

  const files = await collectFiles({
    options: baseOptions(root, { includeSubdirectories: true }),
    inputPath: root
  })
  const names = files.map(f => path.basename(f)).sort()
  assert.deepStrictEqual(names, ['deep.png', 'visible.png'])
  // hidden entries are not collected
  assert.ok(!names.includes('.hidden.png'))
  assert.ok(!names.includes('inside.png'))
  fs.rmSync(root, { recursive: true, force: true })
})

test('collectFiles: does not recurse when includeSubdirectories is false', async () => {
  const root = setup()
  fs.writeFileSync(path.join(root, 'top.png'), 'img')
  fs.mkdirSync(path.join(root, 'sub'))
  fs.writeFileSync(path.join(root, 'sub', 'deep.png'), 'img')

  const files = await collectFiles({
    options: baseOptions(root, { includeSubdirectories: false }),
    inputPath: root
  })
  assert.deepStrictEqual(files.map(f => path.basename(f)), ['top.png'])
  fs.rmSync(root, { recursive: true, force: true })
})

test('duplicate content in different folders: both renamed, name reused', async () => {
  logger.reset()
  const root = setup()
  fs.mkdirSync(path.join(root, 'A'))
  fs.mkdirSync(path.join(root, 'B'))
  const fileA = path.join(root, 'A', 'origA.png')
  const fileB = path.join(root, 'B', 'origB.png')
  // identical bytes -> identical hash
  fs.writeFileSync(fileA, 'identical-bytes')
  fs.writeFileSync(fileB, 'identical-bytes')

  const manifest = await createManifest({ manifestFile: path.join(root, 'm.json') })
  await processFile({ ...baseOptions(root, { manifest }), filePath: fileA })
  await processFile({ ...baseOptions(root, { manifest }), filePath: fileB })

  // both duplicates renamed to the same base name in their own folders
  assert.strictEqual(logger.stats.renamed, 2)
  assert.ok(fs.existsSync(path.join(root, 'A', 'renamed-file.png')))
  assert.ok(fs.existsSync(path.join(root, 'B', 'renamed-file.png')))
  fs.rmSync(root, { recursive: true, force: true })
})

test('idempotency: same file at same path is skipped on re-run', async () => {
  logger.reset()
  const root = setup()
  const file = path.join(root, 'photo.png')
  fs.writeFileSync(file, 'bytes-xyz')
  const manifest = await createManifest({ manifestFile: path.join(root, 'm.json') })

  await processFile({ ...baseOptions(root, { manifest }), filePath: file })
  const renamed = fs.readdirSync(root).find(f => f.endsWith('.png'))
  assert.strictEqual(renamed, 'renamed-file.png')

  // re-run over the renamed file -> skipped (same content, same path)
  logger.reset()
  await processFile({ ...baseOptions(root, { manifest }), filePath: path.join(root, renamed) })
  assert.strictEqual(logger.stats.renamed, 0)
  assert.ok(logger.stats.skipped >= 1)
  fs.rmSync(root, { recursive: true, force: true })
})

test('processFile: skips files ignored by name/pattern before extension check (readme.pdf)', async () => {
  logger.reset()
  const root = setup()
  // .pdf is processable, but "readme.*" is an ignore pattern -> must be skipped
  const file = path.join(root, 'readme.pdf')
  fs.writeFileSync(file, '%PDF-1.4 fake')
  await processFile({ ...baseOptions(root), filePath: file })
  assert.strictEqual(logger.stats.renamed, 0)
  assert.ok(logger.stats.skipped >= 1)
  assert.ok(fs.existsSync(file), 'ignored-by-name file should be untouched')
  fs.rmSync(root, { recursive: true, force: true })
})

test('processFile: skips empty (zero-byte) files', async () => {
  logger.reset()
  const root = setup()
  const file = path.join(root, 'empty.png')
  fs.writeFileSync(file, '')
  await processFile({ ...baseOptions(root), filePath: file })
  assert.strictEqual(logger.stats.renamed, 0)
  assert.ok(logger.stats.skipped >= 1)
  assert.ok(fs.existsSync(file), 'empty file should be untouched')
  fs.rmSync(root, { recursive: true, force: true })
})

test('cleanup module cache', () => {
  delete require.cache[gmrPath]
  delete require.cache[cpPath]
  assert.ok(true)
})
