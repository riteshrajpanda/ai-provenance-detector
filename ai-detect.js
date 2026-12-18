/**
 * ai-detect.js
 *
 * Shared AI detection engine for image metadata analysis.
 * Parses ExifTool text output into structured key-value pairs and evaluates
 * against a multi-tier rule set to determine if an image is AI-generated.
 */

// Needed to parse remote C2PA manifests with ExifTool and verify signatures with c2patool.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Resolves an external tool: the env var if set, else the copy in the project's tools/ folder, else the bare name
 * (looked up on PATH).
 *
 * @param {string} envVar  Environment variable that overrides the path
 * @param {string} name  Tool name without extension ('exiftool', 'c2patool')
 * @returns {string}  Command to spawn
 */
function resolveTool(envVar, name) {
  if (process.env[envVar]) return process.env[envVar];
  const fileName = process.platform === 'win32' ? `${name}.exe` : name;
  const bundled = path.join(__dirname, 'tools', fileName);
  return fs.existsSync(bundled) ? bundled : fileName;
}

const EXIFTOOL_CMD = resolveTool('EXIFTOOL_CMD', 'exiftool');

// C2PA signature trust check for REAL verdicts (see docs/decisions/0004)
const C2PATOOL_CMD = resolveTool('C2PATOOL_CMD', 'c2patool');
const C2PA_TRUST_LIST_URLS = (
  process.env.C2PA_TRUST_LIST_URLS ||
  'https://raw.githubusercontent.com/c2pa-org/conformance-public/main/trust-list/C2PA-TRUST-LIST.pem,' +
    'https://contentcredentials.org/trust/anchors.pem'
)
  .split(',')
  .map((u) => u.trim())
  .filter(Boolean);
const TRUST_CACHE_FILE = path.join(os.tmpdir(), 'c2pa-trust-anchors.pem');
const TRUST_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const C2PATOOL_TIMEOUT_MS = 30000;

// Remote C2PA manifest fetching (see docs/decisions/0003). Hosts are allowlisted because the URL comes from untrusted file metadata.
const REMOTE_MANIFEST_HOSTS = (process.env.REMOTE_MANIFEST_HOSTS || 'cai-manifests.adobe.com')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);
const REMOTE_MANIFEST_TIMEOUT_MS = Number(process.env.REMOTE_MANIFEST_TIMEOUT_MS) || 5000;
const REMOTE_MANIFEST_MAX_BYTES = 5 * 1024 * 1024;

// IPTC digital source types that declare a real camera / phone capture
const CAPTURE_SOURCE_REGEX = /\b(digitalCapture|computationalCapture)\b/i;

// ---------------------------------------------------------------------------
// Known AI generator software identifiers (case-insensitive matching)
// ---------------------------------------------------------------------------
const AI_SOFTWARE_PATTERNS = [
  { pattern: /\bgpt[-_]?image\b/i, generator: 'ChatGPT / OpenAI' },
  { pattern: /\bdall[-·]?e\b/i, generator: 'DALL-E / OpenAI' },
  { pattern: /\bopenai\b/i, generator: 'OpenAI' },
  { pattern: /\bmidjourney\b/i, generator: 'Midjourney' },
  { pattern: /\badobe\s*firefly\b/i, generator: 'Adobe Firefly' },
  { pattern: /\bstable\s*diffusion\b/i, generator: 'Stable Diffusion' },
  { pattern: /\bautomatic1111\b/i, generator: 'Stable Diffusion (Automatic1111)' },
  { pattern: /\bcomfyui\b/i, generator: 'Stable Diffusion (ComfyUI)' },
  { pattern: /\binvokeai\b/i, generator: 'Stable Diffusion (InvokeAI)' },
  { pattern: /\bfooocus\b/i, generator: 'Stable Diffusion (Fooocus)' },
  { pattern: /\bleonardo(?:\.ai)?\b/i, generator: 'Leonardo.Ai' },
  { pattern: /\bideogram\b/i, generator: 'Ideogram' },
  { pattern: /\bflux\b/i, generator: 'Flux' },
  { pattern: /\bbing\s*image\s*creator\b/i, generator: 'Bing Image Creator' },
  { pattern: /\bgoogle\s*imagen\b/i, generator: 'Google Imagen' },
  { pattern: /\bgemini\b/i, generator: 'Google Gemini' },
  { pattern: /\beleven\s*labs\b/i, generator: 'ElevenLabs' },
  { pattern: /\brespeecher\b/i, generator: 'Respeecher' },
];

