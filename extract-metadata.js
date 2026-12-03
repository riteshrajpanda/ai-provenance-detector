#!/usr/bin/env node
const { spawn } = require('child_process');
const { basename, dirname, extname, join } = require('path');
const { writeFileSync } = require('fs');
const { analyzeWithRemoteManifest } = require('./ai-detect');

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
  console.log(`Usage: node extract-metadata.js [options] <image-file>...

Options:
  -o, --output <path>   Write metadata to this output file or directory
  -h, --help            Show this help text

Examples:
  node extract-metadata.js "C:\\Users\\Lenovo\\Pictures\\photo.jpg"
  node extract-metadata.js -o "photo.exiftool.txt" "photo.jpg"
  node extract-metadata.js -o ./output "photo.jpg" "other.png"
`);
  process.exit(0);
}

let outputPath = null;
const files = [];
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '-o' || arg === '--output') {
    outputPath = args[i + 1];
    if (!outputPath) {
      console.error('Error: missing path after -o / --output.');
      process.exit(1);
    }
    i += 1;
    continue;
  }
  files.push(arg);
}

if (files.length === 0) {
  console.error('Error: no image file specified.');
  process.exit(1);
}

const exiftoolCmd = process.platform === 'win32' ? 'exiftool.exe' : 'exiftool';

function runExiftool(filePath) {
  return new Promise((resolve, reject) => {
    const child = spawn(exiftoolCmd, ['-a', '-u', '-g1', filePath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `ExifTool failed with exit code ${code}`));
      }
      resolve(stdout);
    });

    child.on('error', (error) => {
      reject(error);
    });
  });
}

async function run() {
  for (const filePath of files) {
    try {
      const fileName = basename(filePath, extname(filePath));
      const defaultOutput = outputPath
        ? outputPath.endsWith('.txt') || outputPath.endsWith('.exiftool.txt')
          ? outputPath
          : join(outputPath, `${fileName}.exiftool.txt`)
        : join(dirname(filePath), `${fileName}.exiftool.txt`);

      const normalizedOutput =
        outputPath && files.length === 1 && !outputPath.endsWith('.txt') && !outputPath.endsWith('.exiftool.txt')
          ? join(outputPath, `${fileName}.exiftool.txt`)
          : defaultOutput;

      console.log(`Extracting metadata from: ${filePath}`);
      // AI detection analysis (includes remote C2PA manifest when the file points to one)
      const {
        metadata: metadataText,
        ai,
        provenance,
      } = await analyzeWithRemoteManifest(await runExiftool(filePath), exiftoolCmd, filePath);
      writeFileSync(normalizedOutput, metadataText, 'utf8');
      console.log(`Written metadata to: ${normalizedOutput}`);

      console.log('');
      if (ai.verdict === 'AI') {
        console.log(`AI Detection: AI GENERATED`);
        if (ai.generator) console.log(`Generator:    ${ai.generator}`);
      } else if (ai.verdict === 'REAL') {
        console.log(`AI Detection: VERIFIED CAMERA CAPTURE`);
      } else {
        console.log(`AI Detection: NO METADATA PROOF (needs model)`);
      }
      console.log(provenance.summary);
      ai.reasons.forEach((r) => {
        console.log(`  - ${r}`);
      });
      if (provenance.history.length) {
        console.log('Content credentials history:');
        provenance.history.forEach((step, i) => {
          const actions = step.actions.map((a) => (a.source ? `${a.label} (${a.source})` : a.label)).join(', ');
          console.log(
            `  ${i + 1}. ${step.time || 'no date'} · ${step.app || step.generator || 'unknown'}` +
              ` · ${step.signer || 'unsigned'}${actions ? ` · ${actions}` : ''}`,
          );
        });
      }
    } catch (error) {
      if (error.code === 'ENOENT') {
        console.error('ExifTool binary not found. Install ExifTool and ensure it is on your PATH.');
      } else {
        console.error(`Error processing ${filePath}: ${error.message}`);
      }
      process.exit(1);
    }
  }
}

run();
