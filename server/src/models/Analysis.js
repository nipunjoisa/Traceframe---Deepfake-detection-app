import mongoose from 'mongoose';

const AnalysisSchema = new mongoose.Schema({
  status: { type: String, enum: ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'], default: 'QUEUED' },
  originalName: String, sourcePath: String, query: { type: String, default: '' },
  fileSha256: String, hashedAt: Date,
  // The per-upload choice to send this video to NVIDIA's hosted detector. Never set unless the box was ticked.
  nvidiaRequested: { type: Boolean, default: false },
  // The per-upload choice to send this video to Google Gemini. Never set unless the box was ticked.
  geminiRequested: { type: Boolean, default: false },
  progress: { type: mongoose.Schema.Types.Mixed, default: {} },
  result: mongoose.Schema.Types.Mixed, error: String
}, { timestamps: true });

export default mongoose.model('Analysis', AnalysisSchema);
