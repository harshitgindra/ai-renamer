#!/usr/bin/env bash
#
# run.sh — safe launcher for ai-renamer (local-only)
#
# Handles prerequisites (Node.js, npm deps, ffmpeg), verifies the local
# model server is reachable, and runs the renamer. Safe to re-run: it only
# installs what is missing and never touches the internet for model calls.
#
# Usage:
#   ./run.sh /path/to/folder [extra ai-renamer flags...]
#
# Environment overrides:
#   PROVIDER   ollama | lm-studio         (default: lm-studio)
#   MODEL      model name                 (default: auto-selected)
#   BASE_URL   local server URL           (default per provider)
#   LOG_DIR    where run logs are written (default: ./logs)
#   DRY_RUN    set to "1" to preview only
#
set -euo pipefail

# --- resolve paths ---------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENTRY="${SCRIPT_DIR}/src/index.js"

# --- config (env-overridable) ---------------------------------------------
PROVIDER="${PROVIDER:-lm-studio}"
LOG_DIR="${LOG_DIR:-${SCRIPT_DIR}/logs}"
DRY_RUN="${DRY_RUN:-0}"

case "${PROVIDER}" in
  ollama)    DEFAULT_BASE_URL="http://127.0.0.1:11434"; HEALTH_PATH="/api/tags" ;;
  lm-studio) DEFAULT_BASE_URL="http://127.0.0.1:1234";  HEALTH_PATH="/v1/models" ;;
  *) echo "ERROR: unsupported PROVIDER '${PROVIDER}' (use ollama or lm-studio)"; exit 1 ;;
esac
BASE_URL="${BASE_URL:-${DEFAULT_BASE_URL}}"

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
die() { log "ERROR: $*"; exit 1; }

usage() {
  cat <<'USAGE'
run.sh — safe launcher for ai-renamer (local-only)

Handles prerequisites (Node.js, npm deps, ffmpeg), verifies the local model
server is reachable, then runs the renamer. Safe to re-run: it only installs
what is missing and never contacts the internet for model calls.

USAGE:
  ./run.sh /path/to/folder [extra ai-renamer flags...]
  ./run.sh -h | --help

ARGUMENTS:
  /path/to/folder    File or folder to process (required)
  extra flags        Any additional ai-renamer flags are passed straight
                     through (see FORWARDABLE FLAGS below)

OPTIONS:
  -h, --help         Show this help and exit

FORWARDABLE ai-renamer FLAGS (appended after the path):
  -c, --case                    Case style: kebabCase, snakeCase, camelCase,
                                pascalCase, etc.            (default: kebabCase)
  -x, --chars                   Max characters in the new filename (default: 20)
  -l, --language                Output language, e.g. English, Turkish
  -f, --frames                  Max frames to sample from videos   (default: 3)
  -s, --include-subdirectories  Recurse into subfolders
  -r, --custom-prompt           Extra instruction for the model
  -F, --force                   Re-process files already in the manifest
  -M, --manifest-file           Path to the processed-files manifest
  -a, --api-key                 API key (only for the openai provider)

  Note: --provider, --base-url, --model, --dry-run and --log-file are managed
  by this script via the environment overrides below (PROVIDER, BASE_URL,
  MODEL, DRY_RUN, LOG_DIR). Run `node src/index.js --help` for the full,
  authoritative flag list.

ENVIRONMENT OVERRIDES:
  PROVIDER   ollama | lm-studio          (default: lm-studio)
  MODEL      model name                  (default: auto-selected)
  BASE_URL   local server URL            (default: per provider)
  LOG_DIR    directory for run logs      (default: ./logs)
  DRY_RUN    set to "1" to preview only  (default: 0)

EXAMPLES:
  # Basic run against LM Studio (default provider)
  ./run.sh ~/Documents/inbox

  # Preview only, no files renamed
  DRY_RUN=1 ./run.sh ~/Documents/inbox

  # Use Ollama with a specific model and recurse into subfolders
  PROVIDER=ollama MODEL=gemma3:4b ./run.sh ~/Documents/inbox --include-subdirectories

  # Forward naming flags: snake_case names, max 25 chars, Turkish output
  ./run.sh ~/Documents/inbox --case=snakeCase --chars=25 --language=Turkish

  # Re-process everything, ignoring the manifest
  ./run.sh ~/Documents/inbox --force

  # Custom server port and log directory
  BASE_URL=http://127.0.0.1:1235 LOG_DIR=/var/log/ai-renamer ./run.sh ~/Documents/inbox
USAGE
}

