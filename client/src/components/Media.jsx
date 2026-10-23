import React from 'react';
import { Chip, RecordedChip, Skeleton, seconds } from './common.jsx';

const STATE_LABEL = {
  queued: 'Queued',
  running: 'Running',
  done: 'Done',
  unavailable: 'Unavailable',
  skipped: 'Skipped',
  failed: 'Failed',
};

// Live per-engine states from the job's real progress (GET /api/v1/analyses/:id).
export function Pipeline({ progress, recorded = false }) {
  if (!progress?.length) return null;
  const title = recorded ? 'Pipeline of the recorded run' : 'Live pipeline';
  const finished = progress.filter((p) => !['queued', 'running'].includes(p.state)).length;
  return (
    <div className="panel">
      <div className="section-head">
        <div>
          <span className="eyebrow">{recorded ? 'Recorded pipeline' : 'Real engine states'}</span>
          <h3 style={{ marginTop: 4 }}>{title}</h3>
        </div>
        <div className="chips">
          {recorded && <RecordedChip label={typeof recorded === 'string' ? recorded : undefined} />}
          <Chip>
            {finished} / {progress.length} settled
          </Chip>
        </div>
      </div>
      <div className="pipeline">
        {progress.map((stage) => (
          <div className={`stage ${stage.state}`} key={stage.key}>
            <div className="label">{stage.label}</div>
            <div className="state">{STATE_LABEL[stage.state] ?? stage.state}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Frames at DeepfakeBench's sampled times, each with its real per-frame score;
// evenly spaced unscored frames when the face engine did not run.
export function FrameStrip({ frames, srcFor, recorded = false }) {
  if (frames === null) return <Skeleton height={110} />;
  if (!frames?.frames?.length) return null;
  const scored = frames.source === 'deepfakebench';
  return (
    <div className="panel">
      <div className="section-head">
        <div>
          <span className="eyebrow">Sampled frames</span>
          <h3 style={{ marginTop: 4 }}>
            {scored ? `${frames.frames.length} face frames scored by DeepfakeBench` : 'Frames from the video (not scored)'}
          </h3>
        </div>
        <div className="chips">
          {recorded && <RecordedChip label={typeof recorded === 'string' ? recorded : undefined} />}
          {scored && <Chip kind="uncal">Uncalibrated per-frame fake probability</Chip>}
        </div>
      </div>
      <div className="frames">
        {frames.frames.map((f) => (
          <div className="frame" key={f.index}>
            <div className="thumb">
              <img src={srcFor(f)} alt={`Frame at ${seconds(f.time_s)}`} loading="lazy" />
              {f.fake_probability !== null && (
                <span className={`score ${f.fake_probability > 0.5 ? 'hi' : 'lo'}`}>{f.fake_probability.toFixed(2)}</span>
              )}
            </div>
            <small>{seconds(f.time_s)}</small>
          </div>
        ))}
      </div>
      {!scored && <small>No per-frame scores: the face engine did not score this video.</small>}
    </div>
  );
}

// Peak envelope from FFmpeg, with Whisper's real segment boundaries shaded.
export function Waveform({ wave, transcript, recorded = false }) {
  if (wave === null) return <Skeleton height={110} />;
  if (!wave?.has_audio || !wave.peaks?.length) return null;
  const n = wave.peaks.length;
  const duration = wave.duration_s || 1;
  return (
    <div className="panel">
      <div className="section-head">
        <div>
          <span className="eyebrow">Audio</span>
          <h3 style={{ marginTop: 4 }}>Waveform · {seconds(wave.duration_s)}</h3>
        </div>
        <div className="chips">
          {recorded && <RecordedChip label={typeof recorded === 'string' ? recorded : undefined} />}
          {transcript?.segments?.length > 0 && <Chip kind="window">Shaded: transcript segments</Chip>}
        </div>
      </div>
      <div className="wave">
        <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" role="img" aria-label="Audio waveform">
          {(transcript?.segments ?? []).map((seg, i) => (
            <rect
              key={i}
              className="seg"
              x={(seg.start / duration) * n}
              width={Math.max(0.5, ((seg.end - seg.start) / duration) * n - 1)}
              y="0"
              height="100"
            />
          ))}
          {wave.peaks.map((p, i) => (
            <rect key={i} className="bars" x={i + 0.15} width="0.7" y={50 - p * 46} height={Math.max(1, p * 92)} />
          ))}
        </svg>
      </div>
    </div>
  );
}
