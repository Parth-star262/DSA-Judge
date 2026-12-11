const { buildExecutableCode } = require('../src/services/codeHarness');

describe('JavaScript problem harness', () => {
  it('builds a JavaScript driver for line-based problem input', () => {
    const code = buildExecutableCode(
      { slug: 'longest-subarray-sum-k' },
      'javascript',
      'function longestSubarray(nums, k) { let best = 0; for (let i = 0; i < nums.length; i++) { let sum = 0; for (let j = i; j < nums.length; j++) { sum += nums[j]; if (sum === k) best = Math.max(best, j - i + 1); } } return best; }'
    );

    expect(code).toContain("fs.readFileSync(0, 'utf8')");
    expect(code).toContain('longestSubarray(nums, k)');
    expect(code).toContain('process.stdout.write(String(');
  });

  it.each([
    ['cpp', 'int main() { return 0; }'],
    ['java', 'class Main { public static void main(String[] args) {} }'],
    ['python', 'def solve():\n    return 1'],
    ['javascript', 'function solve() { return 1; }'],
  ])('adds a normal-exit marker for %s', (language, source) => {
    const marker = '__DSA_JUDGE_COMPLETE_RANDOM__';
    const code = buildExecutableCode('custom-problem', language, source, marker);

    expect(code).toContain(marker);
    if (language === 'cpp') expect(code).toContain('std::cout <<');
    if (language === 'java') expect(code).toContain(`System.out.print("${marker}")`);
    if (language === 'python') expect(code).toContain(`print("${marker}")`);
    if (language === 'javascript') expect(code).toContain(`process.stdout.write("${marker}")`);
  });

  it('marks C++ completion only on normal main returns, not via a global destructor', () => {
    const marker = '__DSA_JUDGE_COMPLETE_RANDOM__';
    const code = buildExecutableCode('custom-problem', 'cpp', 'int main() { return 1; }', marker);

    expect(code).not.toContain(`std::cout << "${marker}"; return 1;`);
    expect(code).not.toContain('~DsaJudgeCompletion');
  });

  it('wraps C++ single-line early returns in a block with the completion marker', () => {
    const marker = '__DSA_JUDGE_COMPLETE_CPP_GUARD__';
    const code = buildExecutableCode(
      'custom-problem',
      'cpp',
      'int main() { if (false) return 0; else std::cout << "ok"; return 0; }',
      marker
    );

    expect(code).toContain(`if (false) { std::cout << "${marker}"; return 0; } else`);
  });

  it('wraps Java single-line early returns in a block with the completion marker', () => {
    const marker = '__DSA_JUDGE_COMPLETE_JAVA_GUARD__';
    const code = buildExecutableCode(
      'custom-problem',
      'java',
      'class Main { public static void main(String[] args) { if (false) return; else System.out.print("ok"); } }',
      marker
    );

    expect(code).toContain(`if (false) { System.out.print("${marker}"); return; } else`);
  });
});
