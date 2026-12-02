const buildDailySolveActivity = (submissions) => {
  const problemsByDate = new Map();

  for (const submission of submissions) {
    if (submission.verdict !== 'ACCEPTED') continue;

    const date = submission.submittedAt.toISOString().slice(0, 10);
    if (!problemsByDate.has(date)) problemsByDate.set(date, new Set());
    problemsByDate.get(date).add(submission.problemId);
  }

  return [...problemsByDate.entries()]
    .map(([date, problemIds]) => ({ date, count: problemIds.size }))
    .sort((a, b) => a.date.localeCompare(b.date));
};

module.exports = { buildDailySolveActivity };
