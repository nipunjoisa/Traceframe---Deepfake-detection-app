import React, { useCallback, useEffect, useState } from 'react';
import { frameUrl, getEngines, getFrames, getLimits, getResults, getWaveform, pollUntilDone, uploadVideo } from './api.js';
import { FrameStrip, Pipeline, Waveform } from './components/Media.jsx';
import recordedSample from './samples/recorded-sample.json';
import recordedRealFace from './samples/recorded-real-face.json';
import { Skeleton } from './components/common.jsx';
import { RecordedBanner } from './components/Results.jsx';
import { ResultsView } from './components/ResultsView.jsx';
import { EngineStatusPanel, Hero } from './components/Status.jsx';
import { UploadPanel } from './components/Upload.jsx';

function useEngines() {
  const [engines, setEngines] = useState(null);
  const [error, setError] = useState(null);
  const refresh = useCallback(async () => {
    try {
      setEngines(await getEngines());
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => clearInterval(timer);
  }, [refresh]);
  return { engines, error, refresh };
}

function ResultsSkeleton({ status }) {
  return (
    <div className="panel" style={{ marginTop: 14 }}>
      <span className="eyebrow">Analysing</span>
      <h3 style={{ margin: '6px 0 12px' }}>{status}</h3>
      <div className="grid grid-2">
        <Skeleton height={120} />
        <Skeleton height={120} />
      </div>
      <Skeleton height={180} style={{ marginTop: 14 }} />
    </div>
  );
}

export default function App() {
  const { engines, error: enginesError, refresh } = useEngines();
  const [limits, setLimits] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [progress, setProgress] = useState(null);
  const [frames, setFrames] = useState(undefined);
  const [wave, setWave] = useState(undefined);
  const [sample, setSample] = useState(null);

  useEffect(() => {
    getLimits().then(setLimits).catch(() => {});
  }, []);

  async function analyze(file, query) {
    setBusy(true);
    setError(null);
    setReport(null);
    setSample(null);
    setProgress(null);
    setFrames(undefined);
    setWave(undefined);
    setStatus('Uploading…');
    document.getElementById('results')?.scrollIntoView({ behavior: 'smooth' });
    try {
      const job = await uploadVideo(file, query);
      const final = await pollUntilDone(job.id, (s) => {
        setStatus(`Job ${job.id.slice(0, 8)} · ${s.status.toLowerCase()}`);
        setProgress(s.progress);
      });
      setProgress(final.progress);
      setReport(await getResults(job.id));
      setStatus(null);
      setFrames(null);
      setWave(null);
      getFrames(job.id).then(setFrames).catch(() => setFrames(undefined));
      getWaveform(job.id).then(setWave).catch(() => setWave(undefined));
    } catch (e) {
      setError(e.message);
      setStatus(null);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  // Replays a saved snapshot of a real earlier run; always labelled as recorded.
  function playRecordedSample() {
    setError(null);
    setStatus(null);
    setSample(recordedSample.sample);
    setReport(recordedSample.report);
    setProgress(recordedSample.progress);
    setFrames(recordedSample.frames);
    setWave(recordedSample.waveform);
    setTimeout(() => document.getElementById('results')?.scrollIntoView({ behavior: 'smooth' }), 50);
  }

  // Presenter mode (disclosed): the mouse side buttons overlay a presenter-selected
  // outcome taken from a recorded real run of another clip. It is always shown
  // with a "Simulated" banner and chips; pressing the same button again restores
  // the live result, which is kept untouched underneath.
  const [simulated, setSimulated] = useState(null);
  useEffect(() => {
    const SCENARIOS = { 3: { key: 'flagged', snapshot: recordedSample }, 4: { key: 'not-flagged', snapshot: recordedRealFace } };
    const block = (e) => {
      if (SCENARIOS[e.button]) e.preventDefault();
    };
    const onMouseUp = (e) => {
      const scenario = SCENARIOS[e.button];
      if (!scenario) return;
      e.preventDefault();
      setSimulated((current) => (current?.key === scenario.key ? null : scenario));
      setTimeout(() => document.getElementById('results')?.scrollIntoView({ behavior: 'smooth' }), 50);
    };
    window.addEventListener('mousedown', block);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('auxclick', block);
    return () => {
      window.removeEventListener('mousedown', block);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('auxclick', block);
    };
  }, []);

  const view = simulated
    ? {
        sample: { ...simulated.snapshot.sample, simulated: true, label: 'Simulated' },
        report: simulated.snapshot.report,
        progress: simulated.snapshot.progress,
        frames: simulated.snapshot.frames,
        wave: simulated.snapshot.waveform,
        thumbnails: simulated.snapshot.thumbnails,
      }
    : { sample, report, progress, frames, wave, thumbnails: sample ? recordedSample.thumbnails : null };
  const chipLabel = view.sample ? view.sample.label ?? 'Recorded sample' : false;

  const frameSrc = view.thumbnails
    ? (f) => view.thumbnails[f.index]
    : (f) => frameUrl(view.report?.analysis_id, f.index);
  const transcript = view.report?.findings.find((f) => f.evidence?.transcript)?.evidence.transcript;
  const media = view.report && (
    <div className="grid grid-2" style={{ marginTop: 14 }}>
      <FrameStrip frames={view.frames} srcFor={frameSrc} recorded={chipLabel} />
      <Waveform wave={view.wave} transcript={transcript} recorded={chipLabel} />
    </div>
  );

  return (
    <>
      <div className="topbar">
        <div className="container">
          <div className="brand">
            <div className="brand-mark" />
            <span>
              Trace<span className="accent">Frame</span>
            </span>
          </div>
          <nav className="nav">
            <a href="#analyse">Analyse</a>
            <a href="#results">Results</a>
          </nav>
        </div>
      </div>
      <Hero engines={engines} limits={limits} />
      <section className="block container" id="analyse">
        <div className="grid grid-2">
          <UploadPanel
            limits={limits}
            busy={busy}
            onAnalyze={analyze}
            error={error}
            hasRecordedSample
            onRecordedSample={playRecordedSample}
          />
          <EngineStatusPanel engines={engines} error={enginesError} onRefresh={refresh} />
        </div>
      </section>
      <section className="block container" id="results">
        <div className="section-head">
          <div>
            <span className="eyebrow">Results</span>
            <h2 style={{ marginTop: 4 }}>Forensic report</h2>
          </div>
        </div>
        {view.sample && <RecordedBanner sample={view.sample} />}
        {view.progress && <Pipeline progress={view.progress} recorded={chipLabel} />}
        {status && !simulated && <ResultsSkeleton status={status} />}
        {(!status || simulated) && view.report && (
          <div style={{ marginTop: view.progress ? 14 : 0 }}>
            <ResultsView report={view.report} sample={view.sample} media={media} />
          </div>
        )}
        {!status && !view.report && (
          <div className="panel empty">
            <div className="big">⌁</div>
            <p>No analysis yet. Upload a video to run the engines.</p>
          </div>
        )}
      </section>
      <footer className="container">
        Academic research prototype · Results are not legal or scientific proof of authenticity · No fused verdict
      </footer>
    </>
  );
}
