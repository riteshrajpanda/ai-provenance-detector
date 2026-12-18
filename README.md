# AI Provenance Detector

Checks an image's metadata and C2PA content credentials for **proof** that it is AI-generated or a real camera
photo. It is the fast "easy kills" first stage of a larger AI-detection project: when the metadata can't prove
anything, it says so and the image goes to the trained models.

It has three parts:
- **Backend** (`server.js`, `ai-detect.js`): Express API that runs ExifTool and c2patool on an uploaded image.
- **Chromium extension** (`extension/`): a side panel where you pick, drop or right-click an image and see the
  verdict, a plain-language summary and its content credentials history.
- **CLI** (`extract-metadata.js`): the same analysis from the terminal, writing a `.exiftool.txt` report.

```
ai-detect.js          detection engine (rules, c2patool, summary/history)
server.js             backend API (port 3000)
extract-metadata.js   CLI
extension/            the browser extension (load this folder unpacked)
tests/                npm test (+ fixtures/)
docs/decisions/       why things are the way they are
tools/                exiftool.exe, exiftool_files/, c2patool.exe   (git-ignored, you download them)
samples/              your own test images                          (git-ignored)
uploads/              server temp files, deleted after each check   (git-ignored)
```

## Verdicts

| Verdict | Meaning | Example |
|---|---|---|
| `AI` | Metadata proves AI generation | ChatGPT, Adobe Firefly, Stable Diffusion images with metadata intact |
| `REAL` | A camera-capture claim signed by a trusted camera/phone maker | Original Pixel 10 photos |
| `UNKNOWN` | No proof either way — send to the model | Stripped metadata (WhatsApp, screenshots, social media), webcams, edited photos |

How it decides:
- **AI evidence:** IPTC/C2PA digital source type `trainedAlgorithmicMedia` or `compositeWithTrainedAlgorithmicMedia`;
  known AI software (OpenAI/ChatGPT, DALL-E, Midjourney, Firefly, Stable Diffusion tools, Leonardo, Ideogram, Flux,
  Gemini, Imagen, Bing Image Creator); Stable Diffusion generation parameters in PNG text.
- **Remote manifests:** if the file only links to its content credentials (Adobe Firefly does this), they are
  downloaded from an allowlisted host and checked too.
- **Audio (WAV, MP3, M4A):** same rules through the API and CLI (decision 0013). Only files that still carry a manifest
  are decided; audio re-encoded by YouTube or Instagram is `UNKNOWN`. The extension takes audio too (decision 0014).
- **REAL:** C2PA `digitalCapture` / `computationalCapture`, **and** the signature must be `Trusted` by c2patool against
  the official C2PA and CAI trust lists. Self-signed or forged credentials give `UNKNOWN`.

Limits: metadata is easy to strip, so most images from the web end up `UNKNOWN`. Nothing here looks at pixels.

The reasoning behind each rule is in [docs/decisions/](docs/decisions/README.md).

## Setup (Windows)

1. Install Node.js 22 or newer (tested on 24) and run `npm install`.
2. **ExifTool:** download the Windows package from https://exiftool.org and put `exiftool.exe` **and** its
   `exiftool_files/` folder in `tools/`. Tested with 13.59.
