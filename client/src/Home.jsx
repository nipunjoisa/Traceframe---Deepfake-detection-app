import React, { useEffect, useRef, useState } from 'react';
import { attachPager } from './pager.js';
import { useBrain } from './useBrain.js';
import { EngineStatus, PROTOTYPE_DISCLAIMER } from './Extras.jsx';

const ALLOWED = ['mp4', 'mov', 'webm', 'mkv', 'avi'];

function UploadForm({ limits, error, onAnalyze, onSample }) {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [ar, setAr] = useState(null);
  const [query, setQuery] = useState('');
  const [msg, setMsg] = useState('');
  const [over, setOver] = useState(false);
  const [sendToNvidia, setSendToNvidia] = useState(false); // never remembered: each upload starts unticked
  const [sendToGemini, setSendToGemini] = useState(false); // never remembered: each upload starts unticked
  const input = useRef(null);
  const maxMb = limits?.max_upload_mb ?? 100;

  useEffect(() => () => previewUrl && URL.revokeObjectURL(previewUrl), [previewUrl]);

  function choose(f) {
    setMsg('');
    if (!f) { setFile(null); setPreviewUrl(null); return; }
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (!ALLOWED.includes(ext)) { setFile(null); setPreviewUrl(null); setMsg('Unsupported file type. Use ' + ALLOWED.join(', ') + '.'); return; }
    if (f.size > maxMb * 1024 * 1024) { setFile(null); setPreviewUrl(null); setMsg(`That file is ${(f.size / 1048576).toFixed(1)} MB; the upload limit is ${maxMb} MB.`); return; }
    setFile(f); setPreviewUrl(URL.createObjectURL(f));
  }
  const swallow = (e) => e.preventDefault();

  return (
    <>
      <form id="upload-form" className="fade" style={{ '--d': 1, display: 'grid', gap: 'var(--spacing-18)' }} noValidate
        onSubmit={(e) => { e.preventDefault(); if (file) { onAnalyze(file, query, Boolean(limits?.nvidia_upload) && sendToNvidia, Boolean(limits?.gemini_upload) && sendToGemini); setSendToNvidia(false); setSendToGemini(false); } }}>
        <div className={`drop drop-lg ${previewUrl ? 'has-preview' : ''}`} data-over={over} style={ar ? { '--ar': ar } : undefined}
          onDragEnter={(e) => { swallow(e); setOver(true); }} onDragOver={(e) => { swallow(e); setOver(true); }}
          onDragLeave={(e) => { swallow(e); setOver(false); }}
          onDrop={(e) => { swallow(e); setOver(false); choose(e.dataTransfer.files[0]); }}>
          <input ref={input} type="file" name="video" aria-label="Choose a video clip" accept=".mp4,.mov,.webm,.mkv,.avi,video/*"
            onChange={(e) => choose(e.target.files[0])} />
          <span className="drop-title"><u>Choose a clip</u> or drop it here</span>
          <span className="t-caption c-ash drop-hint" style={{ display: 'block', marginTop: 'var(--spacing-6)' }}>
            MP4 · MOV · WEBM · MKV · AVI · up to {maxMb} MB{limits?.audio_max_seconds ? ` · audio engines analyse the first ${limits.audio_max_seconds} s of longer videos` : ''}
          </span>
          {previewUrl && (
            <video className="drop-preview" src={previewUrl} controls muted playsInline autoPlay preload="metadata"
              onLoadedMetadata={(e) => e.target.videoWidth && setAr((e.target.videoWidth / e.target.videoHeight).toFixed(4))} />
          )}
          {previewUrl && <button type="button" className="drop-change" onClick={() => { if (input.current) { input.current.value = ''; input.current.click(); } }}>Change clip</button>}
        </div>
        {limits?.context_tier?.enabled && (
          <p className="t-caption c-amber" role="note" aria-label="Privacy disclosure" style={{ margin: 0, maxWidth: 'none' }}>
            <b>Privacy:</b> {limits.context_tier.disclosure}
          </p>
        )}
        {limits?.nvidia_upload && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 14px' }}>
            <label className="t-caption" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', minHeight: 24 }}>
              <input type="checkbox" name="nvidia" checked={sendToNvidia} onChange={(e) => setSendToNvidia(e.target.checked)} />
              {limits.nvidia_upload.label}
            </label>
            <span className="t-caption c-amber" role="note" aria-label="NVIDIA upload notice">{limits.nvidia_upload.notice}</span>
          </div>
        )}
        {limits?.gemini_upload && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 14px' }}>
            <label className="t-caption" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', minHeight: 24 }}>
              <input type="checkbox" name="gemini" checked={sendToGemini} onChange={(e) => setSendToGemini(e.target.checked)} />
              {limits.gemini_upload.label}
            </label>
            <span className="t-caption c-amber" role="note" aria-label="Gemini upload notice">{limits.gemini_upload.notice}</span>
          </div>
        )}
        <label className="t-caption c-ash" style={{ display: 'grid', gap: 'var(--spacing-6)' }}>
          Optional: search news for a claim about this clip (GDELT)
          <input className="t-body" value={query} maxLength={250} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Nancy Reagan"
            style={{ background: 'transparent', border: '1px solid currentColor', borderRadius: 'var(--radius-buttons)', padding: '10px 16px', color: 'inherit', opacity: 0.9 }} />
        </label>
        <div className="panel-actions">
          <p className="toast-error" role="status" aria-live="polite" style={{ margin: 0 }}>{msg || error || ''}</p>
          <button type="submit" className="btn-primary" disabled={!file}>Analyze clip →</button>
        </div>
      </form>
      {onSample && (
        <div className="fade" style={{ '--d': 2 }}>
          <p className="t-label-sm c-ash" style={{ marginBottom: 'var(--spacing-12)' }}>Or replay a saved run</p>
          <div className="sample-list">
            <button type="button" className="sample-btn" onClick={onSample}>Recorded sample (saved real engine output)</button>
          </div>
        </div>
      )}
      <EngineStatus />
      <p className="t-caption c-ash fade" style={{ '--d': 4 }}>{PROTOTYPE_DISCLAIMER}</p>
    </>
  );
}

