const crypto = require('crypto');
const express = require('express');
const prisma = require('../services/prisma');
const { auth } = require('../middleware/auth');
const { compileCode, executeCode, LANGUAGE_CONFIG } = require('../services/jdoodle');
const { buildExecutableCode, compareOutput } = require('../services/codeHarness');
const { estimateSpaceComplexity, getOptimalSpaceComplexity } = require('../services/spaceComplexity');
const { getQueue, getQueueEvents } = require('../workers/judgeWorker');
const { submissionLimiter } = require('../middleware/security');
const { getSubmissionResult } = require('../services/redis');
const { expireStaleSubmission } = require('../services/submissionTimeout');

const router = express.Router();

// POST /api/submissions — enqueue submission (async judging)
router.post('/', auth, submissionLimiter, async (req, res) => {
  let submission = null;
  try {
    const { problemSlug, code, language } = req.body;
    req.log.info({ problemSlug, language, userId: req.user.id }, '[Submit] Request received');

    if (!problemSlug || !code || !language)
      return res.status(400).json({ error: 'problemSlug, code, language required' });
    if (!LANGUAGE_CONFIG[language]) {
      return res.status(400).json({ error: `Unsupported language: ${language}` });
    }

    const problem = await prisma.problem.findUnique({
      where: { slug: problemSlug },
      select: { id: true, slug: true, testCases: { select: { id: true } } },
    });
    if (!problem) return res.status(404).json({ error: 'Problem not found' });

    // Create submission in DB (PENDING)
    submission = await prisma.submission.create({
      data: {
        userId: req.user.id,
        problemId: problem.id,
        code,
        language,
        verdict: 'PENDING',
        totalCases: problem.testCases.length,
      },
    });

    // Enqueue job for async judging
    const queue = getQueue();
    await queue.add(
      'judge',
      {
        submissionId: submission.id,
        userId: req.user.id,
        problemId: problem.id,
        testCaseIds: problem.testCases.map(({ id }) => id),
        problemSlug,
        code,
        language,
      },
      { jobId: submission.id } // Use submissionId as jobId for easy SSE lookup
    );

    req.log.info({ submissionId: submission.id }, '[Submit] Enqueued for judging');
    res.status(202).json({ submissionId: submission.id, status: 'QUEUED', verdict: 'PENDING' });
  } catch (err) {
    if (submission) {
      try {
        await prisma.submission.update({
          where: { id: submission.id },
          data: { verdict: 'INTERNAL_ERROR', errorMessage: err.message },
        });
      } catch (updateError) {
        req.log.error(
          { submissionId: submission.id, err: updateError.message },
          '[Submit] Could not persist enqueue failure'
        );
      }
    }
    req.log.error({ submissionId: submission?.id, err: err.message }, '[Submit] Failed to enqueue');
    res.status(submission ? 503 : 500).json({
      submissionId: submission?.id,
      verdict: submission ? 'INTERNAL_ERROR' : undefined,
      error: err.message,
    });
  }
});