3. **c2patool:** download `c2patool-v0.27.23-x86_64-pc-windows-msvc.zip` from the
   [contentauth/c2pa-rs releases](https://github.com/contentauth/c2pa-rs/releases) and put `c2patool.exe` in `tools/`.
   Needed for `REAL` verdicts and for the signer/history shown in the extension.

Each tool is looked up as: its env var (`EXIFTOOL_CMD` / `C2PATOOL_CMD`) → `tools/` → your PATH.

## Run the backend

```
npm run dev     # restarts automatically when server.js or ai-detect.js changes (node --watch)
npm start       # plain node server.js
```

Listens on port 3000 (`GET /` health check, `POST /extract` with form field `image`). The extension expects port 3000.
With `npm start`, restart after changing backend code — Node only loads code at startup. Files in `extension/` don't
need a server restart: reopen the side panel, or click **Reload** in `edge://extensions` for `background.js` /
`manifest.json` changes.

The first check of an image with content credentials downloads the trust lists (cached 24 h in the OS temp folder).

`POST /extract` returns `{ metadata, ai, provenance }`: `ai.verdict` is `AI` / `REAL` / `UNKNOWN`; `provenance` has a
one-line `summary`, `facts` (tool, camera, signer, date), the content credentials `history` and `validationState`.

## Use the extension

Needs Chrome or Edge 116+.

1. Open `chrome://extensions/` (or `edge://extensions/`), enable **Developer mode**.
2. **Load unpacked** → select the **`extension`** folder (not the project root). Chrome warns that it can "read and change all your data on all
   websites": that is needed to download images you right-click (see decision 0008).
3. Start the backend. Then any of:
   - click the extension icon to open the **side panel**, and click or drop an image or audio file (WAV, MP3, M4A;
     MP4/MOV video also works) into it;
   - drag an image from a web page onto the panel;
   - **right-click an image, audio or video on any page → "Check provenance"**.
4. Analysis starts automatically. The panel shows:
   - the verdict and a one-line summary ("Made with Adobe Firefly Image 5 — signed by Adobe Inc.", "Taken on Google
     Pixel 10 — camera signature verified") with tool / camera / signer / date;
   - **Content credentials history** — each step that signed the image (e.g. Pixel Camera → Google Photos);
   - **Details** (technical reasons) and **Raw metadata** with search and Copy;
   - **Download metadata** saves the report as `.exiftool.txt`.

If the backend is offline, the panel says so; start it and click **Analyze again**. Images on websites often have their
metadata stripped, so right-click results are frequently `UNKNOWN`. Right-click also works on images a page shows through
`blob:` URLs, such as ChatGPT's generated images (decision 0011). Sites that stream audio or video (YouTube,
Instagram) play from a blob with no file behind it and are usually re-encoded anyway, so download the file and drop it
in instead. Files over 50 MB are refused.

## Use the CLI

```
node extract-metadata.js "C:\path\to\image.jpg"
node extract-metadata.js -o "C:\output" "image1.jpg" "image2.png"
node extract-metadata.js -o "C:\output\report.txt" "image.jpg"
```

Writes `<image-name>.exiftool.txt` (next to the image, or in `-o`) and prints the verdict, summary, reasons and content
credentials history.

## Configuration

All optional, via environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Backend port (the extension expects 3000) |
| `REMOTE_MANIFEST_HOSTS` | `cai-manifests.adobe.com` | Comma-separated hosts allowed for remote C2PA manifests |
| `REMOTE_MANIFEST_TIMEOUT_MS` | `5000` | Timeout for remote manifest and trust-list downloads |
| `EXIFTOOL_CMD` | `tools/exiftool.exe`, else `exiftool` on PATH | ExifTool binary |
| `C2PATOOL_CMD` | `tools/c2patool.exe`, else `c2patool` on PATH | c2patool binary |
| `C2PA_TRUST_LIST_URLS` | official C2PA list + CAI interim list | Comma-separated PEM trust-anchor URLs |

Without internet, remote manifests and `REAL` verification fall back to `UNKNOWN` (unless trust lists are cached).

## Development

- Tests: `npm test` (Node's built-in runner, no network needed; fixtures in `tests/fixtures/`).
- Lint: `npm run lint` (Biome). Fix: `npm run lint:fix`.
- CI: GitHub Actions runs `npm test` and Biome on every push and pull request (`.github/workflows/ci.yml`).
- Icons: edit `extension/icons/icon.svg`, then re-render `icon-16/32/48/128.png` (decision 0010).
- Agent/coding rules: [CLAUDE.md](CLAUDE.md). Decisions: [docs/decisions/](docs/decisions/README.md).
