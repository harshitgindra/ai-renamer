const path = require('path')
const fs = require('fs').promises
const { StringDecoder } = require('string_decoder')
const mammoth = require('mammoth')
const { Unzip, UnzipInflate, strFromU8 } = require('fflate')
const WordExtractor = require('word-extractor')

const MAX_CHARS = 20000
const MAX_FILE_BYTES = 50 * 1024 * 1024
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024
const MAX_TOTAL_UNCOMPRESSED_BYTES = 200 * 1024 * 1024

const DOCX_EXTS = ['.docx', '.docm', '.dotx']
const XLSX_EXTS = ['.xlsx', '.xlsm', '.xltx']
const PPTX_EXTS = ['.pptx', '.pptm', '.ppsx', '.potx']
// word-extractor only understands the legacy Word binary format.
const LEGACY_DOC_EXTS = ['.doc', '.dot']
// Legacy binary spreadsheet/presentation formats have no safe, dependency-free
// text extractor here, so we explicitly reject them rather than emit garbage.
// .xlsb is zip-packaged but its sheets are binary (.bin), not XML, so the
// OOXML text extractor can't read it either.
const UNSUPPORTED_LEGACY_EXTS = ['.xls', '.xlt', '.xlsb', '.ppt', '.pps', '.pot']

// Read enough of a (possibly huge) text file to yield up to MAX_CHARS
// *characters* without loading the whole thing into memory. UTF-8 code points
// are 1-4 bytes, so a MAX_CHARS-byte buffer undercounts multi-byte text and
// can split a code point at the boundary (producing U+FFFD). Stream bytes
// through a StringDecoder (which buffers partial code points across reads) and
// stop once MAX_CHARS characters are collected.
const READ_CHUNK_BYTES = 64 * 1024
const readTextHead = async ({ filePath }) => {
  let handle
  try {
    handle = await fs.open(filePath, 'r')
    const decoder = new StringDecoder('utf8')
    const buffer = Buffer.alloc(READ_CHUNK_BYTES)
    let out = ''
    let charCount = 0
    let position = 0
    while (charCount < MAX_CHARS) {
      const { bytesRead } = await handle.read(buffer, 0, READ_CHUNK_BYTES, position)
      if (bytesRead === 0) break
      position += bytesRead
      const chunk = decoder.write(buffer.subarray(0, bytesRead))
      out += chunk
      // Count code points (not UTF-16 units) so astral characters still count
      // as one each toward the MAX_CHARS character budget.
      charCount += Array.from(chunk).length
    }
    out += decoder.end()
    // Array.from respects surrogate pairs so the slice never splits one.
    return Array.from(out).slice(0, MAX_CHARS).join('')
  } finally {
    if (handle) await handle.close()
  }
}

// Extract text with pdf.js (pdfjs-dist). Only the first MAX_PDF_PAGES pages
// are read, stopping early once MAX_CHARS of text is collected, so a huge PDF
// never costs more than the prompt can use anyway. The legacy build is ESM,
// so it's loaded via dynamic import (cached after the first call).
const MAX_PDF_PAGES = 50
let pdfjsPromise
const loadPdfjs = () => {
  if (!pdfjsPromise) pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs')
  return pdfjsPromise
}

const extractPdfText = async ({ dataBuffer }) => {
  const pdfjs = await loadPdfjs()
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(dataBuffer),
    // Untrusted input: never evaluate embedded JS or fetch external resources.
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS
  })
  const doc = await loadingTask.promise
  try {
    const chunks = []
    let collected = 0
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES)
    for (let pageNumber = 1; pageNumber <= pages && collected < MAX_CHARS; pageNumber++) {
      const page = await doc.getPage(pageNumber)
      const { items } = await page.getTextContent()
      const text = items.map(item => item.str || '').join(' ').replace(/\s+/g, ' ').trim()
      page.cleanup()
      if (text) {
        chunks.push(text)
        collected += text.length
      }
    }
    // Scanned/image-only PDFs yield no text; return '' so the caller's
    // empty-content check skips the file gracefully.
    return chunks.join('\n').trim()
  } finally {
    await loadingTask.destroy()
  }
}

