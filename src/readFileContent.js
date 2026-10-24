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
const SAMPLE_HEAD_CHARS = 9000
const SAMPLE_MIDDLE_CHARS = 5500
const SAMPLE_TAIL_CHARS = 5000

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

const READ_CHUNK_BYTES = 64 * 1024
const alignUtf8Start = async ({ handle, position }) => {
  if (position <= 0) return 0
  const buffer = Buffer.alloc(4)
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
  let offset = 0
  while (offset < bytesRead && (buffer[offset] & 0xc0) === 0x80) offset++
  return position + offset
}

const readTextWindow = async ({ handle, startPosition, maxChars }) => {
  const decoder = new StringDecoder('utf8')
  const buffer = Buffer.alloc(READ_CHUNK_BYTES)
  let out = ''
  let charCount = 0
  let position = await alignUtf8Start({ handle, position: startPosition })

  while (charCount < maxChars) {
    const { bytesRead } = await handle.read(buffer, 0, READ_CHUNK_BYTES, position)
    if (bytesRead === 0) break
    position += bytesRead
    const chunk = decoder.write(buffer.subarray(0, bytesRead))
    out += chunk
    charCount += Array.from(chunk).length
  }
  out += decoder.end()
  return Array.from(out).slice(0, maxChars).join('')
}

const sampleTextContent = (content) => {
  const points = Array.from(content)
  if (points.length <= MAX_CHARS) return content

  const middleStart = Math.max(
    SAMPLE_HEAD_CHARS,
    Math.floor((points.length - SAMPLE_MIDDLE_CHARS) / 2)
  )
  return [
    points.slice(0, SAMPLE_HEAD_CHARS).join(''),
    '[... middle sample ...]',
    points.slice(middleStart, middleStart + SAMPLE_MIDDLE_CHARS).join(''),
    '[... ending sample ...]',
    points.slice(-SAMPLE_TAIL_CHARS).join('')
  ].join('\n')
}

// Sample the beginning, middle, and end of a large UTF-8 text file without
// loading the whole file. This preserves titles and introductions while also
// exposing conclusions, signatures, totals, and other details near the end.
const readTextSample = async ({ filePath, size }) => {
  let handle
  try {
    handle = await fs.open(filePath, 'r')
    const head = await readTextWindow({
      handle,
      startPosition: 0,
      maxChars: size <= READ_CHUNK_BYTES ? MAX_CHARS : SAMPLE_HEAD_CHARS
    })
    if (size <= READ_CHUNK_BYTES) return head

    const middle = await readTextWindow({
      handle,
      startPosition: Math.max(0, Math.floor(size / 2) - READ_CHUNK_BYTES / 2),
      maxChars: READ_CHUNK_BYTES
    })
    const tailWindow = await readTextWindow({
      handle,
      startPosition: Math.max(0, size - READ_CHUNK_BYTES),
      maxChars: READ_CHUNK_BYTES
    })
    const middlePoints = Array.from(middle)
    const middleStart = Math.max(0, Math.floor((middlePoints.length - SAMPLE_MIDDLE_CHARS) / 2))
    const middleSample = middlePoints
      .slice(middleStart, middleStart + SAMPLE_MIDDLE_CHARS)
      .join('')
    const tail = Array.from(tailWindow).slice(-SAMPLE_TAIL_CHARS).join('')
    return [
      head,
      '[... middle sample ...]',
      middleSample,
      '[... ending sample ...]',
      tail
    ].join('\n')
  } finally {
    if (handle) await handle.close()
  }
}

const MAX_PDF_PAGES = 50
let pdfjsPromise
const loadPdfjs = () => {
  if (!pdfjsPromise) pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs')
  return pdfjsPromise
}

const selectPageNumbers = (pageCount) => {
  const selected = new Set()
  const leadingPages = Math.min(10, pageCount, MAX_PDF_PAGES)
  for (let page = 1; page <= leadingPages; page++) selected.add(page)

  const remaining = MAX_PDF_PAGES - selected.size
  if (remaining > 0 && pageCount > leadingPages) {
    for (let index = 0; index < remaining; index++) {
      const ratio = remaining === 1 ? 1 : index / (remaining - 1)
      selected.add(Math.max(1, Math.round(1 + ratio * (pageCount - 1))))
    }
  }

  return Array.from(selected).sort((left, right) => left - right)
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
    for (const pageNumber of selectPageNumbers(doc.numPages)) {
      const page = await doc.getPage(pageNumber)
      const { items } = await page.getTextContent()
      const text = items.map(item => item.str || '').join(' ').replace(/\s+/g, ' ').trim()
      page.cleanup()
      if (text) chunks.push(`[Page ${pageNumber}]\n${text}`)
    }
    // Scanned/image-only PDFs yield no text; return '' so the caller's
    // empty-content check skips the file gracefully.
    return sampleTextContent(chunks.join('\n').trim())
  } finally {
    await loadingTask.destroy()
  }
}

