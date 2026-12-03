const express = require('express');
const multer = require('multer');
const cors = require('cors');
const { spawn } = require('child_process');
const fs = require('fs');
const { analyzeWithRemoteManifest } = require('./ai-detect');
const path = require('path');
const crypto = require('node:crypto');

const UPLOAD_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
app.use(cors());

// Keep the original extension on the random temp name: c2patool detects some formats (e.g. PNG) only by extension.
// Only a short alphanumeric extension is kept, so the client can't influence the path.
const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    cb(null, `${crypto.randomUUID()}${/^\.[a-z0-9]{1,5}$/.test(ext) ? ext : ''}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } }); // 50MB limit

app.post('/extract', upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const filePath = req.file.path;
  const exiftoolCmd = process.platform === 'win32' ? 'exiftool.exe' : 'exiftool';
  // --System:all: omit the temp upload's name/path/timestamps (they describe the server copy, not the image)
  const args = ['-a', '-u', '-g1', '--System:all', filePath];

  const child = spawn(exiftoolCmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';

  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  child.on('close', async (code) => {
    // The upload is deleted only after analysis: c2patool needs the file (signature check, history).
    try {
      if (code !== 0) return res.status(500).json({ error: stderr || `exiftool exited ${code}` });
      const { metadata, ai, provenance } = await analyzeWithRemoteManifest(stdout, exiftoolCmd, filePath);
      res.json({ metadata, ai, provenance });
    } finally {
      try {
        fs.unlinkSync(filePath);
      } catch (_e) {}
    }
  });

  child.on('error', (err) => {
    try {
      fs.unlinkSync(filePath);
    } catch (_e) {}
    res.status(500).json({ error: err.message });
  });
});

app.get('/', (req, res) => res.send('ExifTool backend running'));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`ExifTool backend listening on ${port}`));
