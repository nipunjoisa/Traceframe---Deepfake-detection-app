import React, { useCallback, useEffect, useState } from 'react';
import { getEngines, getLimits, getResults, pollUntilDone, uploadVideo } from './api.js';
import { Skeleton } from './components/common.jsx';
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
    <div className="panel">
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

  useEffect(() => {
    getLimits().then(setLimits).catch(() => {});
  }, []);

  async function analyze(file, query) {
    setBusy(true);
    setError(null);
    setReport(null);
    setStatus('Uploading…');
    document.getElementById('results')?.scrollIntoView({ behavior: 'smooth' });
    try {
      const job = await uploadVideo(file, query);
      await pollUntilDone(job.id, (s) => setStatus(`Job ${job.id.slice(0, 8)} · ${s.status.toLowerCase()}`));
      setReport(await getResults(job.id));
      setStatus(null);
    } catch (e) {
      setError(e.message);
      setStatus(null);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  return (
    <>
      <div className="topbar">
        <div className="container">
          <div className="brand">
            <div className="brand-mark" /> Trace<span>Frame</span>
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
          <UploadPanel limits={limits} busy={busy} onAnalyze={analyze} error={error} />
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
        {status && <ResultsSkeleton status={status} />}
        {!status && report && <ResultsView report={report} />}
        {!status && !report && (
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
