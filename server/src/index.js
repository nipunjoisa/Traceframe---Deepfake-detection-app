import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import mongoose from 'mongoose';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import Analysis from './models/Analysis.js';
import { analyze, allowed, sha256File } from './analyzer.js';
import { buildReport } from './normalize.js';
import { renderPdf } from './report.js';
import { ENGINE_REGISTRY } from './registry.js';
import { recoverInterruptedJobs } from './recovery.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const uploadDir = path.join(root, 'uploads');
await fs.mkdir(uploadDir, { recursive: true });

const maxUploadMb = Number(process.env.MAX_UPLOAD_MB || 100);
// busboy ignores non-integer limits, so round down to whole bytes.
const maxBytes = Math.floor(maxUploadMb * 1024 * 1024);
const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (_, file, cb) => {
    const extension = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${extension}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: maxBytes },
  fileFilter: (_, file, cb) => cb(null, allowed.has(path.extname(file.originalname).toLowerCase())),
});

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json());

app.get('/health', (_, res) => res.json({ status: 'ok', version: '2.0.0', stack: 'MERN' }));
app.get('/api/v1/limits', (_, res) => res.json({ max_upload_mb: maxUploadMb }));

app.get('/api/v1/engines', (_, res) => {
  const engines = Object.values(ENGINE_REGISTRY).map((entry) => ({
    id: entry.engine_id,
    domain: entry.domain,
    technique: entry.technique,
    status: entry.placeholder ? 'placeholder' : process.env[entry.env] ? 'configured' : 'unavailable',
    environment_variable: entry.env ?? null,
  }));
  res.json({ engines });
});

async function getAnalysis(id, res) {
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ detail: 'Invalid analysis ID' });
    return null;
  }
  const item = await Analysis.findById(id);
  if (!item) {
    res.status(404).json({ detail: 'Analysis not found' });
    return null;
  }
  return item;
}

async function getCompletedReport(req, res) {
  const item = await getAnalysis(req.params.id, res);
  if (!item) return null;
  if (item.status !== 'COMPLETED') {
    res.status(409).json({ detail: 'Analysis not complete' });
    return null;
  }
  return buildReport(item.result, { analysisId: item.id });
}

app.post('/api/v1/analyses', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ detail: 'Unsupported or missing video extension' });
  if ((req.body.query || '').length > 250) {
    await fs.rm(req.file.path, { force: true });
    return res.status(400).json({ detail: 'Search query too long' });
  }
  try {
    // Hash at ingestion, before FFprobe or any other processing.
    const fileSha256 = await sha256File(req.file.path);
    const item = await Analysis.create({
      originalName: req.file.originalname,
      sourcePath: req.file.path,
      query: req.body.query || '',
      fileSha256,
      hashedAt: new Date(),
    });
    void runAnalysis(item);
    res.status(202).json({ id: item.id, status: item.status, status_url: `/api/v1/analyses/${item.id}` });
  } catch (error) {
    await fs.rm(req.file.path, { force: true });
    res.status(500).json({ detail: error.message });
  }
});

async function runAnalysis(item) {
  try {
    await Analysis.updateOne({ _id: item._id }, { status: 'PROCESSING' });
    const result = await analyze(item.sourcePath, item.query, {
      sha256: item.fileSha256,
      hashedAt: item.hashedAt?.toISOString(),
    });
    await Analysis.updateOne({ _id: item._id }, { status: 'COMPLETED', result });
  } catch (error) {
    await Analysis.updateOne({ _id: item._id }, { status: 'FAILED', error: String(error.message).slice(0, 500) });
  }
}

app.get('/api/v1/analyses/:id', async (req, res) => {
  const item = await getAnalysis(req.params.id, res);
  if (item) res.json({ id: item.id, status: item.status, error: item.error });
});

app.get('/api/v1/analyses/:id/results', async (req, res) => {
  const report = await getCompletedReport(req, res);
  if (report) res.json(report);
});

app.get('/api/v1/analyses/:id/report.json', async (req, res) => {
  const report = await getCompletedReport(req, res);
  if (report) res.attachment(`forensic-report-${req.params.id.slice(0, 8)}.json`).json(report);
});

app.get('/api/v1/analyses/:id/report.pdf', async (req, res) => {
  const report = await getCompletedReport(req, res);
  if (!report) return;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="forensic-report-${req.params.id.slice(0, 8)}.pdf"`);
  renderPdf(report, res);
});

app.use((error, _, res, __) => {
  const tooLarge = error.code === 'LIMIT_FILE_SIZE';
  const detail = tooLarge
    ? `File is too large: the upload limit is ${maxUploadMb} MB (MAX_UPLOAD_MB).`
    : error.message;
  res.status(tooLarge ? 413 : 500).json({ detail });
});

const port = Number(process.env.PORT || 8000);
await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/traceframe');
const recovered = await recoverInterruptedJobs(Analysis);
if (recovered) console.log(`Marked ${recovered} interrupted job(s) as FAILED`);
app.listen(port, () => console.log(`TraceFrame MERN API listening on http://localhost:${port}`));
