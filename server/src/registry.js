// Engine registry: maps each adapter's internal name to its design-doc
// identity (section 6.4 / 7). The normalizer uses this, never the adapter's
// own claims, to decide how a finding is labelled.

// Shared by every DeepfakeBench detector. They are independent models but come from one benchmark
// and one training set (FF++ c23), so agreement between them is not independent corroboration.
export const DEEPFAKEBENCH_LIMITATIONS = [
  'Trained on FaceForensics++ (c23), an older benchmark; real-world video is outside the validated range.',
  'Expect failure on commercial and recent generators and on manipulation methods absent from its training data; cross-method generalisation is the known weak point of this detector family.',
  'Research detector: its score is a raw model output, not a probability. The DeepFakeBench detectors share one training set, so several of them agreeing is not independent confirmation and does not raise certainty.',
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
  'Thresholds (in sync up to 1 frame, out of sync from 3 frames, confidence floor 3.0) were chosen on controlled variants of one clip, not on a validation set.',
];


// Full-scene generated-video detectors (fullscene-service). They look at the whole frame and its motion, not a face
// crop. Separate engines, never averaged, voted or fused; each records the TRAINING-DATA FAMILY it belongs to.
const FULLSCENE_COMMON = [
  'Closed-source commercial generators (Veo, Kling, Sora 2, Grok Imagine, Runway and similar) post-date this detector\'s training data; expect it to miss them. Layer 1 is at chance on them too.',
  'Heavy compression and re-encoding (social-media uploads), screen recordings and very short clips change the signal this kind of detector relies on, in either direction.',
  'Research detector: its score is a raw model output, not a probability that the clip is generated. NOT_DETECTED is not reassurance and DETECTED is not proof.',
  'Needs at least 10 frames and a video whose shorter side is at least 224 px; otherwise it reports INCONCLUSIVE (not applicable).',
];
export const AIGVDET_LIMITATIONS = [
  'Trained on only 550 text-to-video clips from one generator (Moonvalley) against 550 real YouTube-VOS clips (AIGVDet paper). Anything unlike that data is out of its validated range.',
  'Verdict uses the authors\' code default of 0.5 on 0.5 x RGB-branch + 0.5 x optical-flow-branch. The paper itself evaluates at 0.1; a lower threshold was not used and nothing was tuned on any clip.',
  'Deviations from the reference demo, for speed: 8 adjacent-frame pairs spread over the clip (not every frame), frames wider than 960 px shrunk before optical flow. Weights: licence is academic research only, commercial use prohibited.',
  ...FULLSCENE_COMMON,
];

// Gemini (hosted general-purpose multimodal LLM), used as two visual engines. Shared limitations.
export const GEMINI_LIMITATIONS = [
  'A general-purpose AI model asked for a visual judgement, not a trained forensic detector. Its read has not been validated on this platform, and published tests of such models on deepfake detection are weak.',
  'Hosted by Google: the video, with its audio, is uploaded to Google when this is ticked for an upload. The file is deleted when the analysis ends (Google deletes it after 48 hours at the latest). On the unpaid Gemini API tier Google may use what is sent to improve its products.',
  'Its 0 to 1 rating is the model\'s own, not a probability. Reads near 0.5 are reported INCONCLUSIVE by the same margin gate as the other engines. It may describe artefacts that are not there.',
  'It was not told any other engine\'s result, so agreement with them is not the same model echoing a number back. It still sees the same video as every other engine.',
  'Its answer can change between runs and between model versions; the model version Google reports is recorded on the card.',
];
const GEMINI_FAMILY = { key: 'gemini', label: 'Google Gemini (general-purpose LLM)', training_data: 'Not disclosed by Google; a general-purpose multimodal model, not trained as a deepfake detector' };
const GEMINI_WEIGHTS = { source: 'Hosted by Google; nothing is downloaded', licence: 'Gemini API Terms of Service and Additional Terms' };

