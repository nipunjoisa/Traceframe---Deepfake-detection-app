import React from 'react';

const PILL_CLASS = {
  DETECTED: 'detected',
  NOT_DETECTED: 'not-detected',
  INCONCLUSIVE: 'inconclusive',
  TRANSCRIBED: 'informational',
  'YET TO BE FINISHED': 'pending',
};

export const outcomeLabel = (status) => String(status ?? '').replaceAll('_', ' ');

export function OutcomePill({ status }) {
  return <span className={`pill ${PILL_CLASS[status] ?? 'inconclusive'}`}>{outcomeLabel(status)}</span>;
}

export function Chip({ kind = '', children, title }) {
  return (
    <span className={`chip ${kind}`} title={title}>
      {children}
    </span>
  );
}

// `label` is "Recorded sample" or, in presenter mode, "Simulated".
export function RecordedChip({ label = 'Recorded sample' }) {
  return <Chip kind="recorded">● {label}</Chip>;
}

export function PlannedChip() {
  return <Chip kind="planned">Planned</Chip>;
}

export function Skeleton({ height = 16, width = '100%', style }) {
  return <div className="skeleton" style={{ height, width, ...style }} />;
}

export const seconds = (value) => (value === null || value === undefined ? '?' : `${Number(value).toFixed(1)}s`);
