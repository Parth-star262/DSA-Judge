jest.mock('../src/services/redis', () => ({
  getBullmqConnection: jest.fn(() => ({ host: 'redis', port: 6379 })),
}));

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation((_name, options) => ({
    options,
    add: jest.fn().mockResolvedValue({ id: 'sub-1' }),
    on: jest.fn(),
  })),
  Worker: jest.fn().mockImplementation((_name, processor, options) => ({
    processor,
    options,
    on: jest.fn(),
    close: jest.fn().mockResolvedValue(undefined),
  })),
  QueueEvents: jest.fn(),
}));

jest.mock('../src/services/prisma', () => ({
  problem: { findUnique: jest.fn() },
  submission: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
}));

jest.mock('../src/services/submissionJudge', () => ({
  judgeSubmission: jest.fn(),
}));

const { Queue, Worker } = require('bullmq');
const prisma = require('../src/services/prisma');
const { judgeSubmission } = require('../src/services/submissionJudge');
const { getQueue, processJudgeJob, startWorker, handleJobFailure } = require('../src/workers/judgeWorker');

describe('submission queue pipeline', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.submission.findUnique.mockResolvedValue({ id: 'sub-1', verdict: 'PENDING' });
    prisma.submission.updateMany.mockResolvedValue({ count: 1 });
  });

  it('avoids automatic re-execution and enqueues a submission job', async () => {
    const queue = getQueue();
    await queue.add('judge', {
      submissionId: 'sub-1',
      userId: 'user-1',
      problemId: 'problem-1',
      testCaseIds: ['case-1'],
      problemSlug: 'two-sum',
      code: 'solution',
      language: 'cpp',
    });

    expect(Queue).toHaveBeenCalledWith('submission-judge', expect.objectContaining({
      defaultJobOptions: expect.objectContaining({
        attempts: 1,
      }),
    }));
    expect(queue.add).toHaveBeenCalledWith('judge', expect.objectContaining({ submissionId: 'sub-1' }));
  });

  it('loads the problem and delegates judging to the worker processor', async () => {
    const problem = {
      id: 'problem-1',
      slug: 'two-sum',
      testCases: [{ id: 'case-1', input: '1', expectedOutput: '1' }],
      scalingInputs: [],
    };
    const result = { submissionId: 'sub-1', verdict: 'ACCEPTED', score: 100 };
    prisma.problem.findUnique.mockResolvedValue(problem);
    judgeSubmission.mockResolvedValue(result);

    await expect(processJudgeJob({
      data: { submissionId: 'sub-1', userId: 'user-1', problemSlug: 'two-sum', code: 'solution', language: 'cpp' },
    })).resolves.toEqual(result);
    expect(prisma.problem.findUnique).toHaveBeenCalledWith({
      where: { slug: 'two-sum' },
      include: { testCases: true, scalingInputs: true },
    });
    expect(judgeSubmission).toHaveBeenCalledWith({
      submissionId: 'sub-1',
      userId: 'user-1',
      problem,
      code: 'solution',
      language: 'cpp',
      signal: expect.any(AbortSignal),
      resumeState: {},
      onStage: expect.any(Function),
      onCaseStart: expect.any(Function),
      onCaseResult: expect.any(Function),
      onScalingStart: expect.any(Function),
      onScalingResult: expect.any(Function),
    });
  });

  it('creates a worker with the configured concurrency', () => {
    process.env.JUDGE_CONCURRENCY = '1';
    startWorker();
    expect(Worker).toHaveBeenCalledWith('submission-judge', expect.any(Function), expect.objectContaining({ concurrency: 1 }));
  });

  it('passes checkpointed progress back to the judge after a worker restart', async () => {
    const problem = {
      id: 'problem-1',
      slug: 'two-sum',
      testCases: [{ id: 'case-1', input: '1', expectedOutput: '1' }],
      scalingInputs: [],
    };
    prisma.problem.findUnique.mockResolvedValue(problem);
    judgeSubmission.mockResolvedValue({ submissionId: 'sub-1', verdict: 'ACCEPTED' });

    await processJudgeJob({
      data: { submissionId: 'sub-1', userId: 'user-1', problemSlug: 'two-sum' },
      progress: { stage: 'RUNNING', cases: [{ statusId: 3, stdout: '1', time: 0.1 }] },
      updateProgress: jest.fn().mockResolvedValue(undefined),
    });

    expect(judgeSubmission).toHaveBeenCalledWith(expect.objectContaining({
      resumeState: { stage: 'RUNNING', cases: [{ statusId: 3, stdout: '1', time: 0.1 }] },
    }));
  });

  it('returns a retrying submission to the queued state', async () => {
    await handleJobFailure({
      id: 'job-1',
      data: { submissionId: 'sub-1' },
      opts: { attempts: 3 },
      attemptsMade: 1,
    }, new Error('temporary database outage'));

    expect(prisma.submission.updateMany).toHaveBeenCalledWith({
      where: { id: 'sub-1', verdict: { in: ['PENDING', 'COMPILING', 'RUNNING'] } },
      data: { verdict: 'PENDING', errorMessage: null },
    });
  });

  it('persists a terminal internal error when all queue retries are exhausted', async () => {
    await handleJobFailure({
      id: 'job-1',
      data: { submissionId: 'sub-1' },
      opts: { attempts: 3 },
      attemptsMade: 3,
    }, new Error('database unavailable'));

    expect(prisma.submission.updateMany).toHaveBeenCalledWith({
      where: { id: 'sub-1', verdict: { in: ['PENDING', 'COMPILING', 'RUNNING'] } },
      data: { verdict: 'INTERNAL_ERROR', errorMessage: 'database unavailable' },
    });
  });

  it('does not process a job after its submission has already reached a terminal verdict', async () => {
    prisma.submission.findUnique.mockResolvedValue({ id: 'sub-1', verdict: 'INTERNAL_ERROR' });

    await expect(processJudgeJob({
      data: { submissionId: 'sub-1' },
    })).resolves.toEqual({ id: 'sub-1', verdict: 'INTERNAL_ERROR' });

    expect(prisma.problem.findUnique).not.toHaveBeenCalled();
    expect(judgeSubmission).not.toHaveBeenCalled();
  });

  it('fails jobs with no current test cases instead of accepting them', async () => {
    prisma.problem.findUnique.mockResolvedValue({
      id: 'problem-1',
      slug: 'empty-problem',
      testCases: [],
      scalingInputs: [],
    });

    await expect(processJudgeJob({
      data: {
        submissionId: 'sub-1',
        userId: 'user-1',
        problemId: 'problem-1',
        testCaseIds: [],
        code: 'solution',
        language: 'cpp',
      },
    })).rejects.toThrow('has no test cases to judge');

    expect(judgeSubmission).not.toHaveBeenCalled();
  });
});