# --- help flag (handle before any validation) ------------------------------
case "${1:-}" in
  -h|--help)
    usage
    exit 0
    ;;
esac

# --- validate input --------------------------------------------------------
INPUT_PATH="${1:-}"
if [ -z "${INPUT_PATH}" ]; then
  usage
  echo
  die "no input path provided"
fi
[ -e "${INPUT_PATH}" ] || die "input path does not exist: ${INPUT_PATH}"
shift || true

# --- prerequisite: Node.js -------------------------------------------------
command -v node >/dev/null 2>&1 || die "Node.js is not installed. Install from https://nodejs.org (or 'brew install node')."
log "Node.js: $(node -v)"
command -v npm >/dev/null 2>&1 || die "npm is not installed."

# --- prerequisite: npm dependencies ----------------------------------------
# Install when node_modules is missing, OR when a required dependency doesn't
# resolve. The resolve check catches a clone whose node_modules predates a
# newly added dependency (e.g. pdfjs-dist) and was never reinstalled -- which
# otherwise fails loud only at runtime. (A plain mtime-vs-package.json check is
# avoided here: unrelated edits like a version bump would force a needless
# reinstall every run; npm install itself is the authority on lock drift when
# it does run.)
needs_install() {
  local nm="${SCRIPT_DIR}/node_modules"
  [ -d "${nm}" ] || { log "node_modules missing"; return 0; }

  # Required deps must actually resolve from the entry point's perspective.
  if ! ( cd "${SCRIPT_DIR}" && node -e "require.resolve('pdfjs-dist/legacy/build/pdf.mjs')" ) >/dev/null 2>&1; then
    log "required dependency pdfjs-dist does not resolve"
    return 0
  fi

  return 1
}

if needs_install; then
  log "Installing npm dependencies..."
  ( cd "${SCRIPT_DIR}" && npm install --no-audit --no-fund )
else
  log "npm dependencies present and resolvable (skipping install)."
fi

# --- prerequisite: ffmpeg (warn only; only needed for videos) --------------
if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; then
  log "ffmpeg: available"
else
  log "WARNING: ffmpeg/ffprobe not found — video renaming will be skipped. Install with 'brew install ffmpeg'."
fi

# --- health check: local model server must be up --------------------------
log "Checking local model server at ${BASE_URL} ..."
if command -v curl >/dev/null 2>&1; then
  if ! curl -fsS --max-time 5 "${BASE_URL}${HEALTH_PATH}" >/dev/null 2>&1; then
    die "Cannot reach ${PROVIDER} at ${BASE_URL}. Start the local server and load a model first."
  fi
  log "Model server reachable."
else
  log "WARNING: curl not found — skipping server health check."
fi

# --- build args ------------------------------------------------------------
mkdir -p "${LOG_DIR}"
RUN_LOG="${LOG_DIR}/ai-renamer-$(date '+%Y%m%d-%H%M%S').log"

ARGS=( "${ENTRY}" "${INPUT_PATH}" "--provider=${PROVIDER}" "--base-url=${BASE_URL}" "--log-file=${RUN_LOG}" )
[ -n "${MODEL:-}" ] && ARGS+=( "--model=${MODEL}" )
[ "${DRY_RUN}" = "1" ] && ARGS+=( "--dry-run" )
ARGS+=( "$@" )

log "Running: node ${ARGS[*]}"
log "Log file: ${RUN_LOG}"

# --- execute ---------------------------------------------------------------
node "${ARGS[@]}"
STATUS=$?
log "ai-renamer exited with status ${STATUS}"
exit ${STATUS}
