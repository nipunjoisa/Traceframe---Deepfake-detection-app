// `npm run demo:ai[:local|:claude|:nvidia]`: the normal demo with the AI headline summary and the AI analyst summary
// switched on. It sets the feature flags and the provider and nothing else. API keys are never accepted as arguments or
// written anywhere: the hosted providers read their key from the shell you started this in.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const provider = process.argv[2];
if (!['stub', 'ollama', 'anthropic', 'nvidia'].includes(provider)) {
  console.error('Usage: demo-ai.mjs stub|ollama|anthropic|nvidia');
  process.exit(1);
}
if (provider === 'anthropic' && !process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is not set in this shell. In your own terminal run:\n\n  export ANTHROPIC_API_KEY=...\n\nthen run `npm run demo:ai:claude` again. The key is read from the environment at call time and is never stored or logged.');
  process.exit(1);
}
if (provider === 'nvidia' && !process.env.NVIDIA_API_KEY) {
  console.error('NVIDIA_API_KEY is not set in this shell. In your own terminal run:\n\n  export NVIDIA_API_KEY=...\n\nthen run `npm run demo:ai:nvidia` again. The key is read from the environment at call time and is never stored or logged. With it set, the upload screen offers NVIDIA per upload; only ticked uploads are sent.');
  process.exit(1);
}
// A headline summary belongs to no upload, so it cannot be opted in to: NVIDIA mode leaves it off.
process.env.NEWS_LLM_ENABLED = provider === 'nvidia' ? '0' : '1';
process.env.NEWS_LLM_PROVIDER = provider === 'nvidia' ? 'stub' : provider;
process.env.ANALYST_ENABLED = '1';
process.env.ANALYST_PROVIDER = provider;

const port = process.env.PORT || 8000;
try {
  const limits = await (await fetch(`http://localhost:${port}/api/v1/limits`, { signal: AbortSignal.timeout(1500) })).json();
  if ((provider === 'nvidia' ? limits.analyst_summary?.provider : limits.news_summary?.provider) !== provider) {
    console.error(`An API is already running on port ${port} ${limits.news_summary ? `with the ${limits.news_summary.provider} summariser` : 'with the AI summary OFF'}, so it would ignore this setting. Stop it (Ctrl+C in the terminal running \`npm run demo\`) and run this command again.`);
    process.exit(1);
  }
} catch {
  // nothing on the port: fine
}

let ollama = null;
if (provider === 'ollama') {
  const url = process.env.OLLAMA_URL || 'http://localhost:11434';
  const up = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
  if (!up) {
    console.log('Starting `ollama serve` (stopped again when you press Ctrl+C)…');
    ollama = spawn('ollama', ['serve'], { stdio: 'ignore' });
    ollama.on('error', () => console.error('Could not start ollama. Install it with `brew install ollama`.'));
    for (let i = 0; i < 20; i += 1) {
      if (await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  const stop = () => { try { ollama?.kill(); } catch {} };
  process.on('exit', stop);
}

await import(path.join(path.dirname(fileURLToPath(import.meta.url)), 'demo.mjs'));
