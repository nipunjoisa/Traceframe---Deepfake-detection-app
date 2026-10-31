// Engine registry: maps each adapter's internal name to its design-doc
// identity (section 6.4 / 7). The normalizer uses this, never the adapter's
// own claims, to decide how a finding is labelled.

// Shared by every DeepfakeBench detector. They are independent models but come from one benchmark
// and one training set (FF++ c23), so agreement between them is not independent corroboration.
export const DEEPFAKEBENCH_LIMITATIONS = [
  'Trained on FaceForensics++ (c23), an older benchmark; real-world video is outside the validated range.',
  'Expect failure on commercial and recent generators and on manipulation methods absent from its training data; cross-method generalisation is the known weak point of this detector family.',
  'Uncalibrated research detector. The DeepFakeBench detectors share one training set, so several of them agreeing is not independent confirmation and does not raise certainty.',
  'NOT_DETECTED is weak evidence and never a clearance.',
];

const deepfakebenchEngine = (suffix, label, technique, env, extra) => ({
  engine_id: `face.${technique.toLowerCase()}.deepfakebench_${suffix}`,
  domain: 'Face',
  technique,
  label,
  env,
  timeout_ms: 180000,
  validated_on: ['FaceForensics++ (c23)'],
  validation_note: 'Trained on FaceForensics++; real-world video is outside the validated range.',
  limitations: DEEPFAKEBENCH_LIMITATIONS,
  requires: ['face'],
  face_probe: true,
  ...extra,
});

import { METADATA_FORENSICS_LIMITATIONS } from './metadata-forensics.js';
import { C2PA_LIMITATIONS } from './c2pa.js';

// Shown on the SyncNet card and in the PDF/JSON. Order matters: the first two are the ones a reader must not miss.
export const SYNCNET_LIMITATIONS = [
  'Wav2Lip and related lip-sync generators are trained against a SyncNet expert discriminator, so SyncNet is weakest against precisely the forgeries optimised to defeat it. A NOT_DETECTED is not reassurance.',
  'It says nothing about fully generated scenes whose audio was synthesised in sync (the case Layer 1 targets), nor about face swaps whose audio is the original recording.',
  'Dubbing, translation, re-encoding, editing and broadcast delay all cause benign desync, so DETECTED means the audio and lips are offset, not that the clip is fake.',
  'A face that is not speaking, or audio that is not speech, gives low confidence; that is reported as not applicable, never as desynchronisation. Container start-time offsets are normalised away, so only offsets in the content are measured.',
  'Licence: the SyncNet weights (Oxford VGG) are research-use only; the S3FD face detector has no separate terms stated. This engine is for research and evaluation, not for production or commercial use.',
  'Uncalibrated: thresholds (in sync up to 1 frame, out of sync from 3 frames, confidence floor 3.0) were chosen on controlled variants of one clip, not on a validation set.',
];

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
    limitations: DEEPFAKEBENCH_LIMITATIONS,
    requires: ['face'],
    face_probe: true,
  },
  // More detectors from the same DeepfakeBench service: separate engines, never averaged or voted.
  deepfakebench_effnb4: deepfakebenchEngine('effnb4', 'DeepFakeBench EfficientNet-B4', 'Spatial', 'DEEPFAKEBENCH_EFFNB4_API_URL'),
  deepfakebench_ucf: deepfakebenchEngine('ucf', 'DeepFakeBench UCF (common forgery features)', 'Spatial', 'DEEPFAKEBENCH_UCF_API_URL'),
  deepfakebench_spsl: deepfakebenchEngine('spsl', 'DeepFakeBench SPSL (spatial-phase)', 'Frequency', 'DEEPFAKEBENCH_SPSL_API_URL'),
  // Built-in: reads file metadata only. Reports anomalies; never DETECTED (see metadata-forensics.js).
  metadata_forensics: {
    engine_id: 'metadata.container.forensics',
    domain: 'Metadata',
    technique: 'Container',
    label: 'Container / metadata forensics',
    intro:
      'Why this engine exists: file metadata can look like a strong real-versus-fake signal on benchmarks, but our own research found that is leakage, not a real-world signal, so this engine only lists anomalies in how the file was made and never reports DETECTED.',
    builtin: true,
    binaries: ['ffprobe'],
    never_detected: true,
    no_model: true,
    summary_excluded: true,
    timeout_ms: 30000,
    limitations: METADATA_FORENSICS_LIMITATIONS,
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
    requires: ['audio'],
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
    requires: ['audio'],
  },
  syncnet: {
    engine_id: 'av.temporal.syncnet',
    domain: 'AV',
    technique: 'Temporal',
    label: 'SyncNet audio-visual synchrony',
    env: 'SYNCNET_API_URL',
    // Face detection on CPU plus SyncNet scoring: the service's own time budget is 100 s.
    timeout_ms: 150000,
    requires: ['face', 'audio'],
    validated_on: ['Talking faces in broadcast television (Chung and Zisserman, 2016)'],
    validation_note: 'Measures audio-lip offset only. Research-use-only weights.',
    limitations: SYNCNET_LIMITATIONS,
  },

  // Reads signed Content Credentials with the official c2patool (server/src/c2pa.js). Never DETECTED.
  c2pa: {
    engine_id: 'provenance.semantic.c2pa',
    domain: 'Provenance',
    technique: 'Semantic',
    label: 'C2PA Content Credentials verifier',
    builtin: true,
    binaries: ['c2patool'],
    // DETECTED only on a signed AI-generated declaration (response.declared_ai_generated), never otherwise.
    declaration_only: true,
    // Not a model: no score, so the "uncalibrated model output" caution does not apply.
    no_model: true,
    summary_excluded: true,
    timeout_ms: 30000,
    limitations: C2PA_LIMITATIONS,
    unavailable_note:
      'c2patool is not installed; no provenance check was performed. A missing manifest is not evidence of manipulation.',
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
