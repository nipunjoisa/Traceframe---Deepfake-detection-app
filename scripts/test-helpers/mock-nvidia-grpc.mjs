// Local stand-in for NVIDIA's hosted detector, for tests only. It speaks NVIDIA's published proto on loopback and counts
// calls. The adapter marks any answer from a loopback target as test data on the card. It never contacts NVIDIA.
//   node scripts/test-helpers/mock-nvidia-grpc.mjs <grpcPort> <httpPort>   (GET http://127.0.0.1:<httpPort>/calls)
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'server', 'package.json'));
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

export async function startMockNvidia({ grpcPort = 0, probability = 0.62 } = {}) {
  const definition = protoLoader.loadSync('nvidia/maxine/syntheticvideodetector/v1/syntheticvideodetector.proto', { includeDirs: [path.join(root, 'server/src/protos')], keepCase: true, longs: Number, defaults: true, oneofs: true });
  const { SyntheticVideoDetectorService } = grpc.loadPackageDefinition(definition).nvidia.maxine.syntheticvideodetector.v1;
  const state = { calls: 0, bytes: 0 };
  const server = new grpc.Server();
  server.addService(SyntheticVideoDetectorService.service, {
    DetectSyntheticVideo(call) {
      state.calls += 1;
      call.on('data', (m) => { state.bytes += m.video_file_data.length; });
      call.on('error', () => {});
      call.on('end', () => {
        call.write({ final_result: { logit: Math.log(probability / (1 - probability)), probability, csv_data: '', total_clips: 3 } });
        call.end();
      });
    },
  });
  const port = await new Promise((resolve, reject) => server.bindAsync(`127.0.0.1:${grpcPort}`, grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  return { port, state, stop: () => server.forceShutdown() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mock = await startMockNvidia({ grpcPort: Number(process.argv[2] || 50061) });
  http.createServer((_, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(mock.state)); }).listen(Number(process.argv[3] || 50062), '127.0.0.1');
  console.log(`mock NVIDIA gRPC on 127.0.0.1:${mock.port}`);
}