// Tags that carry software / agent identity information
const SOFTWARE_TAG_KEYS = [
  'actions software agent name',
  'software',
  'creator tool',
  'history software agent',
  'claim generator info name',
  'processing software',
  'source',
];

// Tags containing IPTC digital source type
const DIGITAL_SOURCE_TAG_KEYS = ['actions digital source type', 'digital source type'];

// Stable Diffusion parameters pattern (PNG tEXt chunk)
const SD_PARAMS_REGEX = /Steps:\s*\d+.*?Sampler:\s*.+?CFG\s*scale:/is;

// Minimum number of non-system metadata tags expected in a normal image
const MIN_METADATA_TAG_COUNT = 5;

// System-level tags that don't count as real image metadata
const SYSTEM_TAG_GROUPS = ['exiftool', 'system', 'file', 'composite'];

// ---------------------------------------------------------------------------
// Parser: ExifTool text → structured tag list
// ---------------------------------------------------------------------------

/**
 * Parses ExifTool `-a -u -g1` text output into an array of { group, key, value } objects.
 *
 * ExifTool grouped output looks like:
 *   ---- GroupName ----
 *   Tag Name                        : Tag Value
 *
 * @param {string} text  Raw ExifTool stdout
 * @returns {{ group: string, key: string, value: string }[]}
 */
function parseExifToolOutput(text) {
  const tags = [];
  let currentGroup = '';
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    // Group header: ---- GroupName ----
    const groupMatch = line.match(/^-{4}\s+(.+?)\s+-{4}$/);
    if (groupMatch) {
      currentGroup = groupMatch[1].trim();
      continue;
    }

    // Tag line: Key                        : Value
    const tagMatch = line.match(/^(.+?)\s*:\s+(.+)$/);
    if (tagMatch) {
      tags.push({
        group: currentGroup,
        key: tagMatch[1].trim(),
        value: tagMatch[2].trim(),
      });
    }
  }

  return tags;
}

// ---------------------------------------------------------------------------
// Detection Engine
// ---------------------------------------------------------------------------

/**
 * Analyzes parsed ExifTool tags for AI generation evidence.
 *
 * @param {string} exifToolText  Raw ExifTool stdout text
 * @returns {{
 *   verdict: 'AI' | 'REAL' | 'UNKNOWN',
 *   isAI: boolean,
 *   confidence: 'HIGH' | 'MEDIUM' | 'LOW',
 *   generator: string | null,
 *   reasons: string[],
 *   metadataStripped: boolean,
 *   matches: { tag: string, value: string, rule: string, confidence: string }[]
 * }}
 */