export function Home({ limits, error, onAnalyze, onSample, goRef }) {
  const root = useRef(null);
  const canvas = useRef(null);
  const pager = useRef(null);
  const small = innerWidth < 720;

  useBrain(canvas, {
    driven: true, spin: 0.14,
    frames: [
      { x: small ? 0.50 : 0.44, y: small ? 0.02 : -0.03, scale: small ? 1.0 : 1.2, dim: small ? 0.5 : 1 },
      { x: small ? -0.52 : -0.44, y: small ? 0.0 : -0.03, scale: small ? 0.95 : 1.2, dim: small ? 0.3 : 1 },
      { x: 0, y: 0, scale: 1.0, dim: small ? 0.45 : 0.8 },
    ],
  }, (brain) => { pager.current = attachPager(root.current, brain); if (goRef) goRef.current = pager.current.go; });

  useEffect(() => {
    document.body.classList.add('paged');
    return () => { document.body.classList.remove('paged'); pager.current?.destroy(); if (goRef) goRef.current = null; };
  }, [goRef]);

  return (
    <div ref={root}>
      <canvas id="stage" ref={canvas} aria-hidden="true" />
      <div className="page">
        <section className="slide active" id="top" aria-label="Introduction">
          <div className="slide-inner">
            <div className="hero-copy reveal" data-reveal>
              <h1 className="t-mega">
                <span className="line"><span style={{ '--d': 0 }}>Trust</span></span>
                <span className="line"><span style={{ '--d': 1 }}>what you</span></span>
                <span className="line"><span style={{ '--d': 2 }}>see.</span></span>
              </h1>
              <p className="t-label c-amber eyebrow fade" style={{ '--d': 4 }}>Stop guessing. Start verifying.</p>
              <p className="t-body fade" style={{ '--d': 5 }}>
                Drop in any video clip. Separate engines examine it and report back one by one, so you can judge the evidence with context, conviction and clarity.
              </p>
              <p className="fade" style={{ '--d': 6, marginTop: 'var(--spacing-30)' }}>
                <a className="btn-primary" href="/#analyze" onClick={(e) => { e.preventDefault(); pager.current?.go(2); }}>Analyze a clip</a>
              </p>
            </div>
          </div>
        </section>

        <section className="slide" id="how" aria-label="How it works">
          <div className="slide-inner slide-right">
            <div className="col reveal" data-reveal>
              <h2 className="t-heading">
                <span className="line"><span style={{ '--d': 0 }}>Make decisions</span></span>
                <span className="line"><span style={{ '--d': 1 }}>with confidence</span></span>
              </h2>
              <p className="t-body fade" style={{ '--d': 3, marginTop: 'var(--spacing-24)' }}>
                Our multi-engine detection stack examines faces, audio, motion and metadata separately, then shows every verdict itemized, so there’s no black-box score and nothing to take on trust.
              </p>
            </div>
          </div>
        </section>

        <section className="slide slide-tool" id="analyze" aria-label="Upload a clip">
          <div className="slide-inner">
            <div className="panel reveal" data-reveal>
              <div className="panel-head fade" style={{ '--d': 0 }}>
                <div>
                  <p className="t-label c-amber" style={{ marginBottom: 'var(--spacing-12)' }}>TraceFrame</p>
                  <h2 className="t-heading">Check a clip.</h2>
                </div>
                <p className="t-body c-mist" style={{ maxWidth: 340 }}>Upload a video. The engines report back one by one.</p>
              </div>
              <UploadForm limits={limits} error={error} onAnalyze={onAnalyze} onSample={onSample} />
            </div>
          </div>
        </section>
      </div>

      <nav className="dots" aria-label="Slides">
        {['Introduction', 'How it works', 'Upload a clip'].map((l, i) => (
          <button key={l} className="dot" aria-label={l} aria-current={i === 0 ? 'true' : 'false'} />
        ))}
      </nav>
    </div>
  );
}
