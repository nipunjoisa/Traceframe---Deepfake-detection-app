// Container / metadata forensics engine. Looks at no pixels and no audio samples.
//
// It REPORTS anomalies in how the file was made and wrapped; it does not classify real vs fake.
// Our own research (Paper 1) found that container metadata separates real from fake at AUC
// 0.99-1.00 on benchmarks, and that this is dataset leakage rather than a real-world signal.
// So the only outcomes are NOT_DETECTED (nothing anomalous found) and INCONCLUSIVE (anomalies
// listed). It never returns DETECTED; the normalizer enforces that independently (`never_detected`).
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const METADATA_FORENSICS_LIMITATIONS = [
  'Our own research (Paper 1) found that container metadata separates real from fake at AUC 0.99-1.00 on benchmarks, and that this is leakage, not a real-world signal. This engine therefore does not classify real versus fake: it reports anomalies, and it never reports DETECTED because that inference does not generalise off-benchmark.',
  'Anomalies are observations about how the file was produced, stored or transferred. Ordinary editing, screen recording, messaging apps and social platforms all produce them on genuine footage.',
  'NOT_DETECTED means only that none of the listed checks fired. It is not evidence of authenticity: metadata is trivially stripped or forged.',
  'Reads file metadata only (ffprobe, exiftool and a scan of the first 4 MB for an encoder signature); no pixels or audio are examined.',
];

const SCAN_BYTES = 4 * 1024 * 1024;
const CAMERA_KEY = /(^|[:/.])(make|model|lensmodel|lensid|lensmake|cameramodelname|cameramake|androidmanufacturer|androidmodel)$/i;
const ZERO_DATE = /^0{4}[:-]0{2}[:-]0{2}/;

async function ffprobeJson(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(stdout);
}

async function exiftoolJson(file) {
  try {
    const { stdout } = await run('exiftool', ['-j', '-G1', '-a', '-api', 'largefilesupport=1', file], { maxBuffer: 16 * 1024 * 1024, timeout: 20000 });
    return JSON.parse(stdout)[0] ?? {};
  } catch {
    return null; // exiftool missing or failed: the engine continues on ffprobe alone and says so
  }
}

async function encoderSignature(file) {
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(SCAN_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, SCAN_BYTES, 0);
    const text = buffer.subarray(0, bytesRead).toString('latin1');
    const x264 = text.match(/x264 - core (\d+)[ -~]{0,80}/);
    return x264 ? x264[0].slice(0, 120) : null;
  } finally {
    await handle.close();
  }
}

const clean = (value) => (typeof value === 'string' ? value.trim() : value);
const isRealDate = (value) => typeof value === 'string' && value.trim() !== '' && !ZERO_DATE.test(value.trim());

export async function analyseMetadata(file) {
  const [probe, exif, signature] = await Promise.all([ffprobeJson(file), exiftoolJson(file), encoderSignature(file)]);
  return evaluateMetadata({ probe, exif, signature });
}

