// Side panel UI: pick / drop / right-click an image or audio file → analyze on the local backend → show verdict,
// result card, content credentials history, details and searchable raw metadata.

const SERVER_URL = 'http://localhost:3000';
// Same limit as the backend's upload limit (server.js); checked here so a big audio file gets a clear message
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const fileInput = document.getElementById('fileInput');
const dropZone = document.getElementById('dropZone');
const extractButton = document.getElementById('extractButton');
const downloadButton = document.getElementById('downloadButton');
const status = document.getElementById('status');
const metadataOutput = document.getElementById('metadataOutput');
const rawMetadata = document.getElementById('rawMetadata');
const metadataSearch = document.getElementById('metadataSearch');
const copyButton = document.getElementById('copyButton');
const previews = {
  image: document.getElementById('preview'),
  audio: document.getElementById('audioPreview'),
  video: document.getElementById('videoPreview'),
};
const fileNameLabel = document.getElementById('fileName');
const resultCard = document.getElementById('resultCard');
const resultSummary = document.getElementById('resultSummary');
const resultFacts = document.getElementById('resultFacts');
const historySection = document.getElementById('historySection');
const historyList = document.getElementById('historyList');
const detailsSection = document.getElementById('detailsSection');
const aiDetails = document.getElementById('aiDetails');

let currentFile = null;
let currentKind = 'image';
let extractedText = '';
let currentFileName = 'metadata';
let previewUrl = null;
let busy = false;

/**
 * Probes the backend server status with a timeout.
 * @returns {Promise<boolean>} True if server is online, false otherwise.
 */
async function checkServerOnline() {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetch(`${SERVER_URL}/`, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return response.ok;
  } catch (_err) {
    clearTimeout(timeoutId);
    return false;
  }
}

function setStatus(text, kind) {
  status.textContent = text;
  status.className = kind ? `status status-${kind}` : 'status';
}

function setBusy(isBusy) {
  busy = isBusy;
  extractButton.disabled = isBusy || !currentFile;
  fileInput.disabled = isBusy;
  dropZone.classList.toggle('is-busy', isBusy);
}

function resetResults() {
  extractedText = '';
  metadataOutput.textContent = '';
  metadataSearch.value = '';
  rawMetadata.hidden = true;
  rawMetadata.open = false;
  resultCard.hidden = true;
  resultSummary.textContent = '';
  resultFacts.replaceChildren();
  historySection.hidden = true;
  historyList.replaceChildren();
  detailsSection.hidden = true;
  detailsSection.open = false;
  aiDetails.replaceChildren();
  downloadButton.disabled = true;
}

/**
 * Makes `file` the current file, shows its preview and analyzes it right away.
 * @param {File | null} file  Image, audio or video file to analyze, or null to clear
 * @returns {Promise<void>}
 */
async function selectFile(file) {
  resetResults();
  currentFile = file;

  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = file ? URL.createObjectURL(file) : null;
  currentKind = file ? MediaTypes.mediaKind(file.type, file.name) : 'image';
  for (const [kind, element] of Object.entries(previews)) {
    element.hidden = !file || kind !== currentKind;
    if (element.hidden) element.removeAttribute('src');
  }
  if (file) previews[currentKind].src = previewUrl;
  fileNameLabel.textContent = file ? file.name : 'No file chosen';
  extractButton.disabled = !file;

  if (!file) {
    setStatus('No file selected.');
    return;
  }
  currentFileName = file.name.replace(/\.[^/.]+$/, '') || 'metadata';
  await analyze();
}

/**
 * Sends the current file to the backend and renders the result.
 * @returns {Promise<void>}
 */
