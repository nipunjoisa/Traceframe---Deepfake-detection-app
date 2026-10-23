import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import Analysis from './models/Analysis.js';
import { analyze, allowed } from './analyzer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const uploadDir = path.join(root, 'uploads');
await fs.mkdir(uploadDir, { recursive: true });
const maxBytes = Number(process.env.MAX_UPLOAD_MB || 100) * 1024 * 1024;
const storage = multer.diskStorage({ destination: uploadDir, filename: (_, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(file.originalname).toLowerCase()}`) });
const upload = multer({ storage, limits: { fileSize: maxBytes }, fileFilter: (_, file, cb) => cb(null, allowed.has(path.extname(file.originalname).toLowerCase())) });
const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json());

app.get('/health', (_, res) => res.json({ status: 'ok', version: '2.0.0', stack: 'MERN' }));
app.get('/api/v1/engines', (_, res) => res.json({ engines: [['layer1_clip','LAYER1_API_URL'],['deepfakebench','DEEPFAKEBENCH_API_URL'],['aasist','AASIST_API_URL'],['whisper','WHISPER_API_URL'],['syncnet','SYNCNET_API_URL']].map(([id, key]) => ({ id, status: process.env[key] ? 'configured' : 'unavailable', environment_variable: key })) }));

async function getAnalysis(id, res) { if (!mongoose.isValidObjectId(id)) { res.status(400).json({ detail: 'Invalid analysis ID' }); return null; } const item = await Analysis.findById(id); if (!item) { res.status(404).json({ detail: 'Analysis not found' }); return null; } return item; }
app.post('/api/v1/analyses', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ detail: 'Unsupported or missing video extension' });
  if ((req.body.query || '').length > 250) { await fs.rm(req.file.path, { force: true }); return res.status(400).json({ detail: 'Search query too long' }); }
  try { const item = await Analysis.create({ originalName: req.file.originalname, sourcePath: req.file.path, query: req.body.query || '' });
    void runAnalysis(item); res.status(202).json({ id: item.id, status: item.status, status_url: `/api/v1/analyses/${item.id}` });
  } catch (error) { await fs.rm(req.file.path, { force: true }); res.status(500).json({ detail: error.message }); }
});
async function runAnalysis(item) { try { await Analysis.updateOne({ _id: item._id }, { status: 'PROCESSING' }); const result = await analyze(item.sourcePath, item.query); await Analysis.updateOne({ _id: item._id }, { status: 'COMPLETED', result }); } catch (error) { await Analysis.updateOne({ _id: item._id }, { status: 'FAILED', error: String(error.message).slice(0, 500) }); } }
app.get('/api/v1/analyses/:id', async (req, res) => { const item = await getAnalysis(req.params.id, res); if (item) res.json({ id: item.id, status: item.status, error: item.error }); });
app.get('/api/v1/analyses/:id/results', async (req, res) => { const item = await getAnalysis(req.params.id, res); if (!item) return; if (item.status !== 'COMPLETED') return res.status(409).json({ detail: 'Analysis not complete' }); res.json(item.result); });
app.get('/api/v1/analyses/:id/report.json', async (req, res) => { const item = await getAnalysis(req.params.id, res); if (!item) return; if (item.status !== 'COMPLETED') return res.status(409).json({ detail: 'Analysis not complete' }); res.attachment(`forensic-report-${item.id.slice(0, 8)}.json`).json(item.result); });
app.get('/api/v1/analyses/:id/report.pdf', async (req, res) => { const item = await getAnalysis(req.params.id, res); if (!item) return; if (item.status !== 'COMPLETED') return res.status(409).json({ detail: 'Analysis not complete' }); const d = item.result; res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="forensic-report-${item.id.slice(0,8)}.pdf"`); const pdf = new PDFDocument({ margin: 36 }); pdf.pipe(res); pdf.fontSize(18).text('SYNTHETIC MEDIA FORENSICS — ITEMIZED REPORT').moveDown(); pdf.fontSize(9).text(`Analysis: ${item.id}`).text(`Date: ${d.analyzed_at}`).text(`SHA-256: ${d.file_sha256}`).moveDown(); pdf.fontSize(13).text('Media metadata'); pdf.fontSize(9); for (const [k, v] of Object.entries(d.metadata)) if (k !== 'metadata_tags') pdf.text(`${k}: ${v}`); for (const domain of [...new Set(d.engines.map(e => e.domain))]) { pdf.moveDown().fontSize(13).text(domain.replaceAll('_', ' ').toUpperCase()); pdf.fontSize(9); for (const e of d.engines.filter(x => x.domain === domain)) pdf.text(`${e.engine_id} (${e.engine_version}) — ${e.execution_status} / ${e.outcome}\n${e.finding}`); } pdf.moveDown().text(d.disclaimer); pdf.end(); });
app.use((error, _, res, __) => res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 500).json({ detail: error.code === 'LIMIT_FILE_SIZE' ? 'Upload exceeds configured size limit' : error.message }));

const port = Number(process.env.PORT || 8000);
await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/traceframe');
app.listen(port, () => console.log(`TraceFrame MERN API listening on http://localhost:${port}`));
