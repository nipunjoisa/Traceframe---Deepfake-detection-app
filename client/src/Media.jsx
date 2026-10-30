import React from 'react';

const seconds = (s) => (typeof s === 'number' ? `${s.toFixed(1)} s` : '—');
const section = { marginTop: 'var(--spacing-60)', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 'var(--spacing-18)' };

// Frames at DeepFakeBench's sampled times with its real per-frame score; evenly spaced
// unscored frames when the face engine did not run. Per-frame scores are raw and uncalibrated.
export function FrameStrip({ frames, srcFor }) {
  if (!frames?.frames?.length) return null;
  const scored = frames.source === 'deepfakebench';
  return (
    <section style={section} aria-label="Sampled frames">
      <div>
        <p className="t-label c-amber">Sampled frames</p>
        <h2 className="t-h2xs" style={{ marginTop: 6 }}>
          {scored ? `${frames.frames.length} face frames scored by DeepFakeBench` : 'Frames from the video (not scored)'}
        </h2>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 12 }}>
        {frames.frames.map((f) => (
          <figure key={f.index} style={{ margin: 0 }}>
            <div style={{ position: 'relative', aspectRatio: '16 / 10', overflow: 'hidden', borderRadius: 8, background: 'rgba(128,128,128,.15)' }}>
              <img src={srcFor(f)} alt={`Frame at ${seconds(f.time_s)}`} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              {typeof f.fake_probability === 'number' && (
                <span className="t-caption" style={{ position: 'absolute', right: 4, bottom: 4, padding: '1px 6px', borderRadius: 6, background: 'rgba(0,0,0,.72)', color: '#fff' }}>
                  {f.fake_probability.toFixed(2)}
                </span>
              )}
            </div>
            <figcaption className="t-caption c-ash" style={{ marginTop: 4 }}>{seconds(f.time_s)}</figcaption>
          </figure>
        ))}
      </div>
      <p className="t-caption c-ash">
        {scored
          ? 'Per-frame values are raw, uncalibrated fake probabilities from one engine, shown for inspection. They are not combined into any score.'
          : 'No per-frame scores: the face engine did not score this video.'}
      </p>
    </section>
  );
}

// Peak envelope from FFmpeg, with Whisper's real segment boundaries shaded.
export function Waveform({ wave, transcript }) {
  if (!wave?.has_audio || !wave.peaks?.length) return null;
  const n = wave.peaks.length;
  const duration = wave.duration_s || 1;
  const segments = transcript?.segments ?? [];
  return (
    <section style={section} aria-label="Audio waveform">
      <div>
        <p className="t-label c-amber">Audio</p>
        <h2 className="t-h2xs" style={{ marginTop: 6 }}>Waveform · {seconds(wave.duration_s)}</h2>
      </div>
      <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" role="img" aria-label="Audio waveform" style={{ width: '100%', height: 110, display: 'block' }}>
        {segments.map((seg, i) => (
          <rect key={i} x={(seg.start / duration) * n} width={Math.max(0.5, ((seg.end - seg.start) / duration) * n - 1)} y="0" height="100" fill="var(--color-electric-iris)" opacity="0.22" />
        ))}
        {wave.peaks.map((p, i) => (
          <rect key={i} x={i + 0.15} width="0.7" y={50 - p * 46} height={Math.max(1, p * 92)} fill="currentColor" opacity="0.8" />
        ))}
      </svg>
      {segments.length > 0 && <p className="t-caption c-ash">Shaded: transcript segments from Whisper.</p>}
    </section>
  );
}