function analyzeAI(exifToolText) {
  const tags = parseExifToolOutput(exifToolText);

  const result = {
    verdict: 'UNKNOWN',
    isAI: false,
    confidence: 'LOW',
    generator: null,
    reasons: [],
    metadataStripped: false,
    matches: [],
  };

  // --------------------------------------------------
  // Check for stripped metadata
  // --------------------------------------------------
  const contentTags = tags.filter((t) => !SYSTEM_TAG_GROUPS.includes(t.group.toLowerCase()));

  if (contentTags.length < MIN_METADATA_TAG_COUNT) {
    result.metadataStripped = true;
    result.reasons.push(`Only ${contentTags.length} content metadata tag(s) found — metadata may have been stripped`);
    // Stripped = no proof, stays LOW
  }

  // --------------------------------------------------
  // Rule 1: IPTC Digital Source Type
  // --------------------------------------------------
  for (const tag of tags) {
    const keyLower = tag.key.toLowerCase();
    if (DIGITAL_SOURCE_TAG_KEYS.includes(keyLower)) {
      if (/trainedAlgorithmicMedia/i.test(tag.value)) {
        addMatch(result, 'HIGH', tag.key, tag.value, 'IPTC Digital Source Type: trainedAlgorithmicMedia');
        setGenerator(result, extractGeneratorFromTags(tags));
      }
      if (/compositeWithTrainedAlgorithmicMedia/i.test(tag.value)) {
        addMatch(result, 'HIGH', tag.key, tag.value, 'IPTC Digital Source Type: compositeWithTrainedAlgorithmicMedia');
        setGenerator(result, extractGeneratorFromTags(tags));
      }
    }
  }

  // --------------------------------------------------
  // Rule 2: C2PA capture claim (candidate for REAL verdict)
  // --------------------------------------------------
  // c2pa.created alone is NOT AI evidence: per the C2PA spec, cameras also record c2pa.created
  // (with digitalCapture) and there is no standard c2pa.captured action.
  // Only the C2PA action assertion is trusted here; plain XMP/IPTC Digital Source Type can be written unsigned.
  const hasSignedCapture = tags.some(
    (t) => t.key.toLowerCase() === 'actions digital source type' && CAPTURE_SOURCE_REGEX.test(t.value),
  );

  // --------------------------------------------------
  // Rule 3: Known AI software agent
  // --------------------------------------------------
  for (const tag of tags) {
    const keyLower = tag.key.toLowerCase();
    if (SOFTWARE_TAG_KEYS.includes(keyLower)) {
      for (const sw of AI_SOFTWARE_PATTERNS) {
        if (sw.pattern.test(tag.value)) {
          addMatch(result, 'HIGH', tag.key, tag.value, `Known AI software agent: ${sw.generator} (${tag.key})`);
          setGenerator(result, sw.generator);
        }
      }
    }
  }

  // --------------------------------------------------
  // Rule 4: Stable Diffusion parameters chunk
  // --------------------------------------------------
  // SD embeds generation params in PNG tEXt as "parameters" key.
  // We check the raw text since ExifTool may render it as a single multi-line value.
  if (SD_PARAMS_REGEX.test(exifToolText)) {
    addMatch(
      result,
      'HIGH',
      'Parameters (PNG tEXt)',
      '(SD generation parameters detected)',
      'Stable Diffusion generation parameters found in PNG metadata',
    );
    setGenerator(result, 'Stable Diffusion');
  }

  // --------------------------------------------------
  // Rule 5: C2PA/JUMBF present without an AI or capture claim (informational only)
  // --------------------------------------------------
  const hasJUMBF = hasParsedC2pa(tags) || hasUndecodedC2pa(tags);
  if (hasJUMBF && result.confidence !== 'HIGH' && !hasSignedCapture) {
    // E.g. a real photo edited in Photoshop, or an older camera manifest (Leica M11-P) without a source type.
    // Not evidence either way — defer to the model.
    result.reasons.push('C2PA provenance present but it makes no AI or camera-capture claim');
  }

  // --------------------------------------------------
  // Rule 6: AI-related XMP Creator Tool (broader check)
  // --------------------------------------------------
  if (result.confidence !== 'HIGH') {
    for (const tag of tags) {
      const keyLower = tag.key.toLowerCase();
      if (keyLower === 'creator tool' || keyLower === 'history software agent') {
        for (const sw of AI_SOFTWARE_PATTERNS) {
          if (sw.pattern.test(tag.value)) {
            addMatch(result, 'MEDIUM', tag.key, tag.value, `AI-related creator tool: ${sw.generator}`);
            setGenerator(result, sw.generator);
          }
        }
      }
    }
  }

  if (result.confidence === 'HIGH') {
    result.verdict = 'AI';
  } else if (hasSignedCapture) {
    result.verdict = 'REAL';
    result.reasons.push('C2PA content credentials declare a camera capture (digitalCapture / computationalCapture)');
  }

  return result;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * True if ExifTool decoded an embedded C2PA manifest (WAV, M4A, MP4 and images give a JUMBF/CBOR group).
 *
 * @param {{ group: string, key: string, value: string }[]} tags  Parsed ExifTool tags
 * @returns {boolean}
 */
function hasParsedC2pa(tags) {
  return tags.some((t) => ['jumbf', 'cbor'].includes(t.group.toLowerCase()));
}

/**
 * True if the file carries a C2PA manifest that ExifTool lists but does not decode: MP3 keeps it in an ID3 GEOB
 * frame (`GEOB-Mime: application/c2pa`), so only c2patool can read it.
 *
 * @param {{ group: string, key: string, value: string }[]} tags  Parsed ExifTool tags
 * @returns {boolean}
 */
function hasUndecodedC2pa(tags) {
  return tags.some((t) => t.key.toLowerCase().startsWith('geob-mime') && /^application\/c2pa\b/i.test(t.value));
}

/**
 * Renders a c2patool manifest store as ExifTool-style text (AI-relevant fields only), so analyzeAI can apply its rules
 * to C2PA data that ExifTool could not decode. Strings come from the file, so control characters are removed: a value
 * must not be able to start a fake tag line.
 *
 * @param {object | null} store  Parsed c2patool JSON
 * @returns {string}  Text block to append to the ExifTool output, or '' if the store has nothing relevant
 */
function c2paStoreToExifText(store) {
  if (!store?.manifests) return '';
  const clean = (v) =>
    String(v)
      .replace(/\p{Cc}+/gu, ' ')
      .trim();
  const lines = [];
  for (const manifest of Object.values(store.manifests)) {
    const info = Array.isArray(manifest.claim_generator_info) ? manifest.claim_generator_info[0] : null;
    if (info?.name) lines.push(`Claim Generator Info Name       : ${clean(info.name)}`);
    for (const assertion of manifest.assertions || []) {
      if (!String(assertion.label).startsWith('c2pa.actions')) continue;
      for (const a of assertion.data?.actions || []) {
        if (a.action) lines.push(`Actions Action                  : ${clean(a.action)}`);
        if (a.digitalSourceType) lines.push(`Actions Digital Source Type     : ${clean(a.digitalSourceType)}`);
        const agent = a.softwareAgent && typeof a.softwareAgent === 'object' ? a.softwareAgent.name : a.softwareAgent;
        if (agent) lines.push(`Actions Software Agent Name     : ${clean(agent)}`);
      }
    }
  }
  return lines.length ? `---- C2PA (c2patool) ----\n${lines.join('\n')}\n` : '';
}

function addMatch(result, confidence, tag, value, rule) {
  result.matches.push({ tag, value, rule, confidence });
  if (!result.reasons.includes(rule)) result.reasons.push(rule);

  // Promote confidence level (HIGH > MEDIUM > LOW)
  const rank = { LOW: 0, MEDIUM: 1, HIGH: 2 };
  if (rank[confidence] > rank[result.confidence]) {
    result.confidence = confidence;
  }

  if (confidence === 'HIGH' || confidence === 'MEDIUM') {
    result.isAI = true;
  }
}

function setGenerator(result, generator) {
  if (generator && !result.generator) {
    result.generator = generator;
  }
}

/**
 * Attempts to extract a generator name from software agent tags.
 */
function extractGeneratorFromTags(tags) {
  for (const tag of tags) {
    const keyLower = tag.key.toLowerCase();
    if (SOFTWARE_TAG_KEYS.includes(keyLower)) {
      for (const sw of AI_SOFTWARE_PATTERNS) {
        if (sw.pattern.test(tag.value)) {
          return sw.generator;
        }
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Remote C2PA manifests (e.g. Adobe Firefly stores the manifest on Adobe's server)
// ---------------------------------------------------------------------------

/**
 * Returns the remote manifest URL (XMP dcterms:provenance) if the file has no embedded C2PA data.
 *
 * @param {string} exifToolText  Raw ExifTool stdout text
 * @returns {string | null}  The provenance URL, or null if none / C2PA already embedded
 */
function findRemoteManifestUrl(exifToolText) {
  const tags = parseExifToolOutput(exifToolText);
  const hasEmbedded = tags.some((t) => t.group.toLowerCase() === 'jumbf' || t.group.toLowerCase() === 'cbor');
  if (hasEmbedded) return null;
  const provenance = tags.find((t) => t.key.toLowerCase() === 'provenance' && /^https?:\/\//i.test(t.value));
  return provenance ? provenance.value : null;
}

/**
 * Downloads a remote C2PA manifest from an allowlisted host.
 *
 * @param {string} url  Manifest URL taken from the image's XMP provenance tag
 * @returns {Promise<Buffer>}  Raw manifest bytes (application/c2pa)
 * @throws {Error} If the host is not allowed, the request fails/times out, or the body is too large
 */
async function fetchRemoteManifestBytes(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !REMOTE_MANIFEST_HOSTS.includes(parsed.hostname.toLowerCase())) {
    throw new Error(`host not in REMOTE_MANIFEST_HOSTS: ${parsed.protocol}//${parsed.hostname}`);
  }

  // redirect: 'error' so an allowlisted host cannot bounce the request to an arbitrary URL
  const response = await fetch(parsed, {
    redirect: 'error',
    signal: AbortSignal.timeout(REMOTE_MANIFEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (Number(response.headers.get('content-length')) > REMOTE_MANIFEST_MAX_BYTES) {
    throw new Error('manifest too large');
  }
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > REMOTE_MANIFEST_MAX_BYTES) throw new Error('manifest too large');
  return body;
}

/**
 * Parses raw C2PA manifest bytes with ExifTool (via stdin).
 *
 * @param {Buffer} body  Manifest bytes
 * @param {string} exiftoolCmd  ExifTool binary name/path
 * @returns {Promise<string>}  ExifTool text output of the manifest
 * @throws {Error} If ExifTool is missing or fails
 */
function parseManifestWithExiftool(body, exiftoolCmd) {
  return new Promise((resolve, reject) => {
    const child = spawn(exiftoolCmd, ['-a', '-u', '-g1', '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(stderr.trim() || `exiftool exited ${code}`));
      resolve(stdout);
    });
    child.stdin.end(body);
  });
}

/**
 * Downloads a remote C2PA manifest from an allowlisted host and parses it with ExifTool.
 *
 * @param {string} url  Manifest URL taken from the image's XMP provenance tag
 * @param {string} exiftoolCmd  ExifTool binary name/path
 * @returns {Promise<string>}  ExifTool text output of the manifest
 * @throws {Error} If the host is not allowed, the request fails/times out, the body is too large, or ExifTool fails
 */
async function fetchRemoteManifestText(url, exiftoolCmd) {
  return parseManifestWithExiftool(await fetchRemoteManifestBytes(url), exiftoolCmd);
}

// ---------------------------------------------------------------------------
// C2PA signature trust check (c2patool + official trust lists)
// ---------------------------------------------------------------------------

/**
 * Returns the path of a cached PEM file with all trust anchors, refreshing it if older than 24 h.
 * If the refresh fails but an older cache exists, the older cache is used.
 *
 * @returns {Promise<string>}  Absolute path to the trust anchors PEM file
 * @throws {Error} If the lists cannot be downloaded and no cache exists
 */
async function getTrustAnchorsFile() {
  let cacheAgeMs = Number.POSITIVE_INFINITY;
  try {
    cacheAgeMs = Date.now() - fs.statSync(TRUST_CACHE_FILE).mtimeMs;
  } catch (_err) {
    // No cache yet — expected on first run
  }
  if (cacheAgeMs < TRUST_CACHE_MAX_AGE_MS) return TRUST_CACHE_FILE;

  try {
    const parts = [];
    for (const url of C2PA_TRUST_LIST_URLS) {
      const response = await fetch(url, { signal: AbortSignal.timeout(REMOTE_MANIFEST_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      parts.push(await response.text());
    }
    fs.writeFileSync(TRUST_CACHE_FILE, parts.join('\n'), 'utf8');
    return TRUST_CACHE_FILE;
  } catch (err) {
    if (cacheAgeMs !== Number.POSITIVE_INFINITY) {
      console.warn(`C2PA trust list refresh failed, using older cache: ${err.message}`);
      return TRUST_CACHE_FILE;
    }
    throw new Error(`could not download C2PA trust lists (${err.message})`);
  }
}

/**
 * Reads and validates the image's C2PA manifest store with c2patool, checking signers against the trust lists.
 * If the trust lists are unavailable, the store is still read (validation_state will not be 'Trusted') and
 * `trustError` is set on the result.
 *
 * Only call this for embedded C2PA or with `externalManifestPath`: c2patool would otherwise fetch remote
 * manifests itself, bypassing REMOTE_MANIFEST_HOSTS.
 *
 * @param {string} filePath  Path to the image file
 * @param {string} [externalManifestPath]  Manifest file to validate against (remote manifest we downloaded)
 * @returns {Promise<object | null>}  Parsed c2patool JSON (`validation_state`, `active_manifest`, `manifests`, ...)
 *   plus optional `trustError`, or null if the image has no C2PA claim
 * @throws {Error} If c2patool is missing, fails, times out, or prints unparseable output
 */
async function readC2paStore(filePath, externalManifestPath) {
  let anchorsFile = null;
  let trustError = null;
  try {
    anchorsFile = await getTrustAnchorsFile();
  } catch (err) {
    trustError = err.message;
    console.warn(`C2PA trust lists unavailable, reading manifest without trust check: ${err.message}`);
  }

  const args = [path.resolve(filePath)];
  if (externalManifestPath) args.push('--external-manifest', path.resolve(externalManifestPath));
  // c2patool rejects absolute Windows paths for --trust_anchors ("URL scheme is not allowed"),
  // so run it from the cache directory and pass only the file name.
  if (anchorsFile) args.push('trust', '--trust_anchors', path.basename(anchorsFile));

  return new Promise((resolve, reject) => {
    const child = spawn(C2PATOOL_CMD, args, {
      cwd: anchorsFile ? path.dirname(anchorsFile) : undefined,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    // Own timer instead of spawn's `timeout` option, which keeps running if the binary fails to start
    const timer = setTimeout(() => child.kill(), C2PATOOL_TIMEOUT_MS);
    child.on('error', () => clearTimeout(timer));
    child.on('close', () => clearTimeout(timer));
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => reject(new Error(`c2patool could not run: ${err.message}`)));
    child.on('close', (code) => {
      const firstLine = (stderr || stdout).trim().split(/\r?\n/)[0];
      if (code !== 0) {
        if (/no claim found/i.test(firstLine)) return resolve(null);
        return reject(new Error(firstLine || `c2patool exited ${code}`));
      }
      try {
        const store = JSON.parse(stdout);
        if (trustError) store.trustError = trustError;
        resolve(store);
      } catch (err) {
        reject(new Error(`could not parse c2patool output: ${err.message}`));
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Human-readable provenance (result card + content credentials history)
// ---------------------------------------------------------------------------

const ACTION_LABELS = {
  'c2pa.created': 'Created',
  'c2pa.opened': 'Opened',
  'c2pa.placed': 'Placed into another image',
  'c2pa.edited': 'Edited',
  'c2pa.converted': 'Converted',
  'c2pa.transcoded': 'Re-encoded',
  'c2pa.color_adjustments': 'Colour adjusted',
  'c2pa.filtered': 'Filtered',
  'c2pa.cropped': 'Cropped',
  'c2pa.resized': 'Resized',
  'c2pa.orientation': 'Rotated',
  'c2pa.drawing': 'Drawn on',
  'c2pa.published': 'Published',
  'c2pa.repackaged': 'Repackaged',
  'c2pa.watermarked': 'Watermarked',
  'c2pa.watermarked.bound': 'Watermarked',
  'c2pa.watermarked.unbound': 'Watermarked',
};

// IPTC digital source type (last URL segment) → [label, kind]
const SOURCE_TYPES = {
  trainedAlgorithmicMedia: ['AI-generated', 'ai'],
  compositeWithTrainedAlgorithmicMedia: ['AI-edited', 'ai'],
  digitalCapture: ['Camera capture', 'capture'],
  computationalCapture: ['Camera capture (computational)', 'capture'],
  algorithmicallyEnhanced: ['Enhanced', null],
  digitalCreation: ['Made by hand in software', null],
  algorithmicMedia: ['Generated by an algorithm (non-AI)', null],
  composite: ['Composite', null],
  compositeCapture: ['Composite of captures', 'capture'],
  screenCapture: ['Screenshot', null],
  virtualRecording: ['Virtual recording', null],
};

function labelAction(action) {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  const name = String(action || 'unknown')
    .replace(/^c2pa\./, '')
    .replace(/[._]/g, ' ');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function describeManifest(manifest) {
  const sig = manifest.signature_info || {};
  const generatorInfo = Array.isArray(manifest.claim_generator_info) ? manifest.claim_generator_info[0] : null;
  const generator = generatorInfo?.name || (manifest.claim_generator || '').split(' ')[0] || null;
  const actions = [];
  let kind = null;

  for (const assertion of manifest.assertions || []) {
    if (!String(assertion.label).startsWith('c2pa.actions')) continue;
    for (const a of assertion.data?.actions || []) {
      const sourceKey = a.digitalSourceType ? String(a.digitalSourceType).split('/').pop() : null;
      const source = sourceKey ? SOURCE_TYPES[sourceKey] || [sourceKey, null] : null;
      if (source && source[1] === 'ai') kind = 'ai';
      else if (source && source[1] === 'capture' && kind !== 'ai') kind = 'capture';
      const agent = a.softwareAgent;
      actions.push({
        label: labelAction(a.action),
        source: source ? source[0] : null,
        softwareAgent: (agent && typeof agent === 'object' ? agent.name : agent) || null,
      });
    }
  }

  return {
    signer: sig.issuer || null,
    app: sig.common_name || null,
    generator,
    time: sig.time || null,
    kind,
    actions,
  };
}

/**
 * Builds the content credentials history from a c2patool manifest store, oldest step first, by following the active
 * manifest's parent ingredients.
 *
 * @param {object | null} store  Parsed c2patool JSON
 * @returns {{ signer: string|null, app: string|null, generator: string|null, time: string|null,
 *   kind: 'ai'|'capture'|null, actions: { label: string, source: string|null, softwareAgent: string|null }[] }[]}
 */
function buildHistory(store) {
  if (!store?.manifests) return [];
  const steps = [];
  const seen = new Set();
  let id = store.active_manifest;

  while (id && store.manifests[id] && !seen.has(id)) {
    seen.add(id);
    const manifest = store.manifests[id];
    steps.push(describeManifest(manifest));
    const ingredients = (manifest.ingredients || []).filter((i) => i.active_manifest);
    // Prefer the parent; older Adobe manifests link the original as componentOf
    const parent = ingredients.find((i) => i.relationship === 'parentOf') || ingredients[0];
    id = parent ? parent.active_manifest : null;
  }

  return steps.reverse();
}

function findTag(tags, key) {
  const tag = tags.find((t) => t.key.toLowerCase() === key);
  return tag ? tag.value : null;
}

/**
 * Builds the plain-language result card for the popup/CLI.
 *
 * @param {ReturnType<typeof analyzeAI>} ai  Analysis result (after the REAL trust check)
 * @param {{ group: string, key: string, value: string }[]} tags  Parsed ExifTool tags
 * @param {object | null} store  Parsed c2patool JSON, or null if none
 * @param {ReturnType<typeof buildHistory>} history  Content credentials history
 * @param {string | null} [c2paError]  Why the C2PA data could not be read, if it couldn't
 * @returns {{ summary: string, facts: { tool?: string, signedBy?: string, date?: string, camera?: string } }}
 */
function describeResult(ai, tags, store, history, c2paError) {
  const trusted = Boolean(store && store.validation_state === 'Trusted');
  const latest = history.length ? history[history.length - 1] : null;
  const first = history.length ? history[0] : null;

  const aiAction = history.flatMap((s) => (s.kind === 'ai' ? s.actions : [])).find((a) => a.softwareAgent);
  const agent = aiAction ? aiAction.softwareAgent : null;
  // Prefer the credential's own name ("Adobe Firefly Image 5"), but an identifier like "gpt-image" reads better
  // next to the generator we recognised ("ChatGPT / OpenAI (gpt-image)").
  let tool = agent || ai.generator || null;
  if (agent && ai.generator && !/\s/.test(agent)) tool = `${ai.generator} (${agent})`;

  const make = findTag(tags, 'make');
  const model = findTag(tags, 'camera model name') || findTag(tags, 'model');
  let camera = null;
  if (model) camera = make && !model.toLowerCase().startsWith(make.toLowerCase()) ? `${make} ${model}` : model;
  else if (make) camera = make;

  const signedBy = latest?.signer ? latest.signer : null;
  const date = first?.time || latest?.time || null;

  const facts = {};
  if (tool && ai.verdict === 'AI') facts.tool = tool;
  if (signedBy) facts.signedBy = trusted ? `${signedBy} (verified)` : `${signedBy} (not on a trust list)`;
  if (date) facts.date = date;
  if (camera) facts.camera = camera;

  let summary;
  if (ai.verdict === 'AI') {
    summary = tool ? `Made with ${tool}` : 'AI-generated';
    summary += trusted && signedBy ? ` — signed by ${signedBy}` : ' — according to its metadata';
    if (!summary.endsWith('.')) summary += '.';
  } else if (ai.verdict === 'REAL') {
    const device = camera || history.find((s) => s.kind === 'capture')?.app || 'a camera';
    summary = `Taken on ${device} — camera signature verified${signedBy ? ` (${signedBy})` : ''}.`;
  } else if (ai.metadataStripped && !store) {
    summary = 'No metadata to check — it may have been re-saved or shared through an app that strips it.';
  } else if (c2paError) {
    summary = 'Has content credentials, but they could not be verified right now.';
  } else if (store && !trusted) {
    summary = "Has content credentials, but the signer isn't on a trust list.";
  } else if (store) {
    summary = "Has trusted content credentials, but they don't say whether it's AI-generated or a camera photo.";
  } else {
    summary = 'No proof either way in its metadata.';
  }

  return { summary, facts };
}

/**
 * Analyzes ExifTool output, first appending the remote C2PA manifest if the file points to one.
 * Network/remote failures are logged and reported as a reason; analysis continues on local metadata.
 * C2PA data (embedded, or a remote manifest we downloaded) is read once with c2patool: a REAL verdict is kept only if
 * the signature is trusted (otherwise it becomes UNKNOWN), and the same data builds the plain-language provenance.
 *
 * @param {string} exifToolText  Raw ExifTool stdout text of the image
 * @param {string} exiftoolCmd  ExifTool binary name/path
 * @param {string} [filePath]  Path to the image file, required for c2patool (signature check, history)
 * @returns {Promise<{
 *   metadata: string,
 *   ai: ReturnType<typeof analyzeAI>,
 *   provenance: ReturnType<typeof describeResult> & { history: ReturnType<typeof buildHistory>,
 *     validationState: string | null }
 * }>}  Combined metadata text, analysis, and human-readable provenance
 */
async function analyzeWithRemoteManifest(exifToolText, exiftoolCmd, filePath) {
  let metadata = exifToolText;
  let remoteError = null;
  let remoteBytes = null;
  const remoteUrl = findRemoteManifestUrl(exifToolText);
  const exifTags = parseExifToolOutput(exifToolText);
  const undecodedC2pa = hasUndecodedC2pa(exifTags);
  const hasEmbedded = hasParsedC2pa(exifTags) || undecodedC2pa;

  if (remoteUrl) {
    try {
      remoteBytes = await fetchRemoteManifestBytes(remoteUrl);
      const remoteText = await parseManifestWithExiftool(remoteBytes, exiftoolCmd);
      metadata += `---- Remote C2PA Manifest ----\nSource URL                      : ${remoteUrl}\n${remoteText}`;
    } catch (err) {
      remoteError = err.message;
      console.warn(`Remote C2PA manifest check failed for ${remoteUrl}: ${err.message}`);
    }
  }

  // Run c2patool only on embedded C2PA or a manifest we downloaded ourselves from an allowlisted host —
  // left alone, c2patool would fetch any remote manifest URL itself.
  let store = null;
  let c2paError = remoteUrl && !remoteBytes ? remoteError : null;
  if (filePath && (hasEmbedded || remoteBytes)) {
    let tempManifest = null;
    try {
      if (!hasEmbedded) {
        tempManifest = path.join(os.tmpdir(), `c2pa-remote-${process.pid}-${Date.now()}.c2pa`);
        fs.writeFileSync(tempManifest, remoteBytes);
      }
      store = await readC2paStore(filePath, tempManifest);
    } catch (err) {
      c2paError = err.message;
      console.warn(`C2PA manifest could not be read: ${err.message}`);
    } finally {
      if (tempManifest) {
        try {
          fs.unlinkSync(tempManifest);
        } catch (err) {
          console.warn(`Could not delete temp manifest ${tempManifest}: ${err.message}`);
        }
      }
    }
  }

  // MP3: ExifTool does not decode the manifest, so the rules read c2patool's view of it instead.
  if (undecodedC2pa) metadata += c2paStoreToExifText(store);

  const ai = analyzeAI(metadata);
  if (remoteError) ai.reasons.push(`Remote C2PA manifest could not be checked (${remoteError})`);

  if (ai.verdict === 'REAL') {
    let downgradeReason = null;
    if (!filePath) downgradeReason = 'C2PA signature could not be verified (no image file path given)';
    else if (c2paError) downgradeReason = `C2PA signature could not be verified (${c2paError})`;
    else if (!store) downgradeReason = 'C2PA signature could not be verified (c2patool found no claim)';
    else if (store.trustError) downgradeReason = `C2PA signature could not be verified (${store.trustError})`;
    else if (store.validation_state !== 'Trusted') {
      downgradeReason = `C2PA signer is not on a trust list (validation state: ${store.validation_state}) — capture claim not trusted`;
    } else {
      ai.reasons.push('C2PA signature verified against official trust lists (signer trusted)');
    }
    if (downgradeReason) {
      ai.verdict = 'UNKNOWN';
      ai.reasons.push(downgradeReason);
    }
  }

  const history = buildHistory(store);
  const card = describeResult(
    ai,
    parseExifToolOutput(metadata),
    store,
    history,
    c2paError || store?.trustError || null,
  );
  const provenance = { ...card, history, validationState: store ? store.validation_state || null : null };
  return { metadata, ai, provenance };
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  EXIFTOOL_CMD,
  analyzeAI,
  parseExifToolOutput,
  findRemoteManifestUrl,
  fetchRemoteManifestBytes,
  fetchRemoteManifestText,
  readC2paStore,
  buildHistory,
  describeResult,
  analyzeWithRemoteManifest,
};
