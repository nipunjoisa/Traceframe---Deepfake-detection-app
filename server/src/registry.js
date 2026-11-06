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
  family: { key: 'deepfakebench', label: 'DeepFakeBench models', training_data: 'FaceForensics++ (c23)' },
  ...extra,
});


// Shown on the SyncNet card and in the PDF/JSON. Order matters: the first two are the ones a reader must not miss.
export const SYNCNET_LIMITATIONS = [
  'Wav2Lip and related lip-sync generators are trained against a SyncNet expert discriminator, so SyncNet is weakest against precisely the forgeries optimised to defeat it. A NOT_DETECTED is not reassurance.',
  'It says nothing about fully generated scenes whose audio was synthesised in sync (the case Layer 1 targets), nor about face swaps whose audio is the original recording.',
  'Dubbing, translation, re-encoding, editing and broadcast delay all cause benign desync, so DETECTED means the audio and lips are offset, not that the clip is fake.',
  'A face that is not speaking, or audio that is not speech, gives low confidence; that is reported as not applicable, never as desynchronisation. Container start-time offsets are normalised away, so only offsets in the content are measured.',
  'Licence: the SyncNet weights (Oxford VGG) are research-use only; the S3FD face detector has no separate terms stated. This engine is for research and evaluation, not for production or commercial use.',
  'Uncalibrated: thresholds (in sync up to 1 frame, out of sync from 3 frames, confidence floor 3.0) were chosen on controlled variants of one clip, not on a validation set.',
];


// Full-scene generated-video detectors (fullscene-service). They look at the whole frame and its motion, not a face
// crop. Separate engines, never averaged, voted or fused; each records the TRAINING-DATA FAMILY it belongs to.
const FULLSCENE_COMMON = [
  'Closed-source commercial generators (Veo, Kling, Sora 2, Grok Imagine, Runway and similar) post-date this detector\'s training data; expect it to miss them. Layer 1 is at chance on them too.',
  'Heavy compression and re-encoding (social-media uploads), screen recordings and very short clips change the signal this kind of detector relies on, in either direction.',
  'Uncalibrated research detector: its score is a raw model output, not a probability that the clip is generated. NOT_DETECTED is not reassurance and DETECTED is not proof.',
  'Needs at least 10 frames and a video whose shorter side is at least 224 px; otherwise it reports INCONCLUSIVE (not applicable).',
];
export const AIGVDET_LIMITATIONS = [
  'Trained on only 550 text-to-video clips from one generator (Moonvalley) against 550 real YouTube-VOS clips (AIGVDet paper). Anything unlike that data is out of its validated range.',
  'Verdict uses the authors\' code default of 0.5 on 0.5 x RGB-branch + 0.5 x optical-flow-branch. The paper itself evaluates at 0.1; a lower threshold was not used and nothing was tuned on any clip.',
  'Deviations from the reference demo, for speed: 8 adjacent-frame pairs spread over the clip (not every frame), frames wider than 960 px shrunk before optical flow. Weights: licence is academic research only, commercial use prohibited.',
  ...FULLSCENE_COMMON,
];
export const DEMAMBA_LIMITATIONS = [
  'THIRD-PARTY fine-tune, provenance unverified. In the project\'s own sanity run (50 real, 50 fake GenVidBench clips) it flagged 13 of 50 real clips (26%) and scored the real-face demo clip 0.9987. A DETECTED from it is weak evidence: it flags about a quarter of real clips. It is on by default (owner decision, 3 Nov 2026) and shown openly; DEMAMBA_ENABLED=0 turns it off.',
  'THIRD-PARTY fine-tune: the checkpoint was trained and uploaded by an individual Hugging Face user (Ahsanz) on GenVideo-100K using the DeMamba code. The DeMamba authors have released code and data but no checkpoint. It is not the authors\' model and its provenance is unverified beyond its SHA-256.',
  'The uploader\'s own validation reports a real-video recall of 0.83 on GenVideo (about 17% of real clips flagged), and an AP of 0.21 on the Sora subset. Real clips of any kind may be flagged.',
  'Trained on GenVideo-100K (2023-24 open-source generators, real videos from Kinetics-400 and Youku). Verdict is the sigmoid-0.5 rule of the uploader\'s evaluation script; nothing was tuned on any clip.',
  ...FULLSCENE_COMMON,
];

