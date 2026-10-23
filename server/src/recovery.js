// Jobs run in-process, so any job still QUEUED or PROCESSING when the server
// starts was interrupted by a restart and will never finish on its own.
export const INTERRUPTED_REASON =
  'Interrupted: the server restarted while this analysis was in progress. Please upload the video again.';

export async function recoverInterruptedJobs(Analysis) {
  const { modifiedCount } = await Analysis.updateMany(
    { status: { $in: ['QUEUED', 'PROCESSING'] } },
    { status: 'FAILED', error: INTERRUPTED_REASON },
  );
  return modifiedCount;
}