async function analyze() {
  if (!currentFile || busy) return;
  resetResults();
  if (currentFile.size > MAX_UPLOAD_BYTES) {
    setStatus(`File is larger than the ${MAX_UPLOAD_BYTES / 1024 / 1024} MB limit — it can't be checked here.`, 'high');
    return;
  }
  setBusy(true);
  setStatus('Checking backend server…', 'loading');

  try {
    if (!(await checkServerOnline())) {
      setStatus("⚠️ Backend server is offline. Start it with 'node server.js', then click Analyze again.", 'high');
      return;
    }

    setStatus('Analyzing… the first check can take a few seconds.', 'loading');
    const formData = new FormData();
    formData.append('image', currentFile, currentFile.name);
    const response = await fetch(`${SERVER_URL}/extract`, { method: 'POST', body: formData });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Server returned ${response.status}`);
    }
    renderResult(await response.json());
  } catch (error) {
    resetResults();
    setStatus(`Analysis failed: ${error.message}`, 'high');
    console.error(error);
  } finally {
    setBusy(false);
  }
}

function formatDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderResult(data) {
  const ai = data.ai || {};
  const provenance = data.provenance || { summary: '', facts: {}, history: [] };

  if (ai.verdict === 'AI') {
    setStatus(`⚠️ AI Generated${ai.generator ? ` — ${ai.generator}` : ''}`, 'high');
  } else if (ai.verdict === 'REAL') {
    setStatus(currentKind === 'image' ? '✅ Verified camera capture' : '✅ Verified recording', 'low');
  } else {
    setStatus('❔ No metadata proof — needs model', 'unknown');
  }

  // Result card
  resultSummary.textContent = provenance.summary || '';
  const factLabels = { tool: 'Made with', camera: 'Camera', signedBy: 'Signed by', date: 'Created' };
  for (const [key, label] of Object.entries(factLabels)) {
    const value = provenance.facts?.[key];
    if (!value) continue;
    resultFacts.append(el('dt', '', label), el('dd', '', key === 'date' ? formatDate(value) : value));
  }
  resultCard.hidden = !provenance.summary;

  // Content credentials history (oldest first)
  for (const step of provenance.history || []) {
    const item = el('li', `history-step${step.kind ? ` history-${step.kind}` : ''}`);
    const head = el('div', 'history-head');
    head.append(el('span', 'history-app', step.app || step.generator || 'Unknown app'));
    if (step.kind === 'ai') head.append(el('span', 'badge badge-ai', 'AI'));
    if (step.kind === 'capture') head.append(el('span', 'badge badge-capture', 'Camera'));
    item.append(head);
    const meta = [step.signer ? `Signed by ${step.signer}` : 'Unsigned', step.time ? formatDate(step.time) : null];
    item.append(el('div', 'history-meta', meta.filter(Boolean).join(' · ')));
    const actions = (step.actions || []).map((a) => (a.source ? `${a.label} (${a.source})` : a.label));
    item.append(el('div', 'history-actions', actions.length ? actions.join(', ') : 'No actions recorded'));
    historyList.append(item);
  }
  historySection.hidden = !provenance.history?.length;

  // Technical reasons
  if (ai.reasons?.length) {
    const list = el('ul');
    for (const reason of ai.reasons) list.append(el('li', '', reason));
    aiDetails.append(list);
    detailsSection.hidden = false;
  }

  extractedText = data.metadata || '';
  metadataOutput.textContent = extractedText || 'No metadata returned.';
  rawMetadata.hidden = false;
  downloadButton.disabled = !extractedText;
}

/**
 * Reads a blob: URL inside the page that created it (blob URLs only work there, e.g. ChatGPT's generated images)
 * and returns it as a data: URL.
 * @param {number} tabId  Tab the media is in
 * @param {number} frameId  Frame the media is in
 * @param {string} blobUrl  blob: URL of the image, audio or video
 * @returns {Promise<string>}  data: URL with the file bytes
 * @throws {Error} If the script can't run in the page or the blob can't be read
 */
async function readBlobInPage(tabId, frameId, blobUrl) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: async (url) => {
      const blob = await (await fetch(url)).blob();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    },
    args: [blobUrl],
  });
  if (!injection || typeof injection.result !== 'string') throw new Error('the page did not return the file');
  return injection.result;
}

/**
 * Downloads an image, audio or video URL (from a right-click or a drop) into a File.
 * @param {string} url  http(s), data: or blob: URL of the file
 * @param {{ tabId?: number|null, frameId?: number, pageUrl?: string|null }} [source]  Where a right-clicked file
 *   came from; required for blob: URLs
 * @returns {Promise<File>}
 * @throws {Error} If the URL type is unsupported or the download fails
 */
async function fetchImageAsFile(url, source = {}) {
  const scheme = url.split(':')[0].toLowerCase();
  let fetchUrl = url;
  if (scheme === 'blob') {
    if (source.tabId === null || source.tabId === undefined) {
      throw new Error("can't read blob: files dropped from a page — right-click the file instead");
    }
    try {
      fetchUrl = await readBlobInPage(source.tabId, source.frameId || 0, url);
    } catch (err) {
      // Streaming sites (YouTube, Instagram) play from a MediaSource blob that has no file behind it
      throw new Error(`${err.message} — if the site streams it, download the file and drop it here`);
    }
  } else if (!['http', 'https', 'data'].includes(scheme)) {
    throw new Error(`can't download ${scheme}: files — save the file and choose it instead`);
  }
  const response = await fetch(fetchUrl, { credentials: 'include' });
  if (!response.ok) throw new Error(`download failed (HTTP ${response.status})`);
  const blob = await response.blob();
  const kind = MediaTypes.mediaKind(blob.type);
  let name = `web-${kind}`;
  if (scheme === 'blob' && source.pageUrl) {
    name = `${new URL(source.pageUrl).hostname.replace(/^www\./, '')}-${kind}`;
  } else if (scheme === 'http' || scheme === 'https') {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    if (last) name = last;
  }
  const extension = MediaTypes.extensionForMime(blob.type);
  if (!/\.[a-z0-9]{2,5}$/i.test(name) && extension) name += `.${extension}`;
  return new File([blob], name, { type: blob.type });
}

