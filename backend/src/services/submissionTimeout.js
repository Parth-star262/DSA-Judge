const prisma = require('./prisma');

const ACTIVE_VERDICTS = ['PENDING', 'COMPILING', 'RUNNING'];
const MAX_SUBMISSION_AGE_MS = 10 * 60 * 1000;
const TIMEOUT_MESSAGE = 'The judge did not finish this submission within 10 minutes. Please resubmit.';

const timeoutWhere = (submissionId, now) => ({
  ...(submissionId ? { id: submissionId } : {}),
  verdict: { in: ACTIVE_VERDICTS },
  submittedAt: { lt: new Date(now.getTime() - MAX_SUBMISSION_AGE_MS) },
});

const expireStaleSubmission = async (submissionId, now = new Date()) =>
  prisma.submission.updateMany({
    where: timeoutWhere(submissionId, now),
    data: { verdict: 'INTERNAL_ERROR', errorMessage: TIMEOUT_MESSAGE },
  });

const expireStaleSubmissions = async (now = new Date()) =>
  prisma.submission.updateMany({
    where: timeoutWhere(undefined, now),
    data: { verdict: 'INTERNAL_ERROR', errorMessage: TIMEOUT_MESSAGE },
  });

const startSubmissionReaper = (logger) => {
  const sweep = async () => {
    try {
      const { count } = await expireStaleSubmissions();
      if (count > 0) {
        logger.error({ count, maxAgeMs: MAX_SUBMISSION_AGE_MS }, '[Submit] Expired stale submissions');
      }
    } catch (error) {
      logger.error({ err: error.message }, '[Submit] Could not expire stale submissions');
    }
  };

  void sweep();
  const timer = setInterval(() => void sweep(), 30_000);
  timer.unref();
  return () => clearInterval(timer);
};

module.exports = {
  expireStaleSubmission,
  expireStaleSubmissions,
  startSubmissionReaper,
  MAX_SUBMISSION_AGE_MS,
  TIMEOUT_MESSAGE,
};