// Taken from NVIDIA's model card, API page, documentation and trial terms (read 3 Nov 2026). The first three matter most.
export const NVIDIA_SVD_LIMITATIONS = [
  'Hosted model: when this engine is ticked for an upload, the video (without audio) is uploaded to NVIDIA for analysis. NVIDIA\'s trial terms (s3.3) let it use uploads to improve its products, including AI models, and its API page asks users not to upload faces or voices of people. Many clips this platform checks contain identifiable people.',
  'Licence: use is limited to internal test and evaluation, not production, and NVIDIA\'s Evaluation License restricts disclosing evaluation or test results without its prior written consent. Check this before publishing or presenting scores from this engine.',
  'NVIDIA\'s default threshold of 0.3 is deliberately conservative: its documentation says authentic video, for example poorly lit or atypical footage, may be flagged. A DETECTED is not proof. NOT_DETECTED is not reassurance.',
  'NVIDIA\'s model card says it works best on diffusion-based generators and that performance can drop by 20% at 50% video compression. Its documentation warns that heavy compression, aggressive re-encoding or codec differences may reduce accuracy.',
  'NVIDIA reports accuracy of 85.64% on its own internal benchmark of 4000 videos. This project has not verified that figure, and it does not describe this platform.',
  'Uncalibrated on this platform: its score is shown only as a raw output. Reads close to the threshold are reported INCONCLUSIVE by the same margin gate as the other uncalibrated engines. This threshold and gate were not tuned on any clip.',
  'NVIDIA reports no model version, so a later result may come from a changed model. The hosted API\'s own interface description mentions a different architecture from the model card, so which model runs cannot be confirmed from the documents.',
];

// An engine with an `enable_env` can be switched by the owner. `disabled_by_default` engines run only when it is 1/true/
// yes/on; the others (DeMamba) run unless it is 0/false/no/off. A switched-off engine produces no verdict row and is not called.
export function engineEnabled(entry, environment = process.env) {
  if (!entry?.enable_env) return true;
  const value = String(environment[entry.enable_env] ?? '').trim().toLowerCase();
  if (entry.disabled_by_default) return ['1', 'true', 'yes', 'on'].includes(value);
  return !['0', 'false', 'no', 'off'].includes(value);
}