// GET /api/submissions/:id/stream — SSE: streams live verdict updates
router.get('/:id/stream', auth, async (req, res) => {
  const submissionId = req.params.id;
  try {
    await expireStaleSubmission(submissionId);
  } catch (err) {
    req.log.error({ submissionId, err: err.message }, '[Submit] Could not check submission timeout');
    return res.status(503).json({ error: 'Unable to check submission status' });
  }
  const cachedResult = await getSubmissionResult(submissionId);
  if (cachedResult) {
    if (cachedResult.userId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    const { userId: _userId, ...result } = cachedResult;
    res.write(`data: ${JSON.stringify({ type: 'complete', result })}\n\n`);
    return res.end();
  }

  // Verify submission belongs to user
  const submission = await prisma.submission.findUnique({ where: { id: submissionId } });
  if (!submission) return res.status(404).json({ error: 'Submission not found' });
  if (submission.userId !== req.user.id && req.user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Forbidden' });
  }

  // If already terminal, return immediately. RUNNING is still streamable.
  const terminalVerdicts = [
    'ACCEPTED',
    'PARTIAL',
    'WRONG_ANSWER',
    'TLE',
    'MEMORY_LIMIT_EXCEEDED',
    'RUNTIME_ERROR',
    'COMPILATION_ERROR',
    'INTERNAL_ERROR',
  ];
  if (terminalVerdicts.includes(submission.verdict)) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.write(`data: ${JSON.stringify({ type: 'complete', submission })}\n\n`);
    return res.end();
  }

  // Set up SSE
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering

  const send = (data) => {
    if (!res.writableEnded && !res.destroyed) {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    }
  };

  // Heartbeat every 5s to keep connection alive
  const heartbeat = setInterval(() => send({ type: 'heartbeat' }), 5000);
  let timeout;

  const queueEvents = getQueueEvents();

  const onCompleted = async ({ jobId, returnvalue }) => {
    if (jobId !== submissionId) return;
    let result;
    try {
      result = typeof returnvalue === 'string' ? JSON.parse(returnvalue) : returnvalue;
    } catch (parseError) {
      req.log.warn({ submissionId, err: parseError.message }, '[Submit] Invalid queue result; reading database result');
    }

    if (!result) {
      try {
        result = await prisma.submission.findUnique({ where: { id: submissionId } });
      } catch (err) {
        req.log.error({ submissionId, err: err.message }, '[Submit] Could not load completed result');
        send({ type: 'error', error: 'Unable to load the completed submission result' });
        cleanup();
        return;
      }
    }

    if (!result) {
      send({ type: 'error', error: 'Completed submission result was not found' });
    } else {
      send({ type: 'complete', result });
    }
    cleanup();
  };

  const onFailed = ({ jobId, failedReason }) => {
    if (jobId !== submissionId) return;
    send({ type: 'error', error: failedReason || 'Judging failed' });
    cleanup();
  };

  const onActive = ({ jobId }) => {
    if (jobId === submissionId) send({ type: 'judging', submissionId });
  };

  const onProgress = ({ jobId, data }) => {
    if (jobId !== submissionId) return;
    send({
      type: data?.stage === 'PENDING' ? 'queued' : 'judging',
      submissionId,
    });
  };

  const cleanup = () => {
    clearInterval(heartbeat);
    clearTimeout(timeout);
    queueEvents.off('completed', onCompleted);
    queueEvents.off('failed', onFailed);
    queueEvents.off('active', onActive);
    queueEvents.off('progress', onProgress);
    if (!res.writableEnded) res.end();
  };

  queueEvents.on('completed', onCompleted);
  queueEvents.on('failed', onFailed);
  queueEvents.on('active', onActive);
  queueEvents.on('progress', onProgress);
  res.on('close', cleanup);

  // Recheck after subscribing so a completion between the initial read and
  // listener registration cannot leave this stream waiting for a lost event.
  const latestSubmission = await prisma.submission.findUnique({ where: { id: submissionId } });
  if (!latestSubmission) {
    send({ type: 'error', error: 'Submission not found' });
    cleanup();
    return;
  }
  if (terminalVerdicts.includes(latestSubmission.verdict)) {
    send({ type: 'complete', result: latestSubmission });
    cleanup();
    return;
  }

  send({
    type: ['COMPILING', 'RUNNING'].includes(latestSubmission.verdict) ? 'judging' : 'queued',
    submissionId,
  });

  // Timeout after 3 minutes (safety net)
  timeout = setTimeout(() => {
    send({ type: 'timeout', message: 'Judging is taking too long. Please check back later.' });
    cleanup();
  }, 3 * 60 * 1000);
});

