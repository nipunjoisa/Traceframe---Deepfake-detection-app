import { CONTEXT_TIER_DISCLOSURE, contextTierEnabled } from './context-tier.js';
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import mongoose from 'mongoose';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Analysis from './models/Analysis.js';
import { analyze, allowed, PIPELINE_STAGES, sha256File, newsService, contextFromNews } from './analyzer.js';
import { frameJpeg, frameTimes, waveform } from './media.js';
import { buildReport } from './normalize.js';
import { renderPdf } from './report.js';
import { engineStatuses } from './health.js';
import { summaryConfig, summarise } from './news-summary.js';
import { ollamaStatus, warmUp } from './ollama-status.js';
import { recoverInterruptedJobs } from './recovery.js';
import { nvidiaConfigured, UPLOAD_CHECKBOX_LABEL, UPLOAD_NOTICE } from './nvidia-svd.js';
import { geminiConfigured, UPLOAD_CHECKBOX_LABEL as GEMINI_CHECKBOX_LABEL, UPLOAD_NOTICE as GEMINI_NOTICE } from './gemini.js';
import { searchFactChecks } from './fact-check.js';
import { analyse, analystConfig, NVIDIA_ANALYST_NOT_REQUESTED } from './analyst-summary.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const uploadDir = path.join(root, 'uploads');

const maxUploadMb = Number(process.env.MAX_UPLOAD_MB || 100);
// busboy ignores non-integer limits, so round down to whole bytes.
const maxBytes = Math.floor(maxUploadMb * 1024 * 1024);
const storage = multer.diskStorage({
  // A function, not a path: multer creates a path destination at import time, and importing must touch nothing.
  destination: (_req, _file, cb) => fs.mkdir(uploadDir, { recursive: true }).then(() => cb(null, uploadDir), cb),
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
app.get('/api/v1/limits', (_, res) =>
  res.json({
    max_upload_mb: maxUploadMb,
    audio_max_seconds: Number(process.env.AUDIO_MAX_SECONDS || 120),
    // Only present when the optional context tier is on; the upload screen shows the disclosure from here.
    // Only present when the opt-in headline summary is on; with it off nothing about it is visible.
    ...(summaryConfig().enabled ? { news_summary: { enabled: true, provider: summaryConfig().provider, model: summaryConfig().model } } : {}),
    ...(contextTierEnabled() ? { context_tier: { enabled: true, disclosure: CONTEXT_TIER_DISCLOSURE } } : {}),
    ...(analystConfig().enabled ? { analyst_summary: { enabled: true, auto: analystConfig().auto, provider: analystConfig().provider, model: analystConfig().model } } : {}),
    // Only present when an NVIDIA key is set: the upload screen then offers the per-upload choice.
    ...(nvidiaConfigured() ? { nvidia_upload: { label: UPLOAD_CHECKBOX_LABEL, notice: UPLOAD_NOTICE } } : {}),
    // Only present when a Gemini key is set: the upload screen then offers the per-upload choice.
    ...(geminiConfigured() ? { gemini_upload: { label: GEMINI_CHECKBOX_LABEL, notice: GEMINI_NOTICE } } : {}),
  }),
);

// News context. A search runs through the provider queues; the client polls the job (current provider, who was tried).
app.post('/api/v1/news', (req, res) => {
  const query = String(req.body?.query ?? '').trim();
  if (query.length < 4) return res.status(400).json({ detail: 'Enter at least 4 characters to search the news.' });
  if (query.length > 250) return res.status(400).json({ detail: 'Search query too long' });
  const job = newsService.startSearch(query, { fresh: Boolean(req.body?.fresh) });
  res.status(202).json(newsService.view(job));
});
// Opt-in AI summary of headlines. Absent (404) unless NEWS_LLM_ENABLED. Takes only the search text and headline fields.
app.post('/api/v1/news/summary', async (req, res) => {
  const config = summaryConfig();
  if (!config.enabled) return res.status(404).json({ detail: 'Not found' });
  const out = await summarise({ query: req.body?.query, articles: req.body?.articles }, { config });
  res.json(out);
});
// Live state of the local model for the panel: not running, model missing, warming, idle or ready. Absent unless the flag is on.
app.get('/api/v1/news/summary/status', async (_req, res) => {
  const config = summaryConfig();
  if (!config.enabled) return res.status(404).json({ detail: 'Not found' });
  if (config.provider !== 'ollama') return res.json({ provider: config.provider, model: config.model, state: 'ready', message: '' });
  res.json(await ollamaStatus(config));
});
// Published fact checks for one claim (for example one the video description listed). Only the claim text is sent to Google.
app.post('/api/v1/factcheck', async (req, res) => {
  const query = String(req.body?.query ?? '').trim();
  if (query.length < 4) return res.status(400).json({ detail: 'Enter at least 4 characters.' });
  if (query.length > 250) return res.status(400).json({ detail: 'Claim too long' });
  const out = await searchFactChecks(query);
  res.json({ query, status: out.status, message: out.message, claim_checks: out.checks });
});
app.get('/api/v1/news/:id', (req, res) => {
  const job = newsService.getJob(req.params.id);
  if (!job) return res.status(404).json({ detail: 'Unknown or expired news search' });
  res.json(newsService.view(job));
});

// Engine status from real health checks of each configured service.
app.get('/api/v1/engines', async (_, res) => {
  res.json({ checked_at: new Date().toISOString(), engines: await engineStatuses() });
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
  if (req.file.size === 0) {
    await fs.rm(req.file.path, { force: true });
    return res.status(400).json({ detail: 'The file is empty (0 bytes), so there is nothing to analyse.' });
  }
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
      // Only the exact value the ticked box sends. Anything else, or nothing, means no.
      nvidiaRequested: req.body.nvidia === 'true',
      geminiRequested: req.body.gemini === 'true',
      progress: Object.fromEntries(PIPELINE_STAGES.map((stage) => [stage.key, 'queued'])),
    });
    void runAnalysis(item);
    res.status(202).json({ id: item.id, status: item.status, status_url: `/api/v1/analyses/${item.id}` });
  } catch (error) {
    await fs.rm(req.file.path, { force: true });
    res.status(500).json({ detail: error.message });
  }
});

