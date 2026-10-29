// Engine registry: maps each adapter's internal name to its design-doc
// identity (section 6.4 / 7). The normalizer uses this, never the adapter's
// own claims, to decide how a finding is labelled.

export const ENGINE_REGISTRY = {
  layer1_clip: {
    engine_id: 'face.spatial.layer1',
    domain: 'Face',
    technique: 'Spatial',
    label: 'Layer 1 unified detector (CLIP ViT-B/16)',
    env: 'LAYER1_API_URL',
    layer1: true,
    // Frozen layer1_v1 (tag layer1-v1.1) via services/layer1, with a one-shot subprocess fallback (server/src/layer1.js).
    timeout_ms: 120000,
    validated_on: ['GenVidBench', 'CoCoVideo', 'FF++ / DF40 faces (single face source)'],
    validation_note:
      'Preliminary research model: near chance on commercial closed-source generators, and false-positive rate on real video varies by source (0.01 to 0.28).',
  },
  deepfakebench: {
    engine_id: 'face.spatial.deepfakebench',
    domain: 'Face',
    technique: 'Spatial',
    label: 'DeepFakeBench face-forgery detector',
    env: 'DEEPFAKEBENCH_API_URL',
    timeout_ms: 180000,
    validated_on: ['FaceForensics++ (c23)'],
    validation_note: 'Trained on FaceForensics++; real-world video is outside the validated range.',
  },
  aasist: {
    engine_id: 'audio.frequency.aasist',
    domain: 'Audio',
    technique: 'Frequency',
    label: 'AASIST synthetic-speech detector',
    env: 'AASIST_API_URL',
    timeout_ms: 60000,
    validated_on: ['ASVspoof2019 LA'],
    validation_note: 'Validated only on ASVspoof2019 LA; real-world audio is outside the validated range.',
  },
  // Context understanding, not detection: reports a transcript, never
  // DETECTED/NOT_DETECTED (design doc section 12A).
  whisper: {
    engine_id: 'context.semantic.whisper',
    domain: 'Context',
    technique: 'Semantic',
    label: 'Whisper speech transcription',
    env: 'WHISPER_API_URL',
    // Transcription on CPU is the slowest engine.
    timeout_ms: 180000,
    informational: true,
  },
  syncnet: {
    engine_id: 'av.temporal.syncnet',
    domain: 'AV',
    technique: 'Temporal',
    label: 'SyncNet audio-visual synchrony',
    env: 'SYNCNET_API_URL',
    timeout_ms: 120000,
    awaiting: 'No SyncNet service integrated yet',
  },
  c2pa: {
    engine_id: 'provenance.semantic.c2pa',
    domain: 'Provenance',
    technique: 'Semantic',
    label: 'C2PA manifest verifier',
    placeholder: true,
    unavailable_note:
      'C2PA verification SDK is not installed; no provenance check was performed. ' +
      'A missing manifest is not evidence of manipulation.',
  },
};

// Media diagnostics are informational only. They are reported separately and
// never carry a forensic outcome (design doc section 4.1, Stage 0).
export const DIAGNOSTICS = {
  video_diagnostics: { id: 'media.video_diagnostics', title: 'Video stream diagnostics' },
  audio_diagnostics: { id: 'media.audio_diagnostics', title: 'Audio stream diagnostics', placeholder: true },
};

// Engines with a documented calibration mapping established on held-out data
// (design doc section 9.1). Only engines listed here may be reported as
// CALIBRATED; a model claiming "calibrated: true" is ignored.
// Shape: { [engine_id]: { mapping, validated_on: [datasets], documented_in } }
// Empty until a calibration mapping exists.
export const CALIBRATION_REGISTRY = {};