// Pure: ffprobe JSON, exiftool JSON (or null if unavailable) and the embedded encoder signature (or null).
export function evaluateMetadata({ probe, exif, signature }) {
  const format = probe.format ?? {};
  const video = (probe.streams ?? []).find((s) => s.codec_type === 'video');
  const audio = (probe.streams ?? []).find((s) => s.codec_type === 'audio');
  if (!video) throw new Error('no video stream');

  const tags = { ...(format.tags ?? {}) };
  for (const stream of probe.streams ?? []) Object.assign(tags, Object.fromEntries(Object.entries(stream.tags ?? {}).map(([k, v]) => [`${stream.codec_type}.${k}`, v])));
  const exifEntries = exif ? Object.entries(exif) : [];

  const duration = Number(format.duration);
  const fps = (() => { const [n, d] = String(video.avg_frame_rate ?? '0/0').split('/').map(Number); return d ? n / d : 0; })();
  const rFps = (() => { const [n, d] = String(video.r_frame_rate ?? '0/0').split('/').map(Number); return d ? n / d : 0; })();

  // Observations: always listed, never judged on their own.
  const observations = [
    ['container', format.format_name],
    ['video_codec', [video.codec_name, video.profile].filter(Boolean).join(' ')],
    ['resolution', `${video.width}x${video.height}`],
    ['frame_rate', fps ? Number(fps.toFixed(3)) : null],
    ['pixel_format', video.pix_fmt],
    ['duration_s', Number.isFinite(duration) ? Number(duration.toFixed(3)) : null],
    ['overall_bitrate_bps', format.bit_rate ? Number(format.bit_rate) : null],
    ['audio', audio ? `${audio.codec_name} ${audio.sample_rate} Hz ${audio.channels} ch` : 'none'],
  ].filter(([, value]) => value !== null && value !== undefined && value !== '');

  const anomalies = [];

  const software = [...new Set([
    tags.encoder, tags.ENCODER, tags['video.encoder'], tags['audio.encoder'], tags.writing_application, tags['video.handler_name'] && /^(Video|Sound)Handler$/.test(tags['video.handler_name']) ? null : tags['video.handler_name'],
    ...exifEntries.filter(([k]) => /(Encoder|MuxingApp|WritingApp|Software|CompressorName)$/i.test(k)).map(([, v]) => v),
  ].map(clean).filter((v) => typeof v === 'string' && v))].slice(0, 6);
  if (software.length) anomalies.push({ code: 'SOFTWARE_ENCODER_TAG', text: `Encoder or muxer strings present: ${software.join('; ')}. The file passed through software, not straight off a capture device.` });

  if (signature) anomalies.push({ code: 'REENCODE_SIGNATURE', text: `Encoder signature embedded in the video stream: "${signature}". The video was (re-)encoded by this software.` });

  const cameraFields = [
    ...Object.keys(tags).filter((k) => CAMERA_KEY.test(k)),
    ...exifEntries.filter(([k, v]) => CAMERA_KEY.test(k) && clean(v)).map(([k]) => k),
  ];
  if (!cameraFields.length) anomalies.push({ code: 'NO_CAMERA_METADATA', text: 'No camera make, model or lens metadata. A direct capture would often carry it, but export, messaging apps and platforms strip it.' });

  const createdFromProbe = [tags.creation_time, tags['video.creation_time'], tags['audio.creation_time']].find(isRealDate);
  const createdFromExif = exifEntries.find(([k, v]) => /(CreateDate|CreationDate|DateTimeOriginal)$/i.test(k) && isRealDate(String(v)));
  if (!createdFromProbe && !createdFromExif) anomalies.push({ code: 'NO_CREATION_TIME', text: 'No creation time (absent or an all-zero date).' });

  if (Number.isFinite(duration) && duration > 0 && Math.abs(duration - Math.round(duration)) < 0.005) {
    anomalies.push({ code: 'EXACT_INTEGER_DURATION', text: `Duration is an exact whole number of seconds (${duration.toFixed(3)} s); real captures rarely end on one.` });
  }

  if (fps && rFps && Math.abs(fps - rFps) / rFps > 0.01) {
    anomalies.push({ code: 'VARIABLE_FRAME_RATE', text: `Average frame rate (${fps.toFixed(2)}) differs from the base rate (${rFps.toFixed(2)}): variable frame rate, typical of screen capture or re-timed video.` });
  }

  const vDur = Number(video.duration), aDur = Number(audio?.duration);
  if (audio && Number.isFinite(vDur) && Number.isFinite(aDur) && Math.abs(vDur - aDur) > 0.5) {
    anomalies.push({ code: 'STREAM_DURATION_MISMATCH', text: `Video stream (${vDur.toFixed(2)} s) and audio stream (${aDur.toFixed(2)} s) differ by more than 0.5 s.` });
  }

  if (!exif) observations.push(['exiftool', 'not available: ffprobe only']);

  const evidence = [
    ...anomalies.map((a) => ({ metric: `anomaly ${a.code}`, value: a.text })),
    ...observations.map(([metric, value]) => ({ metric: `observed ${metric}`, value })),
  ];
  const outcome = anomalies.length ? 'INCONCLUSIVE' : 'NOT_DETECTED';
  return {
    outcome,
    inconclusive_reason: anomalies.length ? 'anomalies' : undefined,
    finding: anomalies.length
      ? `${anomalies.length} container anomal${anomalies.length === 1 ? 'y' : 'ies'} reported (${anomalies.map((a) => a.code).join(', ')}). These describe how the file was made or handled; they are not a verdict on its content.`
      : 'None of the container checks fired. This is not evidence of authenticity.',
    anomalies,
    evidence,
    model_version: 'metadata-forensics 1 (ffprobe + exiftool)',
    limitations: METADATA_FORENSICS_LIMITATIONS,
  };
}