async function runAnalysis(item) {
  // Progress writes are serialized so a later state never lands before an earlier one.
  let writes = Promise.resolve();
  const onProgress = (key, state) => {
    writes = writes.then(() => Analysis.updateOne({ _id: item._id }, { $set: { [`progress.${key}`]: state } })).catch(() => {});
  };
  try {
    await Analysis.updateOne({ _id: item._id }, { status: 'PROCESSING' });
    const result = await analyze(
      item.sourcePath,
      item.query,
      { sha256: item.fileSha256, hashedAt: item.hashedAt?.toISOString() },
      { onProgress, nvidiaRequested: item.nvidiaRequested === true, geminiRequested: item.geminiRequested === true },
    );
    await writes;
    await Analysis.updateOne({ _id: item._id }, { status: 'COMPLETED', result });
    // A news search that was still running when the report was written lands in the stored report when it finishes,
    // so the PDF and JSON carry it too. It is a real provider answer or a plain failure message, nothing else.
    const pending = result.context?.status === 'PENDING' && newsService.getJob(result.context.job_id);
    if (pending) {
      pending.done.then((final) => Analysis.updateOne({ _id: item._id }, { $set: { 'result.context': contextFromNews({ query: result.context.query, claim_checks: result.context.claim_checks, fact_check: result.context.fact_check, errors: result.context.errors }, final, pending) } })).catch(() => {});
    }
  } catch (error) {
    await Analysis.updateOne({ _id: item._id }, { status: 'FAILED', error: String(error.message).slice(0, 500) });
  }
}

