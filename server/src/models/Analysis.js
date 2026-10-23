import mongoose from 'mongoose';

const AnalysisSchema = new mongoose.Schema({
  status: { type: String, enum: ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'], default: 'QUEUED' },
  originalName: String, sourcePath: String, query: { type: String, default: '' },
  fileSha256: String, hashedAt: Date,
  result: mongoose.Schema.Types.Mixed, error: String
}, { timestamps: true });

export default mongoose.model('Analysis', AnalysisSchema);
