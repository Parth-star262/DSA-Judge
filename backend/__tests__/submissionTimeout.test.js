jest.mock('../src/services/prisma', () => ({
  submission: { updateMany: jest.fn() },
}));

const prisma = require('../src/services/prisma');
const {
  expireStaleSubmission,
  expireStaleSubmissions,
  MAX_SUBMISSION_AGE_MS,
  TIMEOUT_MESSAGE,
} = require('../src/services/submissionTimeout');

describe('submission timeout handling', () => {
  beforeEach(() => jest.clearAllMocks());

  it('marks only old queued or running submissions as terminal errors', async () => {
    prisma.submission.updateMany.mockResolvedValue({ count: 2 });
    const now = new Date('2026-12-01T12:00:00.000Z');

    await expect(expireStaleSubmissions(now)).resolves.toEqual({ count: 2 });
    expect(prisma.submission.updateMany).toHaveBeenCalledWith({
      where: {
        verdict: { in: ['PENDING', 'COMPILING', 'RUNNING'] },
        submittedAt: { lt: new Date(now.getTime() - MAX_SUBMISSION_AGE_MS) },
      },
      data: { verdict: 'INTERNAL_ERROR', errorMessage: TIMEOUT_MESSAGE },
    });
  });

  it('limits timeout checks to the requested submission', async () => {
    prisma.submission.updateMany.mockResolvedValue({ count: 0 });

    await expireStaleSubmission('sub-1', new Date('2026-12-01T12:00:00.000Z'));

    expect(prisma.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'sub-1' }),
    }));
  });
});
