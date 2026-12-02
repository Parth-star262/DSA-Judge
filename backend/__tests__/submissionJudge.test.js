const prisma = require('../src/services/prisma');

jest.mock('../src/services/prisma', () => ({
  userProgress: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  streak: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  submission: {
    update: jest.fn(),
    updateMany: jest.fn(),
    findUnique: jest.fn(),
  },
}));

jest.mock('../src/services/jdoodle', () => ({
  compileCode: jest.fn(),
  executeCode: jest.fn(),
}));

jest.mock('../src/services/complexity', () => ({
  classifyComplexity: jest.fn(),
}));

jest.mock('../src/services/spaceComplexity', () => ({
  estimateSpaceComplexity: jest.fn(() => 'O(1)'),
  getOptimalSpaceComplexity: jest.fn(() => 'O(1)'),
}));

jest.mock('../src/services/codeHarness', () => ({
  buildExecutableCode: jest.fn((_problem, _language, code) => code),
  compareOutput: jest.fn(),
}));

jest.mock('../src/services/badgeService', () => ({
  awardBadges: jest.fn(),
}));

jest.mock('../src/services/redis', () => ({
  cacheSubmissionResult: jest.fn(),
}));

const { compileCode, executeCode } = require('../src/services/jdoodle');
const { classifyComplexity } = require('../src/services/complexity');
const { compareOutput } = require('../src/services/codeHarness');
const { awardBadges } = require('../src/services/badgeService');
const { cacheSubmissionResult } = require('../src/services/redis');

const { judgeSubmission } = require('../src/services/submissionJudge');