// Taken from NVIDIA's model card, API page, documentation and trial terms (read 3 Nov 2026). The first three matter most.
export const NVIDIA_SVD_LIMITATIONS = [
  'Hosted model: when this engine is ticked for an upload, the video (without audio) is uploaded to NVIDIA for analysis. NVIDIA\'s trial terms (s3.3) let it use uploads to improve its products, including AI models, and its API page asks users not to upload faces or voices of people. Many clips this platform checks contain identifiable people.',
  'Licence: use is limited to internal test and evaluation, not production, and NVIDIA\'s Evaluation License restricts disclosing evaluation or test results without its prior written consent. Check this before publishing or presenting scores from this engine.',
  'NVIDIA\'s default threshold of 0.3 is deliberately conservative: its documentation says authentic video, for example poorly lit or atypical footage, may be flagged. A DETECTED is not proof. NOT_DETECTED is not reassurance.',
  'NVIDIA\'s model card says it works best on diffusion-based generators and that performance can drop by 20% at 50% video compression. Its documentation warns that heavy compression, aggressive re-encoding or codec differences may reduce accuracy.',
  'NVIDIA reports accuracy of 85.64% on its own internal benchmark of 4000 videos. This project has not verified that figure, and it does not describe this platform.',
  'Its score is shown only as a raw output, not a probability. Reads close to the threshold are reported INCONCLUSIVE by the same margin gate as the other engines. This threshold and gate were not tuned on any clip.',
  'NVIDIA reports no model version, so a later result may come from a changed model. The hosted API\'s own interface description mentions a different architecture from the model card, so which model runs cannot be confirmed from the documents.',
];

