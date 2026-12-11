'use strict';
const express = require('express');
const multer = require('multer');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const PORT = process.env.PORT || 3000;
const SOFFICE = process.env.SOFFICE_PATH || 'soffice';
const MAX_BYTES = 10 * 1024 * 1024;            // 10 MB upload limit
const TTL_MS = 10 * 60 * 1000;                 // delete files after 10 minutes
const MAX_JOBS = Number(process.env.MAX_CONCURRENT || 2);
const CONVERT_TIMEOUT_MS = 60 * 1000;
const WORK_DIR = path.join(os.tmpdir(), 'w2p');
fs.mkdirSync(WORK_DIR, { recursive: true });

// Magic bytes: .docx is a ZIP file, .doc is an OLE2 compound file.
const SIGNATURES = {
  '.docx': Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  '.doc': Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const jobs = new Map(); // id -> { pdfPath, name }
let active = 0;

const httpError = (status, message) => Object.assign(new Error(message), { status });

const storage = multer.diskStorage({
  destination: WORK_DIR,
  // Random filename: the user's filename is never used on disk.
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, crypto.randomUUID() + ext);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!SIGNATURES[ext]) return cb(httpError(400, 'Only .doc and .docx files are allowed.'));
    cb(null, true);
  },
});

async function hasValidSignature(filePath, ext) {
  const sig = SIGNATURES[ext];
  const fh = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(sig.length);
    await fh.read(buf, 0, sig.length, 0);
    return buf.equals(sig);
  } finally {
    await fh.close();
  }
}

function convertToPdf(inputPath) {
  const profileDir = path.join(WORK_DIR, 'lo-' + crypto.randomUUID()); // isolated LibreOffice profile per job
  const args = [
    '--headless', '--norestore', '--nolockcheck', '--nodefault', '--nofirststartwizard',
    `-env:UserInstallation=file://${profileDir}`,
    '--convert-to', 'pdf',
    '--outdir', WORK_DIR,
    inputPath,
  ];
  return new Promise((resolve, reject) => {
    execFile(SOFFICE, args, { timeout: CONVERT_TIMEOUT_MS, killSignal: 'SIGKILL' }, (err) => {
      fsp.rm(profileDir, { recursive: true, force: true }).catch(() => {});
      if (err) return reject(err);
      resolve(inputPath.replace(/\.(docx?|DOCX?)$/, '') + '.pdf');
    });
  });
}

function removeJob(id) {
  const job = jobs.get(id);
  jobs.delete(id);
  if (job) fsp.rm(job.pdfPath, { force: true }).catch(() => {});
}

// Safety net: sweep anything older than the TTL (covers server restarts and crashes).
setInterval(async () => {
  try {
    const now = Date.now();
    for (const name of await fsp.readdir(WORK_DIR)) {
      const p = path.join(WORK_DIR, name);
      const st = await fsp.stat(p).catch(() => null);
      if (st && now - st.mtimeMs > TTL_MS) await fsp.rm(p, { recursive: true, force: true });
    }
  } catch (_) { /* ignore */ }
}, 60 * 1000).unref();

const app = express();
app.set('trust proxy', 1); // Render and Railway sit behind one proxy
app.disable('x-powered-by');
app.use(helmet());         // default CSP. Loosen it when you add AdSense (see README).

const convertLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many conversions. Please try again in a few minutes.' },
});

app.post('/api/convert', convertLimiter, (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      return res.status(tooBig ? 413 : err.status || 400).json({
        error: tooBig ? 'File is larger than 10 MB.' : err.status ? err.message : 'Upload failed.',
      });
    }
    const file = req.file;
    if (!file) return res.status(400).json({ error: 'No file received.' });

    const ext = path.extname(file.filename);
    const id = path.basename(file.filename, ext);
    try {
      if (!(await hasValidSignature(file.path, ext))) {
        throw httpError(400, 'This file is not a valid Word document.');
      }
      if (active >= MAX_JOBS) throw httpError(503, 'Server is busy. Please try again in a minute.');

      active++;
      let pdfPath;
      try {
        pdfPath = await convertToPdf(file.path);
      } finally {
        active--;
      }
      await fsp.access(pdfPath);

      const base = path.parse(file.originalname).name.replace(/[^\w\-. ()]/g, '_').slice(0, 80) || 'document';
      jobs.set(id, { pdfPath, name: base + '.pdf' });
      setTimeout(() => removeJob(id), TTL_MS).unref();
      res.json({ id, name: base + '.pdf', expiresInMinutes: TTL_MS / 60000 });
    } catch (e) {
      console.error('Conversion error:', e.message);
      res.status(e.status || 500).json({
        error: e.status ? e.message : 'Conversion failed. The file may be damaged or password-protected.',
      });
    } finally {
      fsp.rm(file.path, { force: true }).catch(() => {}); // original upload is deleted right away
    }
  });
});

app.get('/api/download/:id', (req, res) => {
  const job = UUID_RE.test(req.params.id) && jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'File not found or already deleted.' });
  res.set('Cache-Control', 'no-store');
  res.download(job.pdfPath, job.name);
});

app.get('/healthz', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => console.log(`Word to PDF running on port ${PORT}`));
