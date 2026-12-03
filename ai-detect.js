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

// C2PA signature trust check for REAL verdicts (see spec.md)
const C2PATOOL_CMD = process.env.C2PATOOL_CMD || (process.platform === 'win32' ? 'c2patool.exe' : 'c2patool');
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

// Remote C2PA manifest fetching (see spec.md). Hosts are allowlisted because the URL comes from untrusted file metadata.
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
  const hasJUMBF = tags.some((t) => t.group.toLowerCase() === 'jumbf' || t.group.toLowerCase() === 'cbor');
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
 * Downloads a remote C2PA manifest from an allowlisted host and parses it with ExifTool (via stdin).
 *
 * @param {string} url  Manifest URL taken from the image's XMP provenance tag
 * @param {string} exiftoolCmd  ExifTool binary name/path
 * @returns {Promise<string>}  ExifTool text output of the manifest
 * @throws {Error} If the host is not allowed, the request fails/times out, the body is too large, or ExifTool fails
 */
async function fetchRemoteManifestText(url, exiftoolCmd) {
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
 * Verifies the image's embedded C2PA signature against the trust lists using c2patool.
 *
 * @param {string} filePath  Path to the image file
 * @returns {Promise<string>}  c2patool validation_state ('Trusted', 'Valid', 'Invalid', ...)
 * @throws {Error} If the trust lists are unavailable, or c2patool is missing, fails, or times out
 */
async function verifyC2paSignature(filePath) {
  const anchorsFile = await getTrustAnchorsFile();

  return new Promise((resolve, reject) => {
    // c2patool rejects absolute Windows paths for --trust_anchors ("URL scheme is not allowed"),
    // so run it from the cache directory and pass only the file name.
    const child = spawn(
      C2PATOOL_CMD,
      [path.resolve(filePath), 'trust', '--trust_anchors', path.basename(anchorsFile)],
      { cwd: path.dirname(anchorsFile), stdio: ['ignore', 'pipe', 'pipe'], timeout: C2PATOOL_TIMEOUT_MS },
    );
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
      if (code !== 0)
        return reject(new Error((stderr || stdout).trim().split(/\r?\n/)[0] || `c2patool exited ${code}`));
      try {
        resolve(JSON.parse(stdout).validation_state || 'Unknown');
      } catch (err) {
        reject(new Error(`could not parse c2patool output: ${err.message}`));
      }
    });
  });
}

/**
 * Analyzes ExifTool output, first appending the remote C2PA manifest if the file points to one.
 * Network/remote failures are logged and reported as a reason; analysis continues on local metadata.
 * A REAL verdict is kept only if the C2PA signature is trusted (c2patool + trust lists); otherwise it becomes UNKNOWN.
 *
 * @param {string} exifToolText  Raw ExifTool stdout text of the image
 * @param {string} exiftoolCmd  ExifTool binary name/path
 * @param {string} [filePath]  Path to the image file, required to verify a REAL verdict's signature
 * @returns {Promise<{ metadata: string, ai: ReturnType<typeof analyzeAI> }>}  Combined metadata text and analysis
 */
async function analyzeWithRemoteManifest(exifToolText, exiftoolCmd, filePath) {
  let metadata = exifToolText;
  let remoteError = null;
  const remoteUrl = findRemoteManifestUrl(exifToolText);

  if (remoteUrl) {
    try {
      const remoteText = await fetchRemoteManifestText(remoteUrl, exiftoolCmd);
      metadata += `---- Remote C2PA Manifest ----\nSource URL                      : ${remoteUrl}\n${remoteText}`;
    } catch (err) {
      remoteError = err.message;
      console.warn(`Remote C2PA manifest check failed for ${remoteUrl}: ${err.message}`);
    }
  }

  const ai = analyzeAI(metadata);
  if (remoteError) ai.reasons.push(`Remote C2PA manifest could not be checked (${remoteError})`);

  if (ai.verdict === 'REAL') {
    let downgradeReason = null;
    try {
      if (!filePath) throw new Error('no image file path given');
      const state = await verifyC2paSignature(filePath);
      if (state === 'Trusted') {
        ai.reasons.push('C2PA signature verified against official trust lists (signer trusted)');
      } else {
        downgradeReason = `C2PA signer is not on a trust list (validation state: ${state}) — capture claim not trusted`;
      }
    } catch (err) {
      console.warn(`C2PA signature verification failed: ${err.message}`);
      downgradeReason = `C2PA signature could not be verified (${err.message})`;
    }
    if (downgradeReason) {
      ai.verdict = 'UNKNOWN';
      ai.reasons.push(downgradeReason);
    }
  }

  return { metadata, ai };
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  analyzeAI,
  parseExifToolOutput,
  findRemoteManifestUrl,
  fetchRemoteManifestText,
  verifyC2paSignature,
  analyzeWithRemoteManifest,
};
