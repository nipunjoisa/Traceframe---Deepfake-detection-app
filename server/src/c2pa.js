// C2PA Content Credentials verification, via the official c2patool.
//
// Reads signed provenance only. Verdict mapping:
//   valid manifest from a TRUSTED signer that DECLARES the content substantially AI-generated -> DETECTED.
//     This is the producer's signed declaration, not a pixel-based inference. A valid signature alone is
//     not enough: without a trust chain, such a manifest cannot be told apart from one attached to authentic
//     footage to discredit it, so an untrusted declaration is INCONCLUSIVE (quoted prominently).
//   valid, intact manifest otherwise (including "edited with AI tools") -> NOT_DETECTED; any AI-tool
//     declaration is reported verbatim
//   no manifest, unsupported format, invalid or tampered manifest, tool error -> INCONCLUSIVE
// Absence of credentials is never evidence of forgery. normalize.js allows DETECTED from this engine
// only when the response carries `declared_ai_generated: true` AND `signer_trusted: true`.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const C2PA_LIMITATIONS = [
  'Absence of Content Credentials is not evidence of forgery or manipulation. Most genuine video carries none, and platforms and editors routinely strip them.',
  'DETECTED here requires BOTH a verified signature AND a trusted signer, and means the manifest declares the content to be substantially AI-generated. That is a signed declaration by the producer of the file, not a pixel-based inference; it says nothing about content that carries no manifest.',
  'A valid signature from an untrusted or unknown signer that declares AI generation is INCONCLUSIVE, with the declaration quoted: without a trust chain, such a manifest cannot be distinguished from one attached to authentic footage to discredit it.',
  'NOT_DETECTED means a manifest is present and verifies. It shows who signed the claim and that the file is unchanged since signing; it does not show that the content is truthful. Manifests that only record "edited with AI tools" are reported verbatim and stay NOT_DETECTED.',
  'Signers count as trusted only if their certificate chains to an anchor in the trust list configured by C2PA_TRUST_ANCHORS (passed to c2patool). With no trust list configured, no signer is trusted and DETECTED cannot occur. An untrusted signer proves integrity since signing, not the signer\'s identity.',
  'A manifest that fails verification, or a format c2patool cannot read (for example WebM), is reported as unverifiable, not as a forgery.',
];

// IPTC digital source types. Only an unmixed `trainedAlgorithmicMedia` is a declaration of substantially
// AI-generated content (DETECTED). The others record AI involvement in a mixed or edited asset and are
// reported verbatim (NOT_DETECTED).
const AI_GENERATED = 'trainedAlgorithmicMedia';
const AI_INVOLVED = ['compositeWithTrainedAlgorithmicMedia', 'algorithmicMedia', 'compositeSynthetic', 'trainedAlgorithmicData'];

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
  const inconclusive = (finding, extra = {}) => ({ ...base, outcome: 'INCONCLUSIVE', inconclusive_reason: 'unverifiable', finding, evidence: [], ...extra });

  if (!stdout.trim()) {
    const message = clean(stderr || `c2patool exited with code ${code}`);
    if (/no claim found|no c2pa|jumbf not found|no manifest/i.test(message)) {
      return inconclusive('No Content Credentials found in this file. Absence of credentials is not evidence of forgery or manipulation.', {
        inconclusive_reason: 'absent',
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
    const who = [text(signer.common_name), text(signer.issuer)].filter(Boolean).join(', issuer ') || 'unnamed signer';
    const declaredGenerated = actions.filter((a) => a.source === AI_GENERATED);
    const involved = actions.filter((a) => AI_INVOLVED.includes(a.source));
    const verbatim = (list) => list.map((a) => [a.action, a.source].filter(Boolean).join(' / ')).join('; ');
    const trusted = state === 'Trusted';
    if (declaredGenerated.length && trusted) {
      return {
        ...base,
        outcome: 'DETECTED',
        declared_ai_generated: true,
        signer_trusted: true,
        finding: `Signed declaration: a verified Content Credentials manifest from a trusted signer states this content is AI-generated (${verbatim(declaredGenerated)}), signed by ${who}. This is a declaration by the producer of the file, not a pixel-based inference.`,
        evidence: [{ metric: 'c2pa declaration', value: verbatim(declaredGenerated) }, ...evidence],
      };
    }
    if (declaredGenerated.length) {
      return inconclusive(
        `DECLARATION QUOTED: "${verbatim(declaredGenerated)}", signed by ${who}. The signature is valid but the signer is not trusted (${trust}). Without a trust chain, a manifest declaring AI generation cannot be distinguished from one attached to authentic footage to discredit it, so this is not reported as DETECTED.`,
        { inconclusive_reason: 'untrusted_declaration', declared_ai_generated: true, signer_trusted: false, evidence: [{ metric: 'c2pa declaration (untrusted signer)', value: verbatim(declaredGenerated) }, ...evidence] },
      );
    }
    return {
      ...base,
      outcome: 'NOT_DETECTED',
      finding: `A Content Credentials manifest is present and intact (${trust}; signer ${who}). This shows the file is unchanged since it was signed, not that its content is true.${involved.length ? ` The manifest records AI involvement, reported verbatim: ${verbatim(involved)}.` : ''}`,
      evidence,
    };
  }
  return inconclusive(
    `A Content Credentials manifest is present but could not be verified (state ${state}${hard.length ? `: ${hard.slice(0, 4).join(', ')}` : ''}). Unverifiable credentials are not evidence of forgery.`,
    { evidence },
  );
}

export class C2paUnavailable extends Error {}

// Trust list: C2PA_TRUST_ANCHORS (PEM file or URL), optional C2PA_TRUST_CONFIG (EKUs) and C2PA_ALLOWED_LIST.
// Without one, no signer is trusted. We deliberately do not ship or auto-download a trust list: which
// issuers to trust is a decision for the operator.
export function c2paArgs(file, env = process.env) {
  const trust = [];
  if (env.C2PA_TRUST_ANCHORS) trust.push('--trust_anchors', env.C2PA_TRUST_ANCHORS);
  if (env.C2PA_TRUST_CONFIG) trust.push('--trust_config', env.C2PA_TRUST_CONFIG);
  if (env.C2PA_ALLOWED_LIST) trust.push('--allowed_list', env.C2PA_ALLOWED_LIST);
  return trust.length ? [file, 'trust', ...trust] : [file];
}

export async function verifyC2pa(file, { timeoutMs = 25000, exec = run, env = process.env } = {}) {
  try {
    const { stdout, stderr } = await exec('c2patool', c2paArgs(file, env), { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
    return interpretC2pa({ code: 0, stdout, stderr }, file);
  } catch (error) {
    if (error.code === 'ENOENT') throw new C2paUnavailable('c2patool is not installed');
    if (error.killed) throw new Error('c2patool timed out');
    return interpretC2pa({ code: typeof error.code === 'number' ? error.code : 1, stdout: error.stdout ?? '', stderr: error.stderr ?? error.message }, file);
  }
}
