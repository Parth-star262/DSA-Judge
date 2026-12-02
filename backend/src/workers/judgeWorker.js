const { Queue, Worker, QueueEvents } = require('bullmq');
const { logger } = require('../middleware/logger');
const { getBullmqConnection } = require('../services/redis');
const prisma = require('../services/prisma');

const QUEUE_NAME = 'submission-judge';
const MAX_JOB_DURATION_MS = 8 * 60 * 1000;
const ACTIVE_VERDICTS = ['PENDING', 'COMPILING', 'RUNNING'];

// ── Redis connection config ────────────────────────────────────────────────────
const redisConnection = getBullmqConnection();

// ── Queue (used by submission route to enqueue jobs) ──────────────────────────
let submissionQueue = null;

const getQueue = () => {
  if (!submissionQueue) {
    submissionQueue = new Queue(QUEUE_NAME, {
      connection: redisConnection,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 100 },
      },
    });
    submissionQueue.on('error', (err) => {
      logger.error({ err: err.message, queue: QUEUE_NAME }, '[Queue] Redis connection error');
    });
    logger.info({ queue: QUEUE_NAME }, '[Queue] Submission queue initialized');
  }
  return submissionQueue;
};

// ── Queue Events (for SSE streaming in routes) ────────────────────────────────
let queueEvents = null;

const getQueueEvents = () => {
  if (!queueEvents) {
    queueEvents = new QueueEvents(QUEUE_NAME, { connection: redisConnection });
    queueEvents.on('error', (err) => {
      logger.error({ err: err.message, queue: QUEUE_NAME }, '[Queue] Event stream error');
    });
  }
  return queueEvents;
};

const processJudgeJob = async (job) => {
  const { judgeSubmission } = require('../services/submissionJudge');
  const { submissionId, userId, problemId, testCaseIds, problemSlug, code, language } = job.data;
  logger.info({ jobId: job.id, submissionId, problemId, problemSlug, language, attempt: job.attemptsMade + 1 }, '[Worker] Picked up submission');

  if (!submissionId) throw new Error('Judge job is missing its submission id');

  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: {
      id: true,
      verdict: true,
      score: true,
      passedCases: true,
      totalCases: true,
      executionTime: true,
      errorMessage: true,
    },
  });
  if (!submission) throw new Error(`Submission not found: ${submissionId}`);
  if (!ACTIVE_VERDICTS.includes(submission.verdict)) return submission;

  const problem = await prisma.problem.findUnique({
    where: problemId ? { id: problemId } : { slug: problemSlug },
    include: { testCases: true, scalingInputs: true },
  });

  if (!problem) {
    throw new Error(`Problem not found: ${problemId || problemSlug}`);
  }
  if (Array.isArray(testCaseIds)) {
    const queuedTestCaseIds = new Set(testCaseIds);
    problem.testCases = problem.testCases.filter(({ id }) => queuedTestCaseIds.has(id));
  }
  if (problem.testCases.length === 0) {
    throw new Error(`Problem ${problem.slug} has no test cases to judge`);
  }

  logger.info({ submissionId, testCaseCount: problem.testCases.length }, '[Worker] Loaded judging inputs');
  const controller = new AbortController();
  let timeout;
  const timeoutPromise = new Promise((_, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new Error(`Judge job exceeded the ${MAX_JOB_DURATION_MS / 1000}s execution limit`));
    }, MAX_JOB_DURATION_MS);
  });

  let result;
  try {
    const savedProgress = job.progress && typeof job.progress === 'object' && !Array.isArray(job.progress)
      ? { ...job.progress }
      : {};
    const saveProgress = async (changes) => {
      Object.assign(savedProgress, changes);
      await job.updateProgress({ ...savedProgress });
    };

    result = await Promise.race([
      judgeSubmission({
        submissionId,
        userId,
        problem,
        code,
        language,
        signal: controller.signal,
        resumeState: savedProgress,
        onStage: async (stage) => {
          logger.info({ submissionId, stage }, '[Worker] Judge stage');
          await saveProgress({ stage });
        },
        onCaseStart: async (index) => saveProgress({ inFlightCaseIndex: index }),
        onCaseResult: async (index, caseResult) => {
          const cases = Array.isArray(savedProgress.cases) ? [...savedProgress.cases] : [];
          cases[index] = caseResult;
          await saveProgress({ cases, inFlightCaseIndex: null });
        },
        onScalingStart: async (index) => saveProgress({ inFlightScalingIndex: index }),
        onScalingResult: async (index, scalingResult) => {
          const scalingResults = Array.isArray(savedProgress.scalingResults)
            ? [...savedProgress.scalingResults]
            : [];
          scalingResults[index] = scalingResult;
          await saveProgress({ scalingResults, inFlightScalingIndex: null });
        },
      }),
      timeoutPromise,
    ]);
  } finally {
    clearTimeout(timeout);
  }

  logger.info({ submissionId, verdict: result.verdict }, '[Worker] Submission judged');
  return result;
};

