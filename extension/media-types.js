// File-type helpers for the side panel. Plain script in the browser (defines `MediaTypes`), CommonJS module in tests.

const MediaTypes = (() => {
  // c2patool and the backend detect some formats only by file extension, and `audio/mpeg` is not an extension
  const EXTENSION_BY_MIME = {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/wave': 'wav',
    'audio/vnd.wave': 'wav',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/m4a': 'm4a',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
  };
  const KIND_BY_EXTENSION = { mp3: 'audio', wav: 'audio', m4a: 'audio', mp4: 'video', mov: 'video' };

  /**
   * Says what kind of media a file is, from its MIME type or, when the browser gave none, its file name.
   *
   * @param {string} mimeType  MIME type, possibly empty (e.g. `audio/mpeg`)
   * @param {string} [fileName]  File name, used only when the MIME type is empty or unknown
   * @returns {'image' | 'audio' | 'video'}  Defaults to `image` for anything else
   */
  function mediaKind(mimeType, fileName = '') {
    const prefix = String(mimeType || '')
      .split('/')[0]
      .toLowerCase();
    if (prefix === 'image' || prefix === 'audio' || prefix === 'video') return prefix;
    const ext = (fileName.match(/\.([a-z0-9]{2,5})$/i) || [])[1];
    return (ext && KIND_BY_EXTENSION[ext.toLowerCase()]) || 'image';
  }

  /**
   * Picks a file extension for a downloaded blob that has none in its URL.
   *
   * @param {string} mimeType  MIME type of the blob
   * @returns {string | null}  Extension without the dot (`mp3`, `png`), or null if the type is unknown
   */
  function extensionForMime(mimeType) {
    const type = String(mimeType || '').toLowerCase();
    if (EXTENSION_BY_MIME[type]) return EXTENSION_BY_MIME[type];
    if (type.startsWith('image/')) return type.split('/')[1].split('+')[0] || null;
    return null;
  }

  return { mediaKind, extensionForMime };
})();

if (typeof module !== 'undefined') module.exports = MediaTypes;
