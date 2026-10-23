import React, { useState } from 'react';

const ACCEPT = 'video/*,.mkv';

export function UploadPanel({ limits, busy, onAnalyze, onRecordedSample, hasRecordedSample, error }) {
  const [file, setFile] = useState(null);
  const [query, setQuery] = useState('');
  const [drag, setDrag] = useState(false);
  const [localError, setLocalError] = useState(null);
  const maxMb = limits?.max_upload_mb ?? 100;

  function choose(candidate) {
    setLocalError(null);
    if (!candidate) return;
    if (candidate.size > maxMb * 1024 * 1024) {
      setFile(null);
      setLocalError(`That file is ${(candidate.size / 1024 / 1024).toFixed(1)} MB; the upload limit is ${maxMb} MB.`);
      return;
    }
    setFile(candidate);
  }

  function submit(event) {
    event.preventDefault();
    if (file && !busy) onAnalyze(file, query);
  }

  return (
    <form className="panel" onSubmit={submit}>
      <div className="section-head">
        <div>
          <span className="eyebrow">Analyse</span>
          <h3 style={{ marginTop: 4 }}>Upload a video</h3>
        </div>
      </div>
      <label
        className={`drop ${drag ? 'drag' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          choose(e.dataTransfer.files?.[0]);
        }}
      >
        <span className="icon">{file ? '🎞️' : '⇪'}</span>
        {file ? (
          <>
            <strong style={{ overflowWrap: 'anywhere' }}>{file.name}</strong>
            <small>{(file.size / 1024 / 1024).toFixed(1)} MB · click to choose another</small>
          </>
        ) : (
          <>
            <strong>Drop a video here, or click to choose</strong>
            <small>MP4, MOV, MKV, WEBM, AVI · up to {maxMb} MB</small>
            {limits?.audio_max_seconds && (
              <small>Audio engines analyse the first {limits.audio_max_seconds} s of longer videos.</small>
            )}
          </>
        )}
        <input type="file" accept={ACCEPT} onChange={(e) => choose(e.target.files?.[0])} />
      </label>
      <label className="field">
        Optional: search news for a claim about this video (GDELT)
        <input
          className="input"
          value={query}
          maxLength={250}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g. Nancy Reagan"
        />
      </label>
      <div className="actions">
        <button className="btn" disabled={!file || busy}>
          {busy ? 'Analysing…' : 'Analyse video →'}
        </button>
        {hasRecordedSample && (
          <button type="button" className="btn ghost" disabled={busy} onClick={onRecordedSample}>
            ▶ Play recorded sample
          </button>
        )}
      </div>
      {(localError || error) && <div className="error-box">{localError || error}</div>}
    </form>
  );
}
