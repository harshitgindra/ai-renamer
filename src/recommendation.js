const GENERIC_WORDS = new Set([
  'document',
  'file',
  'image',
  'photo',
  'picture',
  'scan',
  'untitled',
  'video'
])

const stripFence = (value) => String(value)
  .trim()
  .replace(/^```(?:json)?\s*\n?/i, '')
  .replace(/\n?```$/i, '')
  .trim()

const normalizeConfidence = (value) => {
  const confidence = Number(value)
  if (!Number.isFinite(confidence)) return 0.5
  return Math.max(0, Math.min(1, confidence))
}

const normalizeCandidate = (candidate) => {
  if (typeof candidate === 'string') {
    return { name: candidate, confidence: 0.5, evidence: [] }
  }
  if (!candidate || typeof candidate !== 'object') return null

  const name = candidate.name || candidate.filename || candidate.stem
  if (typeof name !== 'string' || !name.trim()) return null

  const evidence = Array.isArray(candidate.evidence)
    ? candidate.evidence.filter(item => typeof item === 'string')
    : typeof candidate.evidence === 'string'
      ? [candidate.evidence]
      : []

  return {
    name: name.trim(),
    confidence: normalizeConfidence(candidate.confidence),
    evidence
  }
}

const parseStructuredCandidates = (modelResult) => {
  const cleaned = stripFence(modelResult)
  const starts = [cleaned.indexOf('{'), cleaned.indexOf('[')].filter(index => index >= 0)
  if (starts.length === 0) return []

  const start = Math.min(...starts)
  const objectEnd = cleaned.lastIndexOf('}')
  const arrayEnd = cleaned.lastIndexOf(']')
  const end = Math.max(objectEnd, arrayEnd)
  if (end < start) return []

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1))
    const rawCandidates = Array.isArray(parsed) ? parsed : parsed.candidates
    if (!Array.isArray(rawCandidates)) return []
    return rawCandidates.map(normalizeCandidate).filter(Boolean)
  } catch (err) {
    return []
  }
}

const parsePlainCandidate = (modelResult) => {
  const cleaned = stripFence(modelResult)
  const stripWrappers = (line) => line
    .replace(/^```(?:[a-z]+)?\s*|```$/gi, '')
    .replace(/^['"`]+|['"`]+$/g, '')
    .trim()

  const lines = cleaned
    .split('\n')
    .map(stripWrappers)
    .filter(Boolean)

  const looksLikeFilename = (line) => {
    if (/[:.]$/.test(line)) return false
    if (/[.!?](\s|$)/.test(line)) return false
    return line.split(/\s+/).length <= 6 && line.length <= 120
  }

  const name = lines.find(looksLikeFilename) || lines[0]
  return name ? [{ name, confidence: 0.5, evidence: [] }] : []
}

const parseCandidates = (modelResult) => {
  const structured = parseStructuredCandidates(modelResult)
  if (structured.length > 0) return structured

  const cleaned = stripFence(modelResult)
  if (cleaned.startsWith('{') || cleaned.startsWith('[')) return []
  return parsePlainCandidate(modelResult)
}

const scoreCandidate = (candidate) => {
  const words = candidate.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const genericWords = words.filter(word => GENERIC_WORDS.has(word)).length
  const specificWords = Math.max(0, words.length - genericWords)
  const specificity = Math.min(0.08, specificWords * 0.02)
  const genericPenalty = words.length === 0 ? 0.2 : (genericWords / words.length) * 0.2
  const evidenceBoost = Math.min(0.04, candidate.evidence.length * 0.02)
  return candidate.confidence + specificity + evidenceBoost - genericPenalty
}

const rankCandidates = (candidates) => candidates
  .map((candidate, index) => ({
    ...candidate,
    score: scoreCandidate(candidate),
    index
  }))
  .sort((left, right) => right.score - left.score || left.index - right.index)
  .map(({ index, ...candidate }) => candidate)

module.exports = {
  parseCandidates,
  rankCandidates,
  scoreCandidate
}
