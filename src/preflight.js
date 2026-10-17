// Fail loud at startup if a required runtime dependency is not installed,
// instead of degrading silently mid-run. readFileContent loads pdfjs-dist
// lazily via a dynamic import() only when it hits the first PDF, so a missing
// install would otherwise surface as a per-file "[UNSUPPORTED] Could not
// extract content ... Cannot find package 'pdfjs-dist'" line while the run
// still exits 0 -- every PDF skipped, no error signalled. This commonly
// happens when a clone's node_modules predates a dependency being added and
// was never reinstalled.
//
// require.resolve checks the exact module specifier the dynamic import() uses
// without executing the (ESM) module, so it is cheap and side-effect free.
const REQUIRED_MODULES = [
  // specifier is the exact path readFileContent.js imports
  { specifier: 'pdfjs-dist/legacy/build/pdf.mjs', pkg: 'pdfjs-dist', feature: 'PDF text extraction' }
]

const checkDependencies = () => {
  const missing = []
  for (const { specifier, pkg, feature } of REQUIRED_MODULES) {
    try {
      require.resolve(specifier)
    } catch (err) {
      missing.push({ pkg, feature })
    }
  }
  return missing
}

// Throws with an actionable message if any required dependency is missing.
const preflight = () => {
  const missing = checkDependencies()
  if (missing.length === 0) return

  const lines = missing.map(({ pkg, feature }) => `  - ${pkg} (needed for ${feature})`)
  throw new Error(
    'Missing required dependencies:\n' +
    lines.join('\n') +
    '\nRun "npm install" in the ai-renamer directory to install them, then try again.'
  )
}

module.exports = preflight
module.exports.checkDependencies = checkDependencies