export const ENGINE_REGISTRY = {
  layer1_clip: {
    engine_id: 'face.spatial.layer1',
    domain: 'Face',
    technique: 'Spatial',
    label: 'Layer 1 unified detector (CLIP ViT-B/16)',
    env: 'LAYER1_API_URL',
    layer1: true,
    family: { key: 'layer1', label: 'Layer 1', training_data: 'GenVidBench, CoCoVideo, FF++/DF40 faces' },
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
    family: { key: 'deepfakebench', label: 'DeepFakeBench models', training_data: 'FaceForensics++ (c23)' },
  },
  // More detectors from the same DeepfakeBench service: separate engines, never averaged or voted.
  deepfakebench_effnb4: deepfakebenchEngine('effnb4', 'DeepFakeBench EfficientNet-B4', 'Spatial', 'DEEPFAKEBENCH_EFFNB4_API_URL'),
  deepfakebench_ucf: deepfakebenchEngine('ucf', 'DeepFakeBench UCF (common forgery features)', 'Spatial', 'DEEPFAKEBENCH_UCF_API_URL'),
  deepfakebench_spsl: deepfakebenchEngine('spsl', 'DeepFakeBench SPSL (spatial-phase)', 'Frequency', 'DEEPFAKEBENCH_SPSL_API_URL'),
  // Full-scene generated-video detectors: separate engines, separate training-data families, never combined.
  aigvdet: {
    engine_id: 'fullscene.temporal.aigvdet',
    domain: 'FullScene',
    technique: 'Temporal',
    label: 'AIGVDet (RGB + optical flow)',
    env: 'AIGVDET_API_URL',
    timeout_ms: 100000,
    family: { key: 'aigvdet-moonvalley', label: 'AIGVDet', training_data: 'Moonvalley text-to-video (550 clips) vs YouTube-VOS reals' },
    weights: { source: 'Official AIGVDet release (Google Drive; optical.pth and RAFT hash-identical to it; original.pth from the Hugging Face mirror OrkaZeta/AIGVDet)', licence: 'academic research only, commercial use prohibited (README); RAFT BSD-3-Clause' },
    validated_on: ['Moonvalley text-to-video vs YouTube-VOS (AIGVDet paper)'],
    validation_note: 'Trained on one generator; closed-source commercial generators are outside the validated range.',
    limitations: AIGVDET_LIMITATIONS,
  },
  demamba: {
    engine_id: 'fullscene.temporal.demamba',
    domain: 'FullScene',
    technique: 'Temporal',
    label: 'DeMamba (X-CLIP + Mamba, third-party fine-tune)',
    env: 'DEMAMBA_API_URL',
    // Owner decision, 3 Nov 2026: ON BY DEFAULT, reversing the 2 Nov ruling that kept it off after the sanity run (13 of 50 real
    // clips flagged, 26%; unverified third-party checkpoint). The reasons stand and are shown on its card; the owner chose to run
    // it and show the numbers openly. DEMAMBA_ENABLED=0 turns it off.
    enable_env: 'DEMAMBA_ENABLED',
    disabled_reason: 'Turned off by DEMAMBA_ENABLED=0 (it is on by default). Reminder: a third-party fine-tune that flagged 26% of real clips in the project\'s sanity run.',
    timeout_ms: 100000,
    family: { key: 'genvideo-100k', label: 'DeMamba (third-party)', training_data: 'GenVideo-100K (2023-24 open-source generators; Kinetics-400 / Youku reals)' },
    weights: { source: 'THIRD-PARTY: huggingface.co/Ahsanz/DeMamba-GenVideo100K best_acc.pth (not released by the DeMamba authors)', licence: 'Apache-2.0 per the uploader\'s model card (unverified); DeMamba code Apache-2.0' },
    validated_on: ['GenVideo validation set (uploader\'s own report)'],
    validation_note: 'Third-party checkpoint; the uploader reports 83% real recall on GenVideo.',
    limitations: DEMAMBA_LIMITATIONS,
  },
  // Hosted by NVIDIA rather than a local service: it needs a key instead of a URL, and it cannot be health-checked for free.
  nvidia_svd: {
    engine_id: 'fullscene.frequency.nvidia_svd',
    domain: 'FullScene',
    technique: 'Frequency',
    label: 'NVIDIA Synthetic Video Detector (hosted)',
    hosted: true,
    needs_key: 'NVIDIA_API_KEY',
    timeout_env: 'NVIDIA_SVD_TIMEOUT_MS',
    timeout_ms: 150000,
    intro: 'A hosted NVIDIA model (DINOv2 + DINOv3 ensemble) that looks for low-level statistical and frequency-domain traces of AI generation. Unlike every other engine here it does not run on this computer: it is opt-in per upload, and only a ticked upload is sent to NVIDIA.',
    family: { key: 'nvidia-svd', label: 'NVIDIA Synthetic Video Detector', training_data: 'NVIDIA internal hybrid dataset: Panda70M reals; Pyramid Flow, Open-Sora Plan, Allegro and cosmos-predict1 synthetics' },
    weights: { source: 'Hosted by NVIDIA; nothing is downloaded', licence: 'NVIDIA Software and Model Evaluation License, DINOv3 License, NVIDIA API Trial Terms' },
    validated_on: ['NVIDIA internal hybrid dataset (NVIDIA\'s own report, not verified here)'],
    validation_note: 'NVIDIA\'s own benchmark is internal; this platform has not validated the engine.',
    limitations: NVIDIA_SVD_LIMITATIONS,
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
