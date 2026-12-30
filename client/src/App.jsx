import React, { useCallback, useEffect, useRef, useState } from 'react';
import { frameUrl, getFrames, getLimits, getResults, getWaveform, pollUntilDone, uploadVideo } from './api.js';
import { Header } from './Header.jsx';
import { Home } from './Home.jsx';
import { Loading } from './Loading.jsx';
import { Results } from './Results.jsx';
import { engineRows } from './report.js';
import recordedSample from './samples/recorded-sample.json';

// view: 'home' | 'loading' | 'results'
export default function App() {
  const [view, setView] = useState('home');
  const [limits, setLimits] = useState(null);
  const [error, setError] = useState(null);
  const [run, setRun] = useState({ filename: '', videoUrl: null, stages: [], status: 'Uploading…' });
  const [result, setResult] = useState(null);
  const goRef = useRef(null);
  const urlRef = useRef(null);

  useEffect(() => { getLimits().then(setLimits).catch(() => {}); }, []);
  useEffect(() => () => urlRef.current && URL.revokeObjectURL(urlRef.current), []);

  const home = useCallback(() => { setView('home'); setError(null); }, []);

  async function analyze(file, query, sendToNvidia = false, sendToGemini = false) {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const videoUrl = URL.createObjectURL(file);
    urlRef.current = videoUrl;
    setError(null);
    setRun({ filename: file.name, videoUrl, stages: [], status: 'Uploading…' });
    setView('loading');
    try {
      const job = await uploadVideo(file, query, sendToNvidia, sendToGemini);
      const final = await pollUntilDone(job.id, (s) =>
        setRun((r) => ({ ...r, stages: s.progress || [], status: s.status.toLowerCase() })));
      setRun((r) => ({ ...r, stages: final.progress || r.stages }));
      const report = await getResults(job.id);
      // Frames and waveform are extracted by the server on request; the report renders without them.
      const [frames, wave] = await Promise.all([getFrames(job.id).catch(() => null), getWaveform(job.id).catch(() => null)]);
      setResult({ report, frames, wave, frameSrc: (f) => frameUrl(job.id, f.index), filename: file.name, videoUrl, recorded: false });
      setView('results');
    } catch (e) {
      setError(e.message);
      setView('home');
    }
  }

  function playSample() {
    setError(null);
    setResult({ report: recordedSample.report, frames: recordedSample.frames, wave: recordedSample.waveform, frameSrc: (f) => recordedSample.thumbnails[f.index], filename: recordedSample.sample.clip, videoUrl: null, recorded: true, sample: recordedSample.sample });
    setView('results');
  }

  const rows = result ? engineRows(result.report) : [];
  const fileMeta = result?.report.audit?.metadata;
  const durationS = Number(fileMeta?.duration_seconds) || undefined;

  return (
    <>
      <Header home={view === 'home'} onGo={(i) => (view === 'home' ? goRef.current?.(i) : (setView('home'), setTimeout(() => goRef.current?.(i), 50)))} onHome={home} />
      {view === 'home' && <Home limits={limits} error={error} onAnalyze={analyze} onSample={playSample} goRef={goRef} />}
      {view === 'loading' && <Loading {...run} />}
      {view === 'results' && result && (
        <Results report={result.report} frames={result.frames} frameSrc={result.frameSrc} wave={result.wave} rows={rows} summary={result.report.summary?.line} filename={result.filename} durationS={durationS}
          videoUrl={result.videoUrl} recorded={result.recorded} sample={result.sample} onRestart={home} />
      )}
    </>
  );
}
