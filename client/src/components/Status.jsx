import React from 'react';
import { Chip, PlannedChip, Skeleton } from './common.jsx';

const DOT = {
  Live: 'live',
  'Adapter ready, service offline': 'offline',
  'Awaiting model/SDK': 'awaiting',
};

// Modules described in the design that are not built yet.
const PLANNED = ['Layer 1 CLIP detector', 'Open-set (OOD) scoring', 'Generator attribution', 'Calibration', 'Claim adjudication'];

export function Hero({ engines, limits }) {
  const live = engines?.engines.filter((e) => e.status === 'Live').length;
  const total = engines?.engines.length;
  return (
    <header className="hero container">
      <span className="eyebrow">Synthetic media forensics · Layer 2</span>
      <h1>
        Every engine, <span className="grad">its own finding.</span>
        <br />
        Never a fused score.
      </h1>
      <p className="lead">
        TraceFrame sends a video to independent detectors and shows what each one checked, what it found and how
        sure it is, including when it could not tell.{' '}
        {engines
          ? `${live} ${live === 1 ? 'engine is' : 'engines are'} live right now; unfinished modules are tagged Planned.`
          : 'Unfinished modules are tagged Planned.'}
      </p>
      <div className="stats">
        <div className="stat">
          <b>{engines ? `${live} of ${total}` : '…'}</b>
          <span>engines live now (health-checked)</span>
        </div>
        <div className="stat">
          <b>Raw</b>
          <span>every score shown uncalibrated, as the model output it</span>
        </div>
        <div className="stat">
          <b>{limits ? `${limits.max_upload_mb} MB` : '…'}</b>
          <span>upload limit</span>
        </div>
        <div className="stat">
          <b>0</b>
          <span>fused scores or REAL/FAKE labels</span>
        </div>
      </div>
      <div className="planned-row">
        <small>In progress:</small>
        {PLANNED.map((name) => (
          <Chip key={name} kind="planned">
            {name} · Planned
          </Chip>
        ))}
      </div>
    </header>
  );
}

export function EngineStatusPanel({ engines, error, onRefresh }) {
  return (
    <div className="panel">
      <div className="section-head">
        <div>
          <span className="eyebrow">Live health checks</span>
          <h3 style={{ marginTop: 4 }}>Engine status</h3>
        </div>
        <button type="button" className="btn ghost small" onClick={onRefresh}>
          Refresh
        </button>
      </div>
      {error && <div className="error-box">Could not reach the API for engine status: {error}</div>}
      {!engines && !error && (
        <div className="status-list">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height={44} />
          ))}
        </div>
      )}
      {engines && (
        <div className="status-list">
          {engines.engines.map((e) => (
            <div className="status-row" key={e.id}>
              <span className={`dot ${DOT[e.status] ?? ''}`} />
              <div style={{ minWidth: 0 }}>
                <div className="name">{e.label}</div>
                <small className="mono">{e.id}</small>
              </div>
              <div className="state">
                {e.status}
                {e.status === 'Awaiting model/SDK' && (
                  <>
                    {' '}
                    <PlannedChip />
                  </>
                )}
                <br />
                <small>{e.detail}</small>
              </div>
            </div>
          ))}
        </div>
      )}
      {engines && (
        <small style={{ display: 'block', marginTop: 10 }}>
          Checked {new Date(engines.checked_at).toLocaleTimeString()} · refreshes every 30 s
        </small>
      )}
    </div>
  );
}