// POST /api/submissions/run — run against a single sample/custom input (sync, no queue)
router.post('/run', auth, submissionLimiter, async (req, res) => {
  try {
    const { problemSlug, code, language, input, expectedOutput } = req.body;
    if (!problemSlug || !code || !language) {
      return res.status(400).json({ error: 'problemSlug, code, language required' });
    }
    if (!LANGUAGE_CONFIG[language]) {
      return res.status(400).json({ error: `Unsupported language: ${language}` });
    }

    const problem = await prisma.problem.findUnique({ where: { slug: problemSlug } });
    if (!problem) return res.status(404).json({ error: 'Problem not found' });

    const completionMarker = `__DSA_JUDGE_COMPLETE_${crypto.randomBytes(16).toString('hex')}__`;
    const executableCode = buildExecutableCode(
      { slug: problem.slug, judgeConfig: problem.judgeConfig },
      language,
      code,
      completionMarker
    );

    req.log.info({ problemSlug: problem.slug, language }, '[Run] Executing custom input');

    const compilation = await compileCode(executableCode, language);
    const judgeResult = compilation.statusId === 6
      ? compilation
      : await executeCode(executableCode, language, input || '', { completionMarker });
    const spaceComplexityEstimate = estimateSpaceComplexity(problem.slug, language, code);
    const optimalSpaceComplexity = getOptimalSpaceComplexity(problem.slug);
    const statusId = judgeResult.statusId;
    const actualOutput = (judgeResult.stdout || '').trim();

    let verdict;
    let passedCases = 0;
    let totalCases = 0;
    let score = 0;

    if (statusId === 6) {
      verdict = 'COMPILATION_ERROR';
    } else if (statusId === 5) {
      verdict = 'TLE';
    } else if (
      [judgeResult.statusDesc, judgeResult.message, judgeResult.stderr]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes('memory limit exceeded')
    ) {
      verdict = 'MEMORY_LIMIT_EXCEEDED';
    } else if (statusId === 13 || (judgeResult.statusDesc || '').toLowerCase().includes('internal error')) {
      verdict = 'INTERNAL_ERROR';
    } else if (statusId >= 6) {
      verdict = 'RUNTIME_ERROR';
    } else if (typeof expectedOutput === 'string') {
      const expected = expectedOutput.trim();
      verdict = compareOutput({ slug: problem.slug, judgeConfig: problem.judgeConfig }, actualOutput, expected)
        ? 'ACCEPTED'
        : 'WRONG_ANSWER';
      totalCases = 1;
      passedCases = verdict === 'ACCEPTED' ? 1 : 0;
      score = verdict === 'ACCEPTED' ? 100 : 0;
    } else {
      verdict = 'COMPLETED';
    }

    res.json({
      verdict,
      score,
      passedCases,
      totalCases,
      executionTime: judgeResult.time || 0,
      output: actualOutput,
      stderr: judgeResult.stderr,
      statusDesc: judgeResult.statusDesc,
      spaceComplexityEstimate,
      optimalSpaceComplexity,
      spaceComplexityMatch: !!(optimalSpaceComplexity && spaceComplexityEstimate === optimalSpaceComplexity),
    });
  } catch (err) {
    req.log.error({ err: err.message }, '[Run] Failed');
    res.status(err.statusCode || 503).json({
      error: err.message,
      code: err.code || 'JDOODLE_UNAVAILABLE',
    });
  }
});

// GET /api/submissions/user/history — submission history
router.get('/user/history', auth, async (req, res) => {
  try {
    const submissions = await prisma.submission.findMany({
      where: { userId: req.user.id },
      orderBy: { submittedAt: 'desc' },
      take: 50,
      include: { problem: { select: { title: true, slug: true } } },
    });
    res.json(submissions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/submissions/:id — poll result (fallback if SSE not used)
router.get('/:id', auth, async (req, res) => {
  try {
    await expireStaleSubmission(req.params.id);
    const cachedResult = await getSubmissionResult(req.params.id);
    if (cachedResult) {
      if (cachedResult.userId !== req.user.id && req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const { userId: _userId, ...result } = cachedResult;
      return res.json(result);
    }
    const submission = await prisma.submission.findUnique({ where: { id: req.params.id } });
    if (!submission) return res.status(404).json({ error: 'Submission not found' });
    if (submission.userId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    res.json(submission);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
