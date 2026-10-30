// C2PA Content Credentials verification, via the official c2patool.
//
// Reads signed provenance only. Verdict mapping:
//   valid, intact manifest                 -> NOT_DETECTED (the credentials verify; this says nothing about whether the content is true)
//   no manifest, unsupported format,
//   invalid / tampered manifest, tool error -> INCONCLUSIVE, with the reason
// It never returns DETECTED (normalize.js enforces that too): absence of credentials is not
// evidence of forgery, and a broken manifest means "cannot verify", not "fake".
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const C2PA_LIMITATIONS = [
  'Absence of Content Credentials is not evidence of forgery or manipulation. Most genuine video carries none, and platforms and editors routinely strip them.',
  'NOT_DETECTED here means only that a manifest is present and its signature and hashes verify. It shows who signed the claim and that the file is unchanged since signing; it does not show that the content is truthful.',
  'No trust list is configured, so a signer is reported as "valid but not on a trust list" unless c2patool reports it as trusted. An untrusted signer proves integrity since signing, not the signer\'s identity.',
  'This engine cannot report DETECTED. A manifest that fails verification is reported as unverifiable, not as a forgery.',
  'Formats c2patool cannot read (for example WebM) are reported as unverifiable.',
];

// IPTC digital source types that declare machine-made content. Surfaced, never turned into DETECTED.
const AI_SOURCE_TYPES = ['trainedAlgorithmicMedia', 'compositeWithTrainedAlgorithmicMedia', 'algorithmicMedia', 'compositeSynthetic'];

const text = (value, max = 160) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

function actionsOf(manifest) {
  const actions = [];
  for (const assertion of manifest.assertions ?? []) {
    if (!String(assertion.label ?? '').startsWith('c2pa.actions')) continue;
    for (const action of assertion.data?.actions ?? []) {
      actions.push({ action: text(action.action, 60), source: text(action.digitalSourceType, 200)?.split('/').pop() ?? null });
    }
  }
  return actions;
}

// Pure: c2patool exit code, stdout and stderr -> engine response. `file` is stripped from messages.
export function interpretC2pa({ code = 0, stdout = '', stderr = '' }, file = '') {
  const base = { model_version: 'c2patool (C2PA Content Credentials)', limitations: C2PA_LIMITATIONS };
  const clean = (s) => (file ? String(s).split(file).join('the file') : String(s)).replace(/\s+/g, ' ').trim().slice(0, 200);
  const inconclusive = (finding, extra = {}) => ({ ...base, outcome: 'INCONCLUSIVE', finding, evidence: [], ...extra });

  if (!stdout.trim()) {
    const message = clean(stderr || `c2patool exited with code ${code}`);
    if (/no claim found|no c2pa|jumbf not found|no manifest/i.test(message)) {
      return inconclusive('No Content Credentials found in this file. Absence of credentials is not evidence of forgery or manipulation.', {
        evidence: [{ metric: 'c2pa manifest', value: 'absent' }],
      });
    }
    if (/unsupported file type/i.test(message)) {
      return inconclusive('This file format cannot be read by the C2PA verifier, so provenance could not be checked.', {
        evidence: [{ metric: 'c2pa manifest', value: 'unverifiable: unsupported format' }],
      });
    }
    return inconclusive(`C2PA verification could not complete: ${message}.`, { evidence: [{ metric: 'c2pa manifest', value: 'unverifiable: tool error' }] });
  }

  let store;
  try {
    store = JSON.parse(stdout);
  } catch {
    return inconclusive('C2PA verification returned output that could not be read.', { evidence: [{ metric: 'c2pa manifest', value: 'unverifiable: unreadable output' }] });
  }
  const manifest = store.manifests?.[store.active_manifest] ?? null;
  const state = text(store.validation_state, 20) ?? 'Unknown';
  const failures = (store.validation_status ?? []).map((s) => text(s.code, 80)).filter(Boolean);
  const hard = failures.filter((f) => f !== 'signingCredential.untrusted');
  const signer = manifest?.signature_info ?? {};
  const actions = manifest ? actionsOf(manifest) : [];
  const declaredAi = actions.map((a) => a.source).filter((s) => AI_SOURCE_TYPES.includes(s));
  const evidence = [
    { metric: 'c2pa manifest', value: 'present' },
    { metric: 'c2pa validation state', value: state },
    ...(text(signer.issuer) ? [{ metric: 'c2pa signer issuer', value: text(signer.issuer) }] : []),
    ...(text(signer.common_name) ? [{ metric: 'c2pa signer', value: text(signer.common_name) }] : []),
    ...(manifest?.claim_generator_info?.[0]?.name ? [{ metric: 'c2pa claim generator', value: text(manifest.claim_generator_info[0].name) }] : []),
    ...actions.slice(0, 6).map((a) => ({ metric: 'c2pa action', value: [a.action, a.source].filter(Boolean).join(' / ') })),
    ...(failures.length ? [{ metric: 'c2pa validation codes', value: failures.slice(0, 6).join(', ') }] : []),
  ];

  if ((state === 'Valid' || state === 'Trusted') && hard.length === 0) {
    const trust = state === 'Trusted' ? 'signed by a trusted issuer' : 'valid, but the signing certificate is not on a trust list';
    const warnings = declaredAi.length
      ? [`The manifest itself declares machine-generated or composited content (${[...new Set(declaredAi)].join(', ')}). NOT_DETECTED here only means the credentials are intact.`]
      : [];
    return {
      ...base,
      outcome: 'NOT_DETECTED',
      finding: `A Content Credentials manifest is present and intact (${trust}). This shows the file is unchanged since it was signed, not that its content is true.`,
      evidence,
      warnings,
    };
  }
  return inconclusive(
    `A Content Credentials manifest is present but could not be verified (state ${state}${hard.length ? `: ${hard.slice(0, 4).join(', ')}` : ''}). Unverifiable credentials are not evidence of forgery.`,
    { evidence },
  );
}

export class C2paUnavailable extends Error {}

export async function verifyC2pa(file, { timeoutMs = 25000, exec = run } = {}) {
  try {
    const { stdout, stderr } = await exec('c2patool', [file], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
    return interpretC2pa({ code: 0, stdout, stderr }, file);
  } catch (error) {
    if (error.code === 'ENOENT') throw new C2paUnavailable('c2patool is not installed');
    if (error.killed) throw new Error('c2patool timed out');
    return interpretC2pa({ code: typeof error.code === 'number' ? error.code : 1, stdout: error.stdout ?? '', stderr: error.stderr ?? error.message }, file);
  }
}
