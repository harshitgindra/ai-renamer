const path = require('path')
const pdf = require('pdf-parse')
const fs = require('fs').promises
const mammoth = require('mammoth')
const { unzipSync, strFromU8 } = require('fflate')
const WordExtractor = require('word-extractor')

const DOCX_EXTS = ['.docx', '.docm', '.dotx']
const XLSX_EXTS = ['.xlsx', '.xlsm', '.xlsb', '.xltx']
const PPTX_EXTS = ['.pptx', '.pptm', '.ppsx', '.potx']
const LEGACY_DOC_EXTS = ['.doc', '.dot', '.xls', '.xlt', '.ppt', '.pps', '.pot']

// Pull visible text out of OOXML (docx/xlsx/pptx are zipped XML) using fflate.
const extractOoxmlText = ({ buffer, ext }) => {
  const files = unzipSync(new Uint8Array(buffer))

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

    let content = ''
    if (ext === '.pdf') {
      const dataBuffer = await fs.readFile(filePath)
      const pdfData = await pdf(dataBuffer)
      content = pdfData.text.trim()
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
      content = await fs.readFile(filePath, 'utf8')
    }

    // cap very large extractions to keep prompts reasonable
    const MAX_CHARS = 20000
    if (content.length > MAX_CHARS) {
      content = content.slice(0, MAX_CHARS)
    }

    return content
  } catch (err) {
    throw new Error(err.message)
  }
}