app.get('/api/v1/analyses/:id', async (req, res) => {
  const item = await getAnalysis(req.params.id, res);
  if (!item) return;
  const progress = PIPELINE_STAGES.map((stage) => ({ ...stage, state: item.progress?.[stage.key] ?? 'queued' }));
  res.json({ id: item.id, status: item.status, error: item.error, progress });
});

// Frame thumbnails (FFmpeg) at DeepfakeBench's sampled times, with its real per-frame scores.
app.get('/api/v1/analyses/:id/frames', async (req, res) => {
  const item = await getAnalysis(req.params.id, res);
  if (!item) return;
  if (item.status !== 'COMPLETED') return res.status(409).json({ detail: 'Analysis not complete' });
  res.json(frameTimes(item.result));
});

app.get('/api/v1/analyses/:id/frames/:index.jpg', async (req, res) => {
  const item = await getAnalysis(req.params.id, res);
  if (!item) return;
  if (item.status !== 'COMPLETED') return res.status(409).json({ detail: 'Analysis not complete' });
  const frame = frameTimes(item.result).frames[Number(req.params.index)];
  if (!frame) return res.status(404).json({ detail: 'No such frame' });
  try {
    res.type('jpeg').send(await frameJpeg(item.id, item.sourcePath, frame.time_s, frame.index));
  } catch {
    res.status(404).json({ detail: 'Frame could not be extracted (source file missing?)' });
  }
});

app.get('/api/v1/analyses/:id/waveform', async (req, res) => {
  const item = await getAnalysis(req.params.id, res);
  if (!item) return;
  if (item.status !== 'COMPLETED') return res.status(409).json({ detail: 'Analysis not complete' });
  try {
    res.json(await waveform(item.id, item.sourcePath, item.result.metadata));
  } catch {
    res.status(404).json({ detail: 'Waveform could not be computed (source file missing?)' });
  }
});

app.get('/api/v1/analyses/:id/results', async (req, res) => {
  const report = await getCompletedReport(req, res);
  if (report) res.json(report);
});

// AI analyst summary, on request. Absent (404) unless ANALYST_ENABLED. Takes nothing from the client: its input comes
// only from the stored report. It never changes the report.
app.post('/api/v1/analyses/:id/analyst-summary', async (req, res) => {
  const config = analystConfig();
  if (!config.enabled) return res.status(404).json({ detail: 'Not found' });
  const report = await getCompletedReport(req, res);
  if (!report) return;
  // The NVIDIA chat provider would send the engine results to NVIDIA, so it needs the same per-upload opt-in as the video.
  if (config.provider === 'nvidia' && report.audit.nvidia?.requested !== true) return res.json({ status: 'failed', not_requested: true, message: NVIDIA_ANALYST_NOT_REQUESTED });
  res.json(await analyse(report, { config }));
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

export { app };

// Everything with a side effect (creating folders, connecting to the database, marking interrupted jobs FAILED,
// listening) happens here, and only when this file is the entry point. Importing the module touches nothing.
export async function start({ port = Number(process.env.PORT || 8000), mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/traceframe' } = {}) {
  await fs.mkdir(uploadDir, { recursive: true });
  await mongoose.connect(mongoUri);
  const recovered = await recoverInterruptedJobs(Analysis);
  if (recovered) console.log(`Marked ${recovered} interrupted job(s) as FAILED`);
  // Local model warm-up: load it now (and keep it for 30 minutes) so the first Summarise click is not a cold start.
  const summary = summaryConfig();
  if (summary.enabled && summary.provider === 'ollama') {
    warmUp(summary).then((w) => console.log(`Local summariser warm-up: ${w.state}${w.reason ? ` (${w.reason})` : ''}`));
  }
  return app.listen(port, () => console.log(`TraceFrame MERN API listening on http://localhost:${port}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await start();
}