// Only the archive entries that can contain visible text for the given
// format are worth decompressing at all.
const isOoxmlTextEntry = (ext, name) => {
  if (XLSX_EXTS.includes(ext)) {
    return name === 'xl/sharedStrings.xml' ||
      name === 'xl/workbook.xml' ||
      /^xl\/worksheets\/sheet\d+\.xml$/.test(name)
  }
  if (PPTX_EXTS.includes(ext)) return /^ppt\/slides\/slide\d+\.xml$/.test(name)
  // docx fallback (rarely reached; mammoth handles docx normally)
  return name === 'word/document.xml'
}

const decodeXml = (value) => String(value)
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&apos;|&#39;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (match, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (match, decimal) => String.fromCodePoint(parseInt(decimal, 10)))

const xmlTextNodes = (xml) => Array.from(
  xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g),
  match => decodeXml(match[1]).replace(/\s+/g, ' ').trim()
).filter(Boolean)

const documentPartNumber = (name) => {
  const match = name.match(/(?:sheet|slide)(\d+)\.xml$/)
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER
}

const extractSpreadsheetText = (files) => {
  const sharedStringsXml = files['xl/sharedStrings.xml']
    ? strFromU8(files['xl/sharedStrings.xml'])
    : ''
  const sharedStrings = Array.from(
    sharedStringsXml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g),
    match => xmlTextNodes(match[1]).join(' ')
  )

  const workbookXml = files['xl/workbook.xml']
    ? strFromU8(files['xl/workbook.xml'])
    : ''
  const sheetNames = Array.from(
    workbookXml.matchAll(/<sheet\b[^>]*\bname=(?:"([^"]*)"|'([^']*)')[^>]*\bsheetId=(?:"(\d+)"|'(\d+)')[^>]*\/?>/g)
  ).reduce((names, match) => {
    names[Number(match[3] || match[4])] = decodeXml(match[1] || match[2])
    return names
  }, {})

  const sheetEntries = Object.entries(files)
    .filter(([name]) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort(([left], [right]) => documentPartNumber(left) - documentPartNumber(right))

  const chunks = []
  for (const [name, data] of sheetEntries) {
    const number = documentPartNumber(name)
    const sheetName = sheetNames[number] || `Sheet ${number}`
    const cells = []
    const xml = strFromU8(data)
    for (const match of xml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = match[1]
      const body = match[2]
      const ref = (attrs.match(/\br=(?:"([^"]+)"|'([^']+)')/) || [])[1] ||
        (attrs.match(/\br=(?:"([^"]+)"|'([^']+)')/) || [])[2] ||
        ''
      const type = (attrs.match(/\bt=(?:"([^"]+)"|'([^']+)')/) || [])[1] ||
        (attrs.match(/\bt=(?:"([^"]+)"|'([^']+)')/) || [])[2] ||
        ''
      const valueMatch = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)
      let value = ''
      if (type === 's' && valueMatch) {
        value = sharedStrings[Number(valueMatch[1])] || ''
      } else if (type === 'inlineStr') {
        value = xmlTextNodes(body).join(' ')
      } else if (valueMatch) {
        value = decodeXml(valueMatch[1]).trim()
      }
      if (value) cells.push(`${ref || 'cell'}: ${value}`)
    }
    if (cells.length > 0) chunks.push(`[${sheetName}]\n${cells.join('\n')}`)
  }

  if (chunks.length === 0 && sharedStrings.length > 0) {
    chunks.push(`[Shared strings]\n${sharedStrings.filter(Boolean).join('\n')}`)
  }
  return sampleTextContent(chunks.join('\n').trim())
}

const extractPresentationText = (files) => {
  const slides = Object.entries(files)
    .filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort(([left], [right]) => documentPartNumber(left) - documentPartNumber(right))
    .map(([name, data]) => {
      const text = xmlTextNodes(strFromU8(data)).join(' ')
      return text ? `[Slide ${documentPartNumber(name)}]\n${text}` : ''
    })
    .filter(Boolean)
  return sampleTextContent(slides.join('\n'))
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

  if (XLSX_EXTS.includes(ext)) return extractSpreadsheetText(files)
  if (PPTX_EXTS.includes(ext)) return extractPresentationText(files)

  const chunks = []
  for (const name of Object.keys(files)) {
    const xml = strFromU8(files[name])
    // strip tags, keep text nodes, collapse whitespace
    const text = decodeXml(xml
      .replace(/<[^>]+>/g, ' ')
    )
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
      content = (await readTextSample({ filePath, size })).trim()
    }

    return sampleTextContent(content)
  } catch (err) {
    throw new Error(err.message)
  }
}

module.exports.sampleTextContent = sampleTextContent
module.exports.selectPageNumbers = selectPageNumbers