describe('judgeSubmission', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    compileCode.mockResolvedValue({ statusId: 3, statusDesc: 'Compiled' });
    prisma.userProgress.findUnique.mockResolvedValue(null);
    prisma.streak.findUnique.mockResolvedValue(null);
    prisma.submission.updateMany.mockResolvedValue({ count: 1 });
    classifyComplexity.mockReturnValue('O(N)');
    awardBadges.mockResolvedValue([]);
  });

  it('marks an accepted submission and awards badges', async () => {
    executeCode
      .mockResolvedValueOnce({ statusId: 3, stdout: '1\n', time: 0.1 })
      .mockResolvedValueOnce({ statusId: 3, stdout: '2\n', time: 0.1 });
    compareOutput.mockReturnValue(true);

    const result = await judgeSubmission({
      submissionId: 'sub-1',
      userId: 'user-1',
      problem: {
        id: 'prob-1',
        slug: 'two-sum',
        testCases: [
          { input: '1', expectedOutput: '1' },
          { input: '2', expectedOutput: '2' },
        ],
        scalingInputs: [],
        optimalComplexity: 'O(N)',
      },
      code: 'solution',
      language: 'cpp',
    });

    expect(result.verdict).toBe('ACCEPTED');
    expect(prisma.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sub-1', verdict: { in: ['PENDING', 'COMPILING', 'RUNNING'] } },
      data: expect.objectContaining({ verdict: 'ACCEPTED', score: 100, passedCases: 2 }),
    }));
    expect(cacheSubmissionResult).toHaveBeenCalledWith('sub-1', expect.objectContaining({
      verdict: 'ACCEPTED',
      userId: 'user-1',
    }));
    expect(awardBadges).toHaveBeenCalled();
  });

  it('marks a partially solved submission when outputs do not match', async () => {
    executeCode
      .mockResolvedValueOnce({ statusId: 3, stdout: '1\n', time: 0.1 })
      .mockResolvedValueOnce({ statusId: 3, stdout: '3\n', time: 0.1 });
    compareOutput
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false);

    const result = await judgeSubmission({
      submissionId: 'sub-2',
      userId: 'user-1',
      problem: {
        id: 'prob-1',
        slug: 'two-sum',
        testCases: [
          { input: '1', expectedOutput: '1' },
          { input: '2', expectedOutput: '2' },
        ],
        scalingInputs: [],
        optimalComplexity: 'O(N)',
      },
      code: 'solution',
      language: 'cpp',
    });

    expect(result.verdict).toBe('PARTIAL');
    expect(awardBadges).not.toHaveBeenCalled();
  });

  it('reports compilation errors instead of classifying them as runtime errors', async () => {
    compileCode.mockResolvedValue({
      statusId: 6,
      statusDesc: 'Compilation Error',
      stderr: 'expected ;',
    });

    const result = await judgeSubmission({
      submissionId: 'sub-compile-error',
      userId: 'user-1',
      problem: {
        id: 'prob-1',
        slug: 'two-sum',
        testCases: [
          { input: '1', expectedOutput: '1' },
          { input: '2', expectedOutput: '2' },
        ],
        scalingInputs: [],
        optimalComplexity: 'O(N)',
      },
      code: 'invalid code',
      language: 'cpp',
    });

    expect(result.verdict).toBe('COMPILATION_ERROR');
    expect(executeCode).not.toHaveBeenCalled();
    expect(prisma.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sub-compile-error', verdict: { in: ['PENDING', 'COMPILING', 'RUNNING'] } },
      data: expect.objectContaining({ verdict: 'COMPILATION_ERROR' }),
    }));
    expect(awardBadges).not.toHaveBeenCalled();
  });

  it('resumes from checkpointed test cases without spending another execution credit', async () => {
    executeCode.mockResolvedValue({ statusId: 3, stdout: '2', time: 0.1 });
    compareOutput.mockReturnValue(true);
    const onCaseResult = jest.fn();

    const result = await judgeSubmission({
      submissionId: 'sub-resume',
      userId: 'user-1',
      problem: {
        id: 'prob-1',
        slug: 'two-sum',
        testCases: [
          { input: '1', expectedOutput: '1' },
          { input: '2', expectedOutput: '2' },
        ],
        scalingInputs: [],
        optimalComplexity: 'O(N)',
      },
      code: 'solution',
      language: 'cpp',
      resumeState: {
        cases: [{ statusId: 3, stdout: '1', time: 0.1 }],
      },
      onCaseResult,
    });

    expect(result.verdict).toBe('ACCEPTED');
    expect(executeCode).toHaveBeenCalledTimes(1);
    expect(onCaseResult).toHaveBeenCalledWith(1, expect.objectContaining({ stdout: '2' }));
  });

  it('does not turn a provider failure into a wrong or accepted verdict', async () => {
    executeCode.mockRejectedValue(new Error('JDoodle daily quota is exhausted'));

    await expect(judgeSubmission({
      submissionId: 'sub-quota',
      userId: 'user-1',
      problem: {
        id: 'prob-1',
        slug: 'two-sum',
        testCases: [{ input: '1', expectedOutput: '1' }],
        scalingInputs: [],
        optimalComplexity: 'O(N)',
      },
      code: 'solution',
      language: 'cpp',
    })).rejects.toThrow('JDoodle daily quota is exhausted');

    expect(prisma.submission.updateMany).not.toHaveBeenCalled();
    expect(prisma.userProgress.upsert).not.toHaveBeenCalled();
    expect(awardBadges).not.toHaveBeenCalled();
  });

  it.each([
    [{ statusId: 3, statusDesc: 'Accepted', stdout: '0' }, 'WRONG_ANSWER'],
    [{ statusId: 5, statusDesc: 'Time Limit Exceeded' }, 'TLE'],
    [{ statusId: 11, statusDesc: 'Runtime Error' }, 'RUNTIME_ERROR'],
    [{ statusId: 8, statusDesc: 'Runtime Error (SIGXFSZ)' }, 'RUNTIME_ERROR'],
    [{ statusId: 12, statusDesc: 'Runtime Error (Other)', message: 'Memory limit exceeded' }, 'MEMORY_LIMIT_EXCEEDED'],
    [{ statusId: 13, statusDesc: 'Internal Error' }, 'INTERNAL_ERROR'],
  ])('maps judge execution status to %s', async (judgeResult, expectedVerdict) => {
    executeCode.mockResolvedValue(judgeResult);
    compareOutput.mockReturnValue(false);

    const result = await judgeSubmission({
      submissionId: 'sub-failed-case',
      userId: 'user-1',
      problem: {
        id: 'prob-1',
        slug: 'two-sum',
        testCases: [{ input: '1', expectedOutput: '1' }],
        scalingInputs: [],
        optimalComplexity: 'O(N)',
      },
      code: 'solution',
      language: 'cpp',
    });

    expect(result.verdict).toBe(expectedVerdict);
    expect(awardBadges).not.toHaveBeenCalled();
  });

  it('does not accept a problem without test cases', async () => {
    await expect(judgeSubmission({
      submissionId: 'sub-no-tests',
      userId: 'user-1',
      problem: { id: 'prob-1', slug: 'empty-problem', testCases: [], scalingInputs: [] },
      code: 'solution',
      language: 'cpp',
    })).rejects.toThrow('has no test cases to judge');

    expect(executeCode).not.toHaveBeenCalled();
  });

  it('does not overwrite a verdict finalized by the submission timeout', async () => {
    prisma.submission.updateMany.mockResolvedValue({ count: 0 });
    prisma.submission.findUnique.mockResolvedValue({
      verdict: 'INTERNAL_ERROR',
      score: 0,
      passedCases: 0,
      totalCases: 1,
      executionTime: null,
      errorMessage: 'Timed out',
    });
    executeCode.mockResolvedValue({ statusId: 3, stdout: '1\n', time: 0.1 });
    compareOutput.mockReturnValue(true);

    const result = await judgeSubmission({
      submissionId: 'sub-expired',
      userId: 'user-1',
      problem: {
        id: 'prob-1',
        slug: 'two-sum',
        testCases: [{ input: '1', expectedOutput: '1' }],
        scalingInputs: [],
        optimalComplexity: 'O(N)',
      },
      code: 'solution',
      language: 'cpp',
    });

    expect(result.verdict).toBe('INTERNAL_ERROR');
    expect(prisma.userProgress.upsert).not.toHaveBeenCalled();
  });
});