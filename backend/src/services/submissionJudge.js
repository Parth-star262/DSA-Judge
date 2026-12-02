const crypto = require('crypto');
const prisma = require('./prisma');
const { compileCode, executeCode } = require('./jdoodle');
const { classifyComplexity } = require('./complexity');
const { estimateSpaceComplexity, getOptimalSpaceComplexity } = require('./spaceComplexity');
const { buildExecutableCode, compareOutput } = require('./codeHarness');
const { awardBadges } = require('./badgeService');
const { cacheSubmissionResult } = require('./redis');


const startOfLocalDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const daysBetween = (olderDate, newerDate) => {
  const older = startOfLocalDay(olderDate);
  const newer = startOfLocalDay(newerDate);
  return Math.round((newer - older) / (24 * 60 * 60 * 1000));
};

const updateProgressAndStreak = async ({ userId, problemId, verdict }) => {
  const existingProgress = await prisma.userProgress.findUnique({
    where: { userId_problemId: { userId, problemId } },
  });
  const alreadySolved = existingProgress?.status === 'SOLVED';

  if (verdict === 'ACCEPTED') {
    await prisma.userProgress.upsert({
      where: { userId_problemId: { userId, problemId } },
      update: { status: 'SOLVED' },
      create: { userId, problemId, status: 'SOLVED' },
    });

    if (!alreadySolved) {
      const now = new Date();
      const streak = await prisma.streak.findUnique({ where: { userId } });

      if (!streak) {
        await prisma.streak.create({
          data: { userId, currentStreak: 1, longestStreak: 1, lastSolvedAt: now },
        });
      } else {
        const gap = streak.lastSolvedAt ? daysBetween(streak.lastSolvedAt, now) : null;
        const currentStreak = gap === 0 ? streak.currentStreak : gap === 1 ? streak.currentStreak + 1 : 1;

        await prisma.streak.update({
          where: { userId },
          data: {
            currentStreak,
            longestStreak: Math.max(streak.longestStreak, currentStreak),
            lastSolvedAt: now,
          },
        });
      }
    }
    return;
  }

  if (!alreadySolved) {
    await prisma.userProgress.upsert({
      where: { userId_problemId: { userId, problemId } },
      update: { status: 'ATTEMPTED' },
      create: { userId, problemId, status: 'ATTEMPTED' },
    });
  }
};