// Only the archive entries that can contain visible text for the given
// format are worth decompressing at all.
const isOoxmlTextEntry = (ext, name) => {
  if (XLSX_EXTS.includes(ext)) {
    // shared strings + inline sheet text
    return name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(name)
  }
  if (PPTX_EXTS.includes(ext)) return /^ppt\/slides\/slide\d+\.xml$/.test(name)
  // docx fallback (rarely reached; mammoth handles docx normally)
  return name === 'word/document.xml'
}

// Decompress only the wanted entries, enforcing the size limits on ACTUAL
// decompressed bytes via fflate's streaming API. The size fields in zip
// headers are attacker-controlled and can understate the real payload, so a
// filter based on file.originalSize (as unzipSync offers) can be bypassed;
// counting real output bytes and terminating the stream cannot, and it also
// bounds peak memory to the limits rather than to whatever a bomb inflates to.
const unzipEntriesBounded = ({ buffer, wanted }) => {
  const results = {}
  let totalBytes = 0
  let exceededSizeLimit = false
  let streamError = null

  const unzipper = new Unzip()
  unzipper.register(UnzipInflate)
  unzipper.onfile = (file) => {
    if (!wanted(file.name)) return
    const chunks = []
    let entryBytes = 0
    file.ondata = (err, data, final) => {
      if (err) {
        if (!streamError) streamError = err
        return
      }
      entryBytes += data.length
      totalBytes += data.length
      if (entryBytes > MAX_UNCOMPRESSED_BYTES || totalBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        exceededSizeLimit = true
        file.terminate()
        return
      }
      chunks.push(data)
      if (final) {
        const merged = new Uint8Array(entryBytes)
        let offset = 0
        for (const chunk of chunks) {
          merged.set(chunk, offset)
          offset += chunk.length
        }
        results[file.name] = merged
      }
    }
    file.start()
  }
  unzipper.push(new Uint8Array(buffer), true)

  if (exceededSizeLimit) {
    throw new Error('Office document exceeds the maximum uncompressed size limit')
  }
  if (streamError) {
    throw new Error(`Could not read Office archive (${streamError.message || streamError})`)
  }
  return results
}

// Pull visible text out of OOXML (docx/xlsx/pptx are zipped XML) using fflate.
const extractOoxmlText = ({ buffer, ext }) => {
  const files = unzipEntriesBounded({ buffer, wanted: name => isOoxmlTextEntry(ext, name) })

  const chunks = []
  for (const name of Object.keys(files)) {
    const xml = strFromU8(files[name])
    // strip tags, keep text nodes, collapse whitespace
    const text = xml
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim()
    if (text) chunks.push(text)
  }

  return chunks.join('\n').trim()
}

module.exports = async ({ filePath }) => {
  try {
    const ext = path.extname(filePath).toLowerCase()

    if (UNSUPPORTED_LEGACY_EXTS.includes(ext)) {
      throw new Error(`Legacy binary format not supported for text extraction: ${ext}`)
    }

    const { size } = await fs.stat(filePath)
    if (size > MAX_FILE_BYTES) {
      throw new Error(`File exceeds maximum supported size of ${MAX_FILE_BYTES} bytes`)
    }

    let content = ''
    if (ext === '.pdf') {
      const dataBuffer = await fs.readFile(filePath)
      content = await extractPdfText({ dataBuffer })
    } else if (DOCX_EXTS.includes(ext)) {
      const { value } = await mammoth.extractRawText({ path: filePath })
      content = (value || '').trim()
    } else if (XLSX_EXTS.includes(ext) || PPTX_EXTS.includes(ext)) {
      const buffer = await fs.readFile(filePath)
      content = extractOoxmlText({ buffer, ext })
    } else if (LEGACY_DOC_EXTS.includes(ext)) {
      const extractor = new WordExtractor()
      const doc = await extractor.extract(filePath)
      content = (doc.getBody() || '').trim()
    } else {
      content = (await readTextHead({ filePath })).trim()
    }

    // cap very large extractions to keep prompts reasonable. Count code points
    // (Array.from) so the slice never splits a surrogate pair.
    const points = Array.from(content)
    if (points.length > MAX_CHARS) {
      content = points.slice(0, MAX_CHARS).join('')
    }

    return content
  } catch (err) {
    throw new Error(err.message)
  }
}
