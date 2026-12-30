// A local stand-in for the Gemini REST API (Files API upload, file status, generateContent, delete), for tests only.
// It counts every call and keeps each generateContent body so tests can check exactly what was sent.
import http from 'node:http';

export const FORENSIC_ANSWER = {
  face_forgery: { faces_present: true, assessment: 'manipulation_signs', score: 0.82, observations: [{ timestamp: '00:01', description: 'Blurred boundary along the left jaw while the head turns.' }], rationale: 'The jaw boundary flickers between frames.' },
  full_scene: { assessment: 'no_generation_signs', score: 0.2, observations: [{ timestamp: '00:00', description: 'Background stays stable; shadows consistent.' }], rationale: 'The scene behaves physically.' },
};
export const SEMANTIC_ANSWER = {
  summary: 'A person in a suit speaks to the camera in front of a flag about an election date.',
  setting: { place: 'An office', place_basis: 'Desk and flag behind the speaker', time: 'not evident', time_basis: 'No date is shown' },
  people: [{ description: 'Adult in a dark suit at a desk', named_as: 'Jane Example', name_source: 'on_screen_text' }],
  speech: { language: 'English', gist: 'The speaker says the election has been moved.' },
  claims: [{ text: 'The election has been moved to next year.', speaker: 'the person at the desk', timestamp: '00:02', checkable: true }],
  on_screen_text: ['Jane Example, Minister'],
  intent: 'interview_or_speech',
  intent_basis: 'A single speaker addresses the camera.',
  contradictions: [],
  search_queries: ['election moved next year'],
};

export async function startMockGemini({ forensic = FORENSIC_ANSWER, semantic = SEMANTIC_ANSWER } = {}) {
  const state = { calls: 0, starts: 0, uploads: 0, polls: 0, generates: 0, deletes: 0, bodies: [], keys: new Set(), bytes: 0 };
  let port = 0;
  const server = http.createServer((req, res) => {
    state.calls += 1;
    if (req.headers['x-goog-api-key']) state.keys.add(req.headers['x-goog-api-key']);
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const send = (code, data, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(data)); };
      if (req.method === 'POST' && req.url === '/upload/v1beta/files') { state.starts += 1; return send(200, {}, { 'x-goog-upload-url': `http://127.0.0.1:${port}/upload-session/1` }); }
      if (req.method === 'POST' && req.url.startsWith('/upload-session/')) { state.uploads += 1; state.bytes += body.length; return send(200, { file: { name: 'files/mock1', uri: `http://127.0.0.1:${port}/v1beta/files/mock1`, mimeType: 'video/mp4', state: 'PROCESSING' } }); }
      if (req.method === 'GET' && req.url === '/v1beta/files/mock1') { state.polls += 1; return send(200, { name: 'files/mock1', uri: `http://127.0.0.1:${port}/v1beta/files/mock1`, mimeType: 'video/mp4', state: 'ACTIVE' }); }
      if (req.method === 'POST' && /:generateContent$/.test(req.url)) {
        state.generates += 1;
        const json = JSON.parse(body.toString() || '{}');
        state.bodies.push(json);
        const isSemantic = /describe what a video shows/i.test(json.systemInstruction?.parts?.[0]?.text ?? '');
        return send(200, { modelVersion: 'mock-gemini-1', candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(isSemantic ? semantic : forensic) }] } }] });
      }
      if (req.method === 'DELETE' && req.url === '/v1beta/files/mock1') { state.deletes += 1; return send(200, {}); }
      return send(404, { error: { code: 404, message: 'not found' } });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  return { port, base: `http://127.0.0.1:${port}`, state, stop: () => new Promise((r) => server.close(r)) };
}
