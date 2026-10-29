import React, { useEffect, useRef } from 'react';
import { useBrain } from './useBrain.js';

// Live progress from the real pipeline: one chip per stage, percentage = finished stages.
const FINISHED = ['done', 'unavailable', 'skipped', 'failed'];

export function Loading({ filename, videoUrl, stages, status }) {
  const canvas = useRef(null);
  const brain = useBrain(canvas, {
    scan: true, spin: 0.38,
    frames: [{ x: innerWidth < 900 ? 0 : 0.44, y: innerWidth < 900 ? 0.25 : -0.02, scale: innerWidth < 900 ? 1 : 1.2, dim: innerWidth < 900 ? 0.4 : 1 }],
  });
  const list = stages || [];
  const finished = list.filter((s) => FINISHED.includes(s.state)).length;
  const pct = list.length ? Math.round((finished / list.length) * 100) : 0;
  const active = list.find((s) => s.state === 'running');
  const phase = active ? active.label : status || 'Starting';
  const prev = useRef(0);
  useEffect(() => { if (finished > prev.current) brain.current?.pulse(); prev.current = finished; }, [finished, brain]);

  return (
    <>
      <canvas id="stage" ref={canvas} aria-hidden="true" />
      <main className="page load">
        <section className="load-left" aria-live="polite">
          <div className={`video-frame scanning fade-up ${videoUrl ? '' : 'no-video'}`}>
            {videoUrl && <video src={videoUrl} muted playsInline autoPlay loop preload="auto" />}
            <i className="br tl" /><i className="br tr" /><i className="br bl" /><i className="br brr" />
            <span className="scanline" aria-hidden="true" />
          </div>
          <p className="t-caption c-ash">{filename}</p>
          <p className="t-label c-amber phase tick" key={phase}>{phase}</p>
          <div className="pct" aria-hidden="true"><span>{pct}</span><small>%</small></div>
          <span className="sr-only">Analyzing your clip</span>
          <div className="progress-track" role="progressbar" aria-label="Analysis progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct}>
            <div className="progress-bar" style={{ transform: `scaleX(${pct / 100})` }} />
          </div>
          <ul className="chips">
            {list.map((s) => (
              <li key={s.key} className="chip" data-state={s.state === 'running' ? 'active' : FINISHED.includes(s.state) ? 'done' : 'idle'}>
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.4 4.8 9 10 3.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                <span>{s.label}</span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
