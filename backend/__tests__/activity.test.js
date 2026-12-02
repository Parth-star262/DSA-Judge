const { buildDailySolveActivity } = require('../src/services/activity');

describe('buildDailySolveActivity', () => {
  it('counts unique accepted problems per day and ignores unfinished or rejected submissions', () => {
    const submittedAt = new Date('2026-12-01T10:00:00.000Z');

    expect(buildDailySolveActivity([
      { submittedAt, problemId: 'problem-1', verdict: 'PENDING' },
      { submittedAt, problemId: 'problem-1', verdict: 'ACCEPTED' },
      { submittedAt, problemId: 'problem-1', verdict: 'ACCEPTED' },
      { submittedAt, problemId: 'problem-2', verdict: 'ACCEPTED' },
      { submittedAt, problemId: 'problem-3', verdict: 'WRONG_ANSWER' },
    ])).toEqual([{ date: '2026-12-01', count: 2 }]);
  });
});
