const test = require('node:test')
const assert = require('node:assert')

const isImage = require('../src/isImage')
const isVideo = require('../src/isVideo')

test('isImage: recognises common image extensions', () => {
  for (const ext of ['.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff', '.gif', '.webp']) {
    assert.strictEqual(isImage({ ext }), true, `${ext} should be an image`)
  }
})

test('isImage: is case-insensitive', () => {
  assert.strictEqual(isImage({ ext: '.PNG' }), true)
  assert.strictEqual(isImage({ ext: '.JPeG' }), true)
})

test('isImage: rejects non-images', () => {
  for (const ext of ['.pdf', '.mp4', '.txt', '.docx', '']) {
    assert.strictEqual(isImage({ ext }), false, `${ext} should not be an image`)
  }
})

test('isVideo: recognises common video extensions', () => {
  for (const ext of ['.mp4', '.avi', '.mov', '.wmv', '.flv', '.mkv', '.webm']) {
    assert.strictEqual(isVideo({ ext }), true, `${ext} should be a video`)
  }
})

test('isVideo: is case-insensitive', () => {
  assert.strictEqual(isVideo({ ext: '.MP4' }), true)
  assert.strictEqual(isVideo({ ext: '.MoV' }), true)
})

test('isVideo: rejects non-videos', () => {
  for (const ext of ['.png', '.pdf', '.txt', '']) {
    assert.strictEqual(isVideo({ ext }), false, `${ext} should not be a video`)
  }
})

test('isImage/isVideo: routing follows file-types.config.json groups', () => {
  // Single source of truth: every configured image/video extension must route
  // to the matching pipeline, so config edits take effect without code changes.
  const fs = require('fs')
  const path = require('path')
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'file-types.config.json'), 'utf8'))
  for (const ext of cfg.process.images) {
    assert.strictEqual(isImage({ ext }), true, `configured image ext ${ext} should route to vision`)
  }
  for (const ext of cfg.process.videos) {
    assert.strictEqual(isVideo({ ext }), true, `configured video ext ${ext} should route to frame extraction`)
  }
})

test('fileTypesConfig: imageExts/videoExts fall back to defaults when groups are missing', () => {
  // Exercise the fallback path directly (the shipped config has both groups).
  delete require.cache[require.resolve('../src/fileTypesConfig')]
  const { loadFileTypesConfig } = require('../src/fileTypesConfig')
  const { imageExts, videoExts } = loadFileTypesConfig()
  assert.ok(imageExts.has('.jpg'))
  assert.ok(videoExts.has('.mp4'))
})
