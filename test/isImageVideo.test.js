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