async function analyzeUrl(url, source) {
  resetResults();
  setStatus('Downloading file…', 'loading');
  try {
    await selectFile(await fetchImageAsFile(url, source));
  } catch (error) {
    setStatus(`Could not load that file: ${error.message}`, 'high');
    console.error(error);
  }
}

// --- Inputs: file picker, drag and drop, right-click (via background.js) ---

fileInput.addEventListener('change', () => {
  selectFile(fileInput.files[0] || null);
});

extractButton.addEventListener('click', () => {
  analyze();
});

dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  dropZone.classList.add('is-dragover');
});

dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('is-dragover');
});

dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dropZone.classList.remove('is-dragover');
  if (busy) return;
  const file = event.dataTransfer.files[0];
  if (file) {
    selectFile(file);
    return;
  }
  const url = (event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain'))
    .split(/\r?\n/)
    .find((line) => line && !line.startsWith('#'));
  if (url) analyzeUrl(url.trim());
});

let lastPendingAt = 0;
async function handlePendingImage(pending) {
  if (!pending?.srcUrl || pending.requestedAt <= lastPendingAt) return;
  lastPendingAt = pending.requestedAt;
  await chrome.storage.session.remove('pendingImage');
  await analyzeUrl(pending.srcUrl, pending);
}

if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session) {
  chrome.storage.session
    .get('pendingImage')
    .then(({ pendingImage }) => handlePendingImage(pendingImage))
    .catch((err) => console.error('Could not read pending image:', err));
  chrome.storage.session.onChanged.addListener((changes) => {
    if (changes.pendingImage) handlePendingImage(changes.pendingImage.newValue);
  });
}

// --- Raw metadata: search and copy ---

metadataSearch.addEventListener('input', () => {
  const query = metadataSearch.value.trim().toLowerCase();
  if (!query) {
    metadataOutput.textContent = extractedText;
    return;
  }
  const out = [];
  let header = null;
  for (const line of extractedText.split(/\r?\n/)) {
    if (/^-{4}\s.+\s-{4}$/.test(line)) {
      header = line;
      continue;
    }
    if (!line.toLowerCase().includes(query)) continue;
    if (header) {
      out.push(header);
      header = null;
    }
    out.push(line);
  }
  metadataOutput.textContent = out.length ? out.join('\n') : 'No matching tags.';
});

copyButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(extractedText);
    copyButton.textContent = 'Copied ✓';
  } catch (error) {
    copyButton.textContent = 'Copy failed';
    console.error('Copy failed:', error);
  }
  setTimeout(() => {
    copyButton.textContent = 'Copy';
  }, 1500);
});

downloadButton.addEventListener('click', () => {
  if (!extractedText) {
    setStatus('No metadata available to download.');
    return;
  }

  const blob = new Blob([extractedText], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${currentFileName}.exiftool.txt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
});
