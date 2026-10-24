const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

// Stub child_process.execFile before requiring extractFrames so we don't need
// a real ffmpeg/ffprobe. The stub reports a fixed duration and writes fake
// frame files into the output directory.
const cpPath = require.resolve('child_process')
const realCp = require('child_process')
let framesToWrite = 3
let probeDuration = '12.0\n'
let ffmpegCalls = []
require.cache[cpPath] = {
  id: cpPath,
  filename: cpPath,
  loaded: true,
  exports: {
    ...realCp,
    execFile: (cmd, args, cb) => {
      if (cmd === 'ffprobe') {
        cb(null, probeDuration, '')
        return
      }
      ffmpegCalls.push(args)
      const outArg = args.find(a => /frame_\d+\.jpg$/.test(a))
      if (ffmpegCalls.length <= framesToWrite) fs.writeFileSync(outArg, 'jpeg')
      cb(null, '', '')
    }
  }
}

const extractFrames = require('../src/extractFrames')

test('extractFrames: returns images actually present on disk', async () => {
  framesToWrite = 3
  ffmpegCalls = []
  const outDir = path.join(os.tmpdir(), `frames-${Date.now()}`)
  const { images, videoPrompt } = await extractFrames({
    frames: 5,
    inputFile: '/fake/video.mp4',
    framesOutputDir: outDir
  })
  assert.strictEqual(images.length, 3)
  assert.match(videoPrompt, /3 frames/)
  assert.match(videoPrompt, /12.0-second/)
  assert.match(videoPrompt, /0.0s, 3.0s, 6.0s/)
  assert.strictEqual(ffmpegCalls.length, 5)
  fs.rmSync(outDir, { recursive: true, force: true })
})

test('extractFrames: reflects actual frame count when ffmpeg makes fewer', async () => {
  framesToWrite = 2 // ffmpeg produced fewer than requested
  ffmpegCalls = []
  const outDir = path.join(os.tmpdir(), `frames2-${Date.now()}`)
  const { images, videoPrompt } = await extractFrames({
    frames: 5,
    inputFile: '/fake/video.mp4',
    framesOutputDir: outDir
  })
  assert.strictEqual(images.length, 2)
  assert.match(videoPrompt, /2 frames/)
  fs.rmSync(outDir, { recursive: true, force: true })
})

test('extractFrames: throws when no frames were produced', async () => {
  framesToWrite = 0
  ffmpegCalls = []
  const outDir = path.join(os.tmpdir(), `frames3-${Date.now()}`)
  await assert.rejects(
    () => extractFrames({ frames: 3, inputFile: '/fake/video.mp4', framesOutputDir: outDir }),
    /No frames were extracted/
  )
  fs.rmSync(outDir, { recursive: true, force: true })
})

test('extractFrames: throws on invalid/zero video duration', async () => {
  probeDuration = '0\n'
  framesToWrite = 3
  const outDir = path.join(os.tmpdir(), `frames4-${Date.now()}`)
  await assert.rejects(
    () => extractFrames({ frames: 3, inputFile: '/fake/video.mp4', framesOutputDir: outDir }),
    /valid video duration/
  )
  probeDuration = '12.0\n'
  fs.rmSync(outDir, { recursive: true, force: true })
})

test('extractFrames: samples one frame from the middle of a short video', () => {
  assert.deepStrictEqual(
    extractFrames.sampleTimestamps({ duration: 0.5, frames: 3 }),
    [0.25]
  )
  assert.deepStrictEqual(
    extractFrames.sampleTimestamps({ duration: 5, frames: undefined }),
    [0, 2.475, 4.95]
  )
})

test('extractFrames cleanup: restore child_process', () => {
  delete require.cache[cpPath]
  assert.ok(true)
})