export const ENGINE_REGISTRY = {
  layer1_clip: {
    engine_id: 'face.spatial.layer1',
    domain: 'Face',
    technique: 'Spatial',
    label: 'Layer 1 unified detector (CLIP ViT-B/16)',
    intro: "Layer 1, this project's own research model: a CLIP ViT-B/16 image model fine-tuned to tell real video from AI-generated and face-swapped video, frame by frame, across the whole picture. Trained on the GenVidBench and CoCoVideo benchmarks and FF++/DF40 faces; frozen as layer1_v1.",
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
    intro: "An Xception network from the DeepfakeBench benchmark. It finds and aligns the face in sampled frames and looks for the texture and blending traces that face swaps and face reenactment leave behind. Trained on FaceForensics++.",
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
  deepfakebench_effnb4: deepfakebenchEngine('effnb4', 'DeepFakeBench EfficientNet-B4', 'Spatial', 'DEEPFAKEBENCH_EFFNB4_API_URL', { intro: "An EfficientNet-B4 network from the DeepfakeBench benchmark. It looks at the same aligned face crops for face-swap and reenactment traces, with a different architecture from the other face models. Trained on FaceForensics++." }),
  deepfakebench_ucf: deepfakebenchEngine('ucf', 'DeepFakeBench UCF (common forgery features)', 'Spatial', 'DEEPFAKEBENCH_UCF_API_URL', { intro: "UCF (\"uncovering common features\") from the DeepfakeBench benchmark. A face-forgery detector built to learn traces shared by many forgery methods rather than the fingerprint of one, so it generalises a little better to unseen methods. Trained on FaceForensics++." }),
  deepfakebench_spsl: deepfakebenchEngine('spsl', 'DeepFakeBench SPSL (spatial-phase)', 'Frequency', 'DEEPFAKEBENCH_SPSL_API_URL', { intro: "SPSL (\"spatial-phase shallow learning\") from the DeepfakeBench benchmark. It looks at the phase of the face crop's frequency spectrum, where the up-sampling step of face-swap pipelines leaves artefacts. Trained on FaceForensics++." }),
  // Full-scene generated-video detectors: separate engines, separate training-data families, never combined.
  aigvdet: {
    engine_id: 'fullscene.temporal.aigvdet',
    domain: 'FullScene',
    technique: 'Temporal',
    label: 'AIGVDet (RGB + optical flow)',
    intro: "AIGVDet looks at the whole frame and at the motion between frames (optical flow), because AI-generated video tends to move in ways real cameras and scenes do not. Trained on clips from one text-to-video generator (Moonvalley) against real YouTube videos.",
    env: 'AIGVDET_API_URL',
    timeout_ms: 100000,
    family: { key: 'aigvdet-moonvalley', label: 'AIGVDet', training_data: 'Moonvalley text-to-video (550 clips) vs YouTube-VOS reals' },
    weights: { source: 'Official AIGVDet release (Google Drive; optical.pth and RAFT hash-identical to it; original.pth from the Hugging Face mirror OrkaZeta/AIGVDet)', licence: 'academic research only, commercial use prohibited (README); RAFT BSD-3-Clause' },
    validated_on: ['Moonvalley text-to-video vs YouTube-VOS (AIGVDet paper)'],
    validation_note: 'Trained on one generator; closed-source commercial generators are outside the validated range.',
    limitations: AIGVDET_LIMITATIONS,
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
  // Google Gemini, hosted: runs only with GEMINI_API_KEY set AND the Gemini box ticked for this upload.
  gemini_face: {
    engine_id: 'face.semantic.gemini',
    domain: 'Face',
    technique: 'Semantic',
    label: 'Gemini face-forgery read (hosted AI)',
    hosted: true,
    needs_key: 'GEMINI_API_KEY',
    timeout_env: 'GEMINI_TIMEOUT_MS',
    timeout_ms: 240000,
    requires: ['face'],
    intro: 'Google Gemini, a general-purpose AI model, asked to look for visual signs of face manipulation (blending edges, flicker, unstable eyes or teeth, lips out of step with speech). It is not told what any other engine found.',
    family: GEMINI_FAMILY,
    weights: GEMINI_WEIGHTS,
    validated_on: [],
    validation_note: 'Not validated on this platform.',
    limitations: GEMINI_LIMITATIONS,
  },
  gemini_scene: {
    engine_id: 'fullscene.semantic.gemini',
    domain: 'FullScene',
    technique: 'Semantic',
    label: 'Gemini full-scene read (hosted AI)',
    hosted: true,
    needs_key: 'GEMINI_API_KEY',
    timeout_env: 'GEMINI_TIMEOUT_MS',
    timeout_ms: 240000,
    intro: 'Google Gemini, a general-purpose AI model, asked to look for signs of AI generation or impossible physics in the whole scene (objects that morph or vanish, warped geometry or text, inconsistent light and shadows). It is not told what any other engine found.',
    family: GEMINI_FAMILY,
    weights: GEMINI_WEIGHTS,
    validated_on: [],
    validation_note: 'Not validated on this platform.',
    limitations: GEMINI_LIMITATIONS,
  },
  aasist: {
    engine_id: 'audio.frequency.aasist',
    domain: 'Audio',
    technique: 'Frequency',
    label: 'AASIST synthetic-speech detector',
    intro: "AASIST listens to the audio track for traces of synthetic or converted speech, such as text-to-speech or voice cloning. Trained on the ASVspoof 2019 anti-spoofing challenge data.",
    env: 'AASIST_API_URL',
    timeout_ms: 60000,
    validated_on: ['ASVspoof2019 LA'],
    validation_note: 'Validated only on ASVspoof2019 LA; real-world audio is outside the validated range.',
    requires: ['audio'],
  },
  syncnet: {
    engine_id: 'av.temporal.syncnet',
    domain: 'AV',
    technique: 'Temporal',
    label: 'SyncNet audio-visual synchrony',
    intro: "SyncNet checks whether the speaker's lip movements line up in time with the audio. Dubbed or lip-synced deepfakes often drift out of step; it only measures timing, not whether the face or voice is real.",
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