const handleJobFailure = async (job, err) => {
  if (!job) {
    logger.error({ err: err.message }, '[Worker] Job failed without job metadata');
    return;
  }

  const submissionId = job.data?.submissionId;
  if (!submissionId) {
    logger.error({ jobId: job.id, err: err.message }, '[Worker] Failed job has no submission id');
    return;
  }

  const maxAttempts = job.opts?.attempts || 1;
  const terminal = job.attemptsMade >= maxAttempts;
  try {
    const updated = await prisma.submission.updateMany({
      where: { id: submissionId, verdict: { in: ACTIVE_VERDICTS } },
      data: {
        verdict: terminal ? 'INTERNAL_ERROR' : 'PENDING',
        errorMessage: terminal ? err.message : null,
      },
    });
    if (updated.count === 0) {
      logger.warn({ jobId: job.id, submissionId }, '[Worker] Failure did not replace an already-final verdict');
      return;
    }
    logger[terminal ? 'error' : 'warn'](
      { jobId: job.id, submissionId, attempt: job.attemptsMade, maxAttempts, err: err.message },
      terminal ? '[Worker] Submission ended after retries' : '[Worker] Submission failed; retry scheduled'
    );
  } catch (updateError) {
    logger.error(
      { jobId: job.id, submissionId, err: updateError.message, originalError: err.message },
      '[Worker] Could not persist failed submission state'
    );
  }
};

// ── Worker (runs in a standalone process) ─────────────────────────────────────
const startWorker = () => {
  const concurrency = Number(process.env.JUDGE_CONCURRENCY || 1);
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error('JUDGE_CONCURRENCY must be a positive integer');
  }

  const worker = new Worker(
    QUEUE_NAME,
    processJudgeJob,
    {
      connection: redisConnection,
      concurrency,
    }
  );

  worker.on('ready', () => {
    logger.info({ queue: QUEUE_NAME, concurrency }, '[Worker] Connected and ready to consume jobs');
  });

  worker.on('active', (job) => {
    logger.info({ jobId: job.id, submissionId: job.data?.submissionId }, '[Worker] Job active');
  });

  worker.on('completed', (job, result) => {
    logger.info({ jobId: job.id, submissionId: job.data?.submissionId, verdict: result?.verdict }, '[Worker] Job completed');
  });

  worker.on('failed', (job, err) => {
    void handleJobFailure(job, err);
  });

  worker.on('error', (err) => {
    logger.error({ err: err.message, queue: QUEUE_NAME }, '[Worker] Worker error');
  });

  logger.info({ queue: QUEUE_NAME, concurrency }, '[Worker] Submission judge worker started');
  return worker;
};

module.exports = {
  getQueue,
  getQueueEvents,
  startWorker,
  processJudgeJob,
  handleJobFailure,
  MAX_JOB_DURATION_MS,
};
