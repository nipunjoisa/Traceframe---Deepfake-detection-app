import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Analysis from '../src/models/Analysis.js';
import { recoverInterruptedJobs, INTERRUPTED_REASON } from '../src/recovery.js';

// Uses a throwaway database on the local MongoDB; skipped if none is running.
const uri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/traceframe_test';
let connected = false;

before(async () => {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 1500 });
    connected = true;
    await Analysis.deleteMany({});
  } catch {
    connected = false;
  }
});

after(async () => {
  if (connected) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('startup recovery marks PROCESSING and QUEUED jobs as FAILED', async (t) => {
  if (!connected) return t.skip('MongoDB not available');
  const [processing, queued, done] = await Analysis.create([
    { status: 'PROCESSING' },
    { status: 'QUEUED' },
    { status: 'COMPLETED', result: {} },
  ]);

  assert.equal(await recoverInterruptedJobs(Analysis), 2);

  const reload = (doc) => Analysis.findById(doc._id).lean();
  for (const doc of [processing, queued]) {
    const job = await reload(doc);
    assert.equal(job.status, 'FAILED');
    assert.equal(job.error, INTERRUPTED_REASON);
  }
  assert.equal((await reload(done)).status, 'COMPLETED');
});
