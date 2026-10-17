const path = require('path')
const pdf = require('pdf-parse')
const fs = require('fs').promises
const mammoth = require('mammoth')
const { unzipSync, strFromU8 } = require('fflate')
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

// Read only the first MAX_CHARS bytes of a (possibly huge) text file instead
// of loading the whole thing into memory.
const readTextHead = async ({ filePath }) => {
  let handle
  try {
    handle = await fs.open(filePath, 'r')
    const buffer = Buffer.alloc(MAX_CHARS)
    const { bytesRead } = await handle.read(buffer, 0, MAX_CHARS, 0)
    return buffer.slice(0, bytesRead).toString('utf8')
  } finally {
    if (handle) await handle.close()
  }
}

// pdf-parse bundles an old pdf.js whose TrueType font-hinting interpreter logs
// cosmetic lines like "Warning: TT: undefined function: 32" via console.log for
// PDFs whose fonts carry hinting bytecode it doesn't implement. Text still
// extracts fine, so we suppress those pdf.js warnings for the duration of the
// parse to keep the renamer log clean. pdf-parse does not forward a verbosity
// option to pdf.js, so filtering its console.log output is the version-proof fix.
const extractPdfText = async ({ dataBuffer }) => {
  const originalLog = console.log
  console.log = (...args) => {
    if (typeof args[0] === 'string' && args[0].startsWith('Warning: ')) return
    originalLog.apply(console, args)
  }
  try {
    const pdfData = await pdf(dataBuffer)
    // Guard against a missing/empty extract (scanned or image-only PDFs): return
    // '' so the caller's empty-content check skips the file gracefully instead
    // of throwing on .trim() of undefined or producing a nonsense rename.
    return (pdfData && pdfData.text ? pdfData.text : '').trim()
  } finally {
    console.log = originalLog
  }
}

// Pull visible text out of OOXML (docx/xlsx/pptx are zipped XML) using fflate.
const extractOoxmlText = ({ buffer, ext }) => {
  let totalUncompressedBytes = 0
  // fflate drops filtered-out entries from its result entirely (the key does
  // not appear), so we can't detect a rejection by scanning the output. Track
  // it with an explicit flag inside the filter instead.
  let exceededSizeLimit = false
  const files = unzipSync(new Uint8Array(buffer), {
    filter: file => {
      if (file.originalSize > MAX_UNCOMPRESSED_BYTES) {
        exceededSizeLimit = true
        return false
      }
      totalUncompressedBytes += file.originalSize
      if (totalUncompressedBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        exceededSizeLimit = true
        return false
      }
      return true
    }
  })
  if (exceededSizeLimit) {
    throw new Error('Office document exceeds the maximum uncompressed size limit')
  }

  let targets = []
  if (XLSX_EXTS.includes(ext)) {
    // shared strings + inline sheet text
    targets = Object.keys(files).filter(name =>
      name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(name)
    )
  } else if (PPTX_EXTS.includes(ext)) {
    targets = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
  } else {
    // docx fallback (rarely reached; mammoth handles docx normally)
    targets = Object.keys(files).filter(name => name === 'word/document.xml')
  }

  const chunks = []
  for (const name of targets) {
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

    // cap very large extractions to keep prompts reasonable
    if (content.length > MAX_CHARS) {
      content = content.slice(0, MAX_CHARS)
    }

    return content
  } catch (err) {
    throw new Error(err.message)
  }
}