const judgeSubmission = async ({
  submissionId,
  userId,
  problem,
  code,
  language,
  onStage,
  signal,
  resumeState,
  onCaseStart,
  onCaseResult,
  onScalingStart,
  onScalingResult,
}) => {
  if (!Array.isArray(problem.testCases) || problem.testCases.length === 0) {
    throw new Error(`Problem ${problem.slug} has no test cases to judge`);
  }
  if (resumeState?.inFlightCaseIndex !== undefined && resumeState.inFlightCaseIndex !== null) {
    throw new Error(
      `Judge execution was interrupted during test case ${resumeState.inFlightCaseIndex + 1}; it was stopped to avoid spending another JDoodle credit.`
    );
  }

  const completionMarker = `__DSA_JUDGE_COMPLETE_${crypto.randomBytes(16).toString('hex')}__`;
  const executableCode = buildExecutableCode(problem, language, code, completionMarker);
  console.log(`[Judge] Starting submission=${submissionId} problem=${problem.slug} language=${language} cases=${problem.testCases.length}`);

  let passedCases = 0;
  let totalTime = 0;
  let tleCases = 0;
  let runtimeErrorCases = 0;
  let memoryError = false;
  let internalError = false;
  let compilationError = false;
  let firstFailedCase = null;
  let lastStatus = null;

  const updateStage = async (verdict) => {
    if (lastStatus === verdict) return;
    const updated = await prisma.submission.updateMany({
      where: {
        id: submissionId,
        verdict: { in: ['PENDING', 'COMPILING', 'RUNNING'] },
      },
      data: { verdict },
    });
    if (updated.count === 0) {
      throw new Error(`Submission ${submissionId} was finalized before stage ${verdict}`);
    }
    lastStatus = verdict;
    console.log(`[Judge] Submission ${submissionId} status=${verdict}`);
    if (onStage) await onStage(verdict);
  };

  const compilation = await compileCode(executableCode, language, {
    onStage: updateStage,
    signal,
  });
  if (compilation.statusId === 6) {
    compilationError = true;
    firstFailedCase = {
      input: problem.testCases[0].input,
      expectedOutput: problem.testCases[0].expectedOutput,
      actualOutput: '',
      stderr: compilation.stderr || compilation.statusDesc || 'Compilation failed',
    };
  }

  const savedCases = Array.isArray(resumeState?.cases) ? resumeState.cases : [];
  for (const [index, testCase] of problem.testCases.entries()) {
    if (compilationError) break;
    let result = savedCases[index];
    if (!result) {
      if (onCaseStart) await onCaseStart(index);
      result = await executeCode(executableCode, language, testCase.input, {
        onStage: updateStage,
        signal,
        completionMarker,
      });
      if (onCaseResult) await onCaseResult(index, result);
    }

    if (result.statusId === 6) {
      compilationError = true;
      firstFailedCase = {
        input: testCase.input,
        expectedOutput: testCase.expectedOutput,
        actualOutput: '',
        stderr: result.stderr || result.statusDesc || 'Compilation failed',
      };
      break;
    }

    const statusDescription = [
      result.statusDesc,
      result.message,
      result.stderr,
    ].filter(Boolean).join(' ').toLowerCase();
    if (result.statusId === 5) {
      tleCases++;
      firstFailedCase ||= {
        input: testCase.input,
        expectedOutput: testCase.expectedOutput,
        actualOutput: '',
        stderr: 'Time Limit Exceeded',
      };
    } else if (statusDescription.includes('memory limit exceeded')) {
      memoryError = true;
      firstFailedCase ||= {
        input: testCase.input,
        expectedOutput: testCase.expectedOutput,
        actualOutput: result.stdout || '',
        stderr: result.stderr || result.statusDesc,
      };
    } else if (result.statusId === 13 || statusDescription.includes('internal error')) {
      internalError = true;
      firstFailedCase ||= {
        input: testCase.input,
        expectedOutput: testCase.expectedOutput,
        actualOutput: result.stdout || '',
        stderr: result.stderr || result.statusDesc,
      };
    } else if (result.statusId >= 7) {
      runtimeErrorCases++;
      firstFailedCase ||= {
        input: testCase.input,
        expectedOutput: testCase.expectedOutput,
        actualOutput: result.stdout || '',
        stderr: result.stderr || result.statusDesc,
      };
    } else {
      const actualOutput = (result.stdout || '').trim();
      const expectedOutput = (testCase.expectedOutput || '').trim();

      if (compareOutput(problem, actualOutput, expectedOutput)) {
        passedCases++;
      } else {
        firstFailedCase ||= {
          input: testCase.input,
          expectedOutput,
          actualOutput,
          stderr: result.stderr,
        };
      }
    }

    totalTime += result.time || 0;
  }

  const totalCases = problem.testCases.length;
  let verdict = 'WRONG_ANSWER';
  if (compilationError) verdict = 'COMPILATION_ERROR';
  else if (internalError) verdict = 'INTERNAL_ERROR';
  else if (memoryError) verdict = 'MEMORY_LIMIT_EXCEEDED';
  else if (tleCases > 0) verdict = 'TLE';
  else if (runtimeErrorCases > 0) verdict = 'RUNTIME_ERROR';
  else if (passedCases === totalCases) verdict = 'ACCEPTED';
  else if (passedCases > 0) verdict = 'PARTIAL';

  const score = totalCases > 0 ? Math.round((passedCases / totalCases) * 100) : 0;
  const executionTime = totalCases > 0 ? totalTime / totalCases : 0;

  let complexityEstimate = null;
  const scalingInputs = Array.isArray(problem.scalingInputs) ? problem.scalingInputs : [];
  const savedScalingResults = Array.isArray(resumeState?.scalingResults)
    ? resumeState.scalingResults
    : [];
  const interruptedScaling = resumeState?.inFlightScalingIndex !== undefined &&
    resumeState.inFlightScalingIndex !== null;
  if (verdict === 'ACCEPTED' && scalingInputs.length >= 3 && !interruptedScaling) {
    const times = {};
    for (const [index, scalingInput] of scalingInputs.entries()) {
      if (savedScalingResults[index]) {
        if (savedScalingResults[index].statusId === 3) {
          times[scalingInput.n] = savedScalingResults[index].time * 1000;
        }
        continue;
      }

      try {
        if (onScalingStart) await onScalingStart(index);
        const result = await executeCode(executableCode, language, scalingInput.input, {
          signal,
          completionMarker,
        });
        if (onScalingResult) await onScalingResult(index, result);
        if (result.statusId === 3) times[scalingInput.n] = result.time * 1000;
      } catch (error) {
        console.warn(`[Judge] Complexity measurement failed for submission ${submissionId}: ${error.message}`);
        break;
      }
    }
    if (Object.keys(times).length >= 3) complexityEstimate = classifyComplexity(times);
  }

  const spaceComplexityEstimate = estimateSpaceComplexity(problem.slug, language, code);
  const optimalSpaceComplexity = getOptimalSpaceComplexity(problem.slug);
  const result = {
    submissionId,
    verdict,
    score,
    passedCases,
    totalCases,
    executionTime,
    complexityEstimate,
    optimalComplexity: problem.optimalComplexity,
    complexityMatch: complexityEstimate === problem.optimalComplexity,
    spaceComplexityEstimate,
    optimalSpaceComplexity,
    spaceComplexityMatch: Boolean(
      optimalSpaceComplexity && spaceComplexityEstimate === optimalSpaceComplexity
    ),
    firstFailedCase,
  };

  const finalized = await prisma.submission.updateMany({
    where: {
      id: submissionId,
      verdict: { in: ['PENDING', 'COMPILING', 'RUNNING'] },
    },
    data: {
      verdict,
      score,
      passedCases,
      executionTime,
      errorMessage: firstFailedCase?.stderr || null,
      complexityEstimate,
    },
  });

  if (finalized.count === 0) {
    const persisted = await prisma.submission.findUnique({ where: { id: submissionId } });
    if (!persisted) throw new Error(`Submission ${submissionId} disappeared before finalization`);
    return {
      ...result,
      verdict: persisted.verdict,
      score: persisted.score,
      passedCases: persisted.passedCases,
      totalCases: persisted.totalCases,
      executionTime: persisted.executionTime,
      errorMessage: persisted.errorMessage,
    };
  }

  console.log(`[Judge] Final verdict saved submission=${submissionId} verdict=${verdict}`);

  let newBadges = [];
  try {
    await updateProgressAndStreak({ userId, problemId: problem.id, verdict });
    if (verdict === 'ACCEPTED') {
      newBadges = await awardBadges({
        userId,
        problem,
        complexityMatch: result.complexityMatch,
      });
    }
  } catch (error) {
    console.error(`[Judge] Could not sync profile progress for finalized submission ${submissionId}: ${error.message}`);
  }

  await cacheSubmissionResult(submissionId, { ...result, userId, newBadges });

  return { ...result, newBadges };
};
module.exports = { judgeSubmission };
