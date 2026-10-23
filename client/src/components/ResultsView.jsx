import React from 'react';
import {
  AuditPanel,
  ContextPanel,
  DiagnosticsPanel,
  FindingGroups,
  OpenSetCard,
  RecordedBanner,
  ReportDownloads,
  SignalMeter,
  SkippedList,
  SummaryBanner,
  TranscriptPanel,
} from './Results.jsx';

// Renders a normalized report from the API, or a labelled recorded sample.
export function ResultsView({ report, sample = null, media = null }) {
  const transcriptFinding = report.findings.find((f) => f.evidence?.transcript);
  return (
    <div className="fade-in">
      {sample && <RecordedBanner sample={sample} />}
      <div className="summary">
        <SummaryBanner report={report} />
        <SignalMeter report={report} />
      </div>
      <div style={{ marginTop: 14 }}>
        <OpenSetCard openSet={report.open_set} />
      </div>
      {media}
      <div className="panel" style={{ marginTop: 14 }}>
        <span className="eyebrow">Itemized findings</span>
        <h3 style={{ marginTop: 6 }}>By domain, then technique, then engine</h3>
        <FindingGroups report={report} />
      </div>
      {transcriptFinding && (
        <div className="panel" style={{ marginTop: 14 }}>
          <span className="eyebrow">Transcript · {transcriptFinding.provenance.engine_version}</span>
          <h3 style={{ marginTop: 6 }}>What was said</h3>
          <TranscriptPanel transcript={transcriptFinding.evidence.transcript} />
        </div>
      )}
      <div className="grid grid-2" style={{ marginTop: 14 }}>
        <ContextPanel context={report.context} />
        <div>
          <SkippedList skipped={report.skipped} />
          <DiagnosticsPanel diagnostics={report.diagnostics} />
        </div>
      </div>
      <div style={{ marginTop: 14 }}>
        <AuditPanel audit={report.audit} />
      </div>
      <div className="note-banner" style={{ marginTop: 14 }}>
        <b>Note:</b> {report.standing_note} {report.disclaimer}
      </div>
      <div style={{ marginTop: 14 }}>
        <ReportDownloads report={report} recorded={Boolean(sample)} />
      </div>
    </div>
  );
}
