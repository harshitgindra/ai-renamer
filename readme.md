# ai-renamer

A Node.js CLI that uses Ollama and LM Studio models (Llava, Gemma, Llama etc.) to intelligently rename files by their contents

[![license](https://img.shields.io/badge/license-GPL--3.0-blue?style=flat-square)](./license)

> This repository is a fork of [ozgrozer/ai-renamer](https://github.com/ozgrozer/ai-renamer) with additional hardening: idempotent re-runs via a manifest, dry-run and structured logging, safer renames, and bounded document extraction. The [`ai-renamer` package on npm](https://www.npmjs.com/package/ai-renamer) is published from the upstream project, so the `npx`/`npm install -g` commands below install upstream; to use this fork, clone the repo and run it locally (e.g. `./run.sh` or `node src/index.js`).

## Desktop

For the upstream desktop app, visit [airenamer.app](https://airenamer.app)

## Preview

Rename videos

https://github.com/user-attachments/assets/502aedba-044e-4ed5-a1c7-bca84af2f3ce

Rename images

https://github.com/ozgrozer/ai-renamer/assets/651938/0d229179-8385-4f17-a9fb-44d40c79d1e9

Rename files

https://github.com/user-attachments/assets/f8b37c3a-9cc0-48fc-aaea-f25f7b6ee4cc

## Usage

You need Node.js 20.16 or newer, plus [Ollama](https://ollama.com/download) or [LM Studio](https://lmstudio.ai/) and at least one LLM (Llava, Gemma, Llama etc.) installed on your system. You need to have [ffmpeg](https://www.ffmpeg.org/download.html) to rename videos.

Run with NPX

```bash
npx ai-renamer /path
```

Run with NPM

```bash
# Install it globally
npm install -g ai-renamer

# Run it
ai-renamer /path
```

## LM Studio Usage

LM Studio is the default provider so you don't have to do anything — just run `npx ai-renamer /images` with a model loaded in LM Studio and it will auto-select the loaded model.

```bash
npx ai-renamer /path --provider=lm-studio
```

## Ollama Usage

Set the provider as `ollama` to use Ollama instead. At the first launch it will try to auto-select the Llava model but if it couldn't do that you can specify the model.

```bash
npx ai-renamer /path --provider=ollama --model=llava:13b
```

For a folder containing both documents and visual media, you can route each
kind of file to a suitable model:

```bash
npx ai-renamer /path --provider=ollama \
  --text-model=qwen2.5:14b \
  --vision-model=llava:13b
```

When no model flags are supplied, the tool prefers a text model for documents
and a vision-capable model for images and videos. `--model` remains a shortcut
that uses the same model for every file.

## OpenAI Usage

You need to set the provider as `openai` and the api-key with your API key and it will auto-select the gpt-4o model. But you can assign any model with `--model` flag.

```bash
npx ai-renamer /path --provider=openai --api-key=OPENAI_API_KEY
```

## Custom Ports

If you're using a different port in Ollama or LM Studio you could simply specify the base URLs.

```bash
npx ai-renamer /path --provider=ollama --base-url=http://127.0.0.1:11434
npx ai-renamer /path --provider=lm-studio --base-url=http://127.0.0.1:1234
```

## Launcher Script (run.sh)

For convenience, this repository includes `run.sh` — a safe, local-only launcher that manages prerequisites for you and is safe to re-run (e.g. on a schedule). It:

- Verifies **Node.js 20.16+**/**npm** are installed
- Installs npm dependencies **only if missing** (idempotent)
- Warns if **ffmpeg** is not installed (only needed for video files)
- **Health-checks** the local model server and refuses to run if it's unreachable
- Writes a timestamped run log into `./logs`
- Passes any extra flags straight through to `ai-renamer`
- Never contacts the internet for model calls (Ollama/LM Studio only)

```bash
# Show help
./run.sh --help

# Basic run against LM Studio (default provider)
./run.sh /path/to/folder

# Preview only, no files are renamed
DRY_RUN=1 ./run.sh /path/to/folder

# Use Ollama with a specific model and recurse into subfolders
PROVIDER=ollama MODEL=gemma3:4b ./run.sh /path/to/folder --include-subdirectories
```

Behavior is controlled with environment variables (all optional):

| Variable | Description | Default |
| --- | --- | --- |
| `PROVIDER` | `ollama` or `lm-studio` | `ollama` |
| `MODEL` | Model name to use | auto-selected |
| `BASE_URL` | Local server URL | per provider |
| `LOG_DIR` | Directory for run logs | `./logs` |
| `DRY_RUN` | Set to `1` to preview without renaming | `0` |

Any additional arguments after the path are forwarded to `ai-renamer` (e.g. `--case=snakeCase --chars=25`).

> Note: the launcher script and the CLI both default to the `ollama` provider. Use `PROVIDER=lm-studio` (script) or `--provider=lm-studio` (direct) for LM Studio.

### Logging & Dry Run

`ai-renamer` supports two flags useful for unattended/scheduled runs:

- `--dry-run` (`-d`): preview the new names without renaming any files
- `--log-file <path>` (`-g`): append timestamped, structured logs to a file (the launcher sets this automatically)
- `--review`: interactively accept, choose, edit, or skip each recommendation
- `--min-confidence <0-1>`: skip suggestions whose reported confidence is below the threshold

Edits and alternative choices made in review mode become naming examples for
later files of the same type in the same folder during that run.

Progress is reported as the run proceeds. The tool first counts the candidate files, then logs each one with its position and how many are left, e.g.:

```
[INFO] Found 42 candidate file(s) to process
[INFO] [1/42] Processing: invoices/jan.pdf (remaining: 41)
[OK] Renamed: invoices/jan.pdf -> acme-january-invoice.pdf
...
[SUMMARY] renamed: 40 | skipped: 2 | errors: 0
```

### Idempotent Re-runs & Duplicates (Manifest)

To make repeated/scheduled runs safe, `ai-renamer` keeps a manifest of files it has already renamed. Each entry is keyed by the SHA-256 hash of the file **contents** together with its **path**. This gives two behaviours:

- **Idempotency:** the same file at the same path is skipped on later runs, so names don't drift or accumulate numeric suffixes.
- **Duplicates are still renamed:** identical content living at a *different* path is renamed too — reusing the name already derived for that content (no extra model call, so duplicates get a consistent name across folders).

Flags:

- `--manifest-file <path>` (`-M`): where to store the manifest (default: `~/.ai-renamer-manifest.json`)
- `--force` (`-F`): re-process files even if they're already in the manifest

Because model output is also pinned to deterministic settings (`temperature: 0`, fixed `seed`), the same content produces the same filename every time.

The model is asked for three structured candidates. The CLI ranks them using
the model confidence, supporting evidence, and a penalty for generic names.
The strongest candidate is used, while the remaining candidates are written
to the run log. Plain filename responses remain supported for local models
that do not reliably produce JSON.

Long documents are sampled from the beginning, middle, and end instead of
using only the opening text. PDF pages are distributed across the document,
and spreadsheet shared strings are resolved back into named sheets and cells
so the model receives useful labels rather than XML indexes.

Video frames are sampled at explicit timestamps spanning the opening, middle,
and ending portions of the clip. This avoids naming a video from several
nearly identical frames near the beginning.

> **Changing naming rules re-processes automatically.** Each manifest entry records a fingerprint of the settings and recommendation-pipeline version that produced the name (models, provider, `--case`, `--chars`, `--frames`, `--language`, `--custom-prompt`). On a later run with different settings, or after a prompt/extraction upgrade, previously processed files no longer match the fingerprint and are re-analyzed under the new rules — no `--force` needed. Duplicate-name reuse is scoped the same way: a name derived under old settings is never reused once the settings change. `--force` remains available to re-process everything regardless of the manifest (e.g. after editing the manifest by hand, or for entries written by very old versions that predate fingerprints).

### File Type Configuration

Which files get processed is controlled by `file-types.config.json` at the repository root. Only extensions listed under `process` (Microsoft Office files, PDF, images, and videos by default) are renamed; everything else is skipped. The full default set is:

- **microsoft**: `.doc .docx .dot .dotx .docm .xlsx .xlsm .xltx .pptx .pptm .ppsx .potx`
- **pdf**: `.pdf`
- **images**: `.jpg .jpeg .png .bmp .tif .tiff .gif .webp`
- **videos**: `.mp4 .avi .mov .wmv .flv .mkv .webm` (require `ffmpeg`)

> Note: binary Office formats (`.xls`, `.xlsb`, `.ppt`, `.xlt`, `.pps`, `.pot`) are intentionally excluded because their text can't be extracted without extra tooling (`.xlsb` is zip-packaged but stores sheets as binary, not XML). Modern `.docx/.xlsx/.pptx` and legacy Word `.doc/.dot` are fully supported. Add any extension you want back via `additionalExtensions`.

```json
{
  "process": {
    "microsoft": [".doc", ".docx", ".xlsx", ".pptx"],
    "pdf": [".pdf"],
    "images": [".jpg", ".jpeg", ".png", ".gif", ".webp"],
    "videos": [".mp4", ".mov", ".mkv"]
  },
  "additionalExtensions": [],
  "ignoreExtensions": [],
  "ignoreNames": ["package.json", "Thumbs.db", "Dockerfile"],
  "ignorePatterns": ["readme.*", "index.*", "favicon.*"]
}
```

- `additionalExtensions`: add any extra extensions you want processed (e.g. `".txt"`)
- `ignoreExtensions`: extensions always skipped — takes precedence over everything else
- `ignoreNames`: exact filenames always skipped, case-insensitive (e.g. `package.json`, `Thumbs.db`, `Dockerfile`). Ships with sensible defaults for OS cruft and common project files.
- `ignorePatterns`: glob patterns always skipped, case-insensitive; supports `*` (any characters) and `?` (single character), e.g. `readme.*`, `index.*`, `favicon.*`

In addition to the config, the tool always skips **hidden files and folders** (names starting with `.`), **symlinks**, and **empty (zero-byte) files**.

## Params

Flags apply to the current run only. To save them as defaults for future runs, add `--save-defaults`; the defaults live in `~/ai-renamer.json` (on a Mac: `/Users/your-user-name/ai-renamer.json`) and are loaded automatically, so saved flags don't need repeating. API keys are never saved to this file — use the `OPENAI_API_KEY` environment variable instead (a key stored by an older version keeps working until you remove it with `--clear-api-key`).

```bash
# use snakeCase just for this run
npx ai-renamer /path --case=snakeCase

# make snakeCase the default for every future run
npx ai-renamer /path --case=snakeCase --save-defaults
```

```bash
npx ai-renamer --help
Options:
  -h, --help                    Show help                              [boolean]
      --version                 Show version number                    [boolean]
  -p, --provider                Set the provider (e.g. ollama, openai,
                                lm-studio)                              [string]
  -a, --api-key                 Set the API key for this run if you're using
                                openai as provider (not saved; prefer
                                OPENAI_API_KEY)                         [string]
  -u, --base-url                Set the API base URL (e.g.
                                http://127.0.0.1:11434 for ollama)      [string]
  -m, --model                   Set the model to use (e.g. gemma2, llama3,
                                gpt-4o)                                 [string]
      --text-model              Set the model used for documents and text
                                                                        [string]
      --vision-model            Set the model used for images and videos
                                                                        [string]
  -f, --frames                  Set the maximum number of frames to extract from
                                videos (e.g. 3, 5, 10)                  [number]
  -c, --case                    Set the case style (e.g. camelCase, pascalCase,
                                snakeCase, kebabCase)                   [string]
  -x, --chars                   Set the maximum number of characters in the new
                                filename (default: 48)                  [number]
  -l, --language                Set the output language (e.g. English, Turkish)
                                                                        [string]
  -s, --include-subdirectories  Include files in subdirectories when processing
                                                                       [boolean]
  -r, --custom-prompt           Add a custom prompt to the LLM (e.g. "Only
                                describe the background")               [string]
      --min-confidence          Skip recommendations below this confidence
                                                                        [number]
      --review                  Interactively review recommendations    [boolean]
  -d, --dry-run                 Preview new names without renaming any files
                                                                       [boolean]
  -g, --log-file                Append structured logs to the given file path
                                                                        [string]
  -F, --force                   Re-process files even if already in the manifest
                                                                       [boolean]
  -M, --manifest-file           Path to the processed-files manifest
                                (default: ~/.ai-renamer-manifest.json)  [string]
      --save-defaults           Persist the flags from this invocation as
                                defaults in ~/ai-renamer.json          [boolean]
```

`ai-renamer` uses `change-case` library for case styling

```bash
# value: result
camelCase: twoWords
capitalCase: Two Words
constantCase: TWO_WORDS
dotCase: two.words
kebabCase: two-words
noCase: two words
pascalCase: TwoWords
pascalSnakeCase: Two_Words
pathCase: two/words
sentenceCase: Two words
snakeCase: two_words
trainCase: Two-Words
```

## Contribution

Feel free to contribute. Open a new [issue](https://github.com/harshitgindra/ai-renamer/issues), or make a [pull request](https://github.com/harshitgindra/ai-renamer/pulls). For the upstream project, see [ozgrozer/ai-renamer](https://github.com/ozgrozer/ai-renamer).

## License

[GPL-3.0](./license)
