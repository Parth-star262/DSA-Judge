jest.mock('axios', () => ({
  post: jest.fn(),
}));

jest.mock('../src/services/redis', () => ({
  redis: {
    set: jest.fn(),
    eval: jest.fn(),
  },
}));

const axios = require('axios');
const { redis } = require('../src/services/redis');
const {
  compileCode,
  executeCode,
  getDailyCreditLimit,
  getDailyCreditUsage,
  LANGUAGE_CONFIG,
} = require('../src/services/jdoodle');

describe('JDoodle execution provider', () => {
  const originalEnvironment = {
    JDOODLE_CLIENT_ID: process.env.JDOODLE_CLIENT_ID,
    JDOODLE_CLIENT_SECRET: process.env.JDOODLE_CLIENT_SECRET,
    JDOODLE_DAILY_CREDIT_LIMIT: process.env.JDOODLE_DAILY_CREDIT_LIMIT,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    redis.set.mockResolvedValue('OK');
    redis.eval.mockResolvedValue(1);
    process.env.JDOODLE_CLIENT_ID = 'test-client-id';
    process.env.JDOODLE_CLIENT_SECRET = 'test-client-secret';
    delete process.env.JDOODLE_DAILY_CREDIT_LIMIT;
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it.each([
    ['cpp', 'cpp17', '2'],
    ['java', 'java', '4'],
    ['python', 'python3', '5'],
    ['javascript', 'nodejs', '5'],
  ])('compiles and executes %s using the pinned JDoodle version', async (language, jdoodleLanguage, versionIndex) => {
    axios.post.mockImplementation(async (url, payload) => {
      if (url.endsWith('/credit-spent')) return { data: { used: 0 } };
      if (payload.compileOnly) return { data: { compilationStatus: 0, output: '' } };
      return { data: { statusCode: 200, output: '42\n', cpuTime: '0.01', memory: 1024 } };
    });

    await expect(compileCode('source', language)).resolves.toMatchObject({
      statusId: 3,
      statusDesc: 'Compiled',
    });
    await expect(executeCode('source', language, 'input')).resolves.toMatchObject({
      statusId: 3,
      stdout: '42\n',
      time: 0.01,
    });

    expect(axios.post).toHaveBeenCalledWith(
      'https://api.jdoodle.com/v1/execute',
      expect.objectContaining({
        script: 'source',
        language: jdoodleLanguage,
        versionIndex,
      }),
      expect.any(Object)
    );
    expect(axios.post).toHaveBeenCalledWith(
      'https://api.jdoodle.com/v1/credit-spent',
      expect.objectContaining({
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
      }),
      expect.any(Object)
    );
  });

  it('reports compilation failures from JDoodle without attempting a run', async () => {
    axios.post.mockResolvedValue({
      data: { compilationStatus: 1, output: 'expected ;' },
    });

    await expect(compileCode('invalid source', 'cpp')).resolves.toMatchObject({
      statusId: 6,
      statusDesc: 'Compilation Error',
      stderr: 'expected ;',
    });
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(axios.post.mock.calls[0][1]).toMatchObject({ compileOnly: true });
  });

  it('fails closed if JDoodle does not provide a compilation status', async () => {
    axios.post.mockResolvedValue({ data: { output: '' } });

    await expect(compileCode('source', 'python')).rejects.toThrow('did not return a compilation status');
    axios.post.mockResolvedValue({ data: { compilationStatus: null } });
    await expect(compileCode('source', 'python')).rejects.toThrow('did not return a compilation status');
  });

  it('fails closed when the provider usage response is malformed', async () => {
    axios.post.mockResolvedValue({ data: { used: null } });

    await expect(getDailyCreditUsage()).rejects.toThrow('invalid daily credit usage response');
  });

  it('trims whitespace from configured credentials before sending requests', async () => {
    process.env.JDOODLE_CLIENT_ID = '  test-client-id \n';
    process.env.JDOODLE_CLIENT_SECRET = '\ttest-client-secret  ';
    axios.post.mockResolvedValue({ data: { compilationStatus: 0, output: '' } });

    await compileCode('source', 'cpp');

    expect(axios.post.mock.calls[0][1]).toMatchObject({
      clientId: 'test-client-id',
      clientSecret: 'test-client-secret',
    });
  });

  it('rejects credentials that contain only whitespace without contacting JDoodle', async () => {
    process.env.JDOODLE_CLIENT_ID = ' \t ';

    await expect(compileCode('source', 'cpp')).rejects.toThrow(
      'JDOODLE_CLIENT_ID and JDOODLE_CLIENT_SECRET are required'
    );
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('does not execute when the configured daily cap is exhausted', async () => {
    process.env.JDOODLE_DAILY_CREDIT_LIMIT = '2';
    axios.post.mockResolvedValue({ data: { used: 2 } });

    await expect(executeCode('source', 'cpp', '')).rejects.toMatchObject({
      code: 'JDOODLE_QUOTA_EXCEEDED',
      statusCode: 429,
    });
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  it('waits for the shared Redis lock before checking usage and executing', async () => {
    redis.set.mockResolvedValueOnce(null).mockResolvedValueOnce('OK');
    axios.post.mockImplementation(async (url) => {
      if (url.endsWith('/credit-spent')) return { data: { used: 0 } };
      return { data: { statusCode: 200, output: '42\n' } };
    });

    await expect(executeCode('source', 'cpp', '')).resolves.toMatchObject({ statusId: 3 });
    expect(redis.set).toHaveBeenCalledTimes(2);
    expect(redis.eval).toHaveBeenCalledTimes(1);
    expect(axios.post).toHaveBeenCalledTimes(2);
  });

  it('fails closed without contacting JDoodle when the shared quota lock is unavailable', async () => {
    redis.set.mockRejectedValue(new Error('Redis unavailable'));

    await expect(executeCode('source', 'cpp', '')).rejects.toMatchObject({
      code: 'JDOODLE_GUARD_UNAVAILABLE',
      statusCode: 503,
    });
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('honors lower configurable limits and rejects a cap above the free allowance', () => {
    process.env.JDOODLE_DAILY_CREDIT_LIMIT = '7';
    expect(getDailyCreditLimit()).toBe(7);
    process.env.JDOODLE_DAILY_CREDIT_LIMIT = '21';
    expect(() => getDailyCreditLimit()).toThrow('must be an integer from 1 to 20');
  });

  it('maps provider HTTP 429 responses to an explicit quota error', async () => {
    const error = new Error('Too Many Requests');
    error.response = { status: 429 };
    axios.post.mockRejectedValue(error);

    await expect(executeCode('source', 'cpp', '')).rejects.toMatchObject({
      code: 'JDOODLE_QUOTA_EXCEEDED',
      statusCode: 429,
    });
  });

  it('identifies JDoodle unauthorized responses as invalid hosted credentials', async () => {
    axios.post.mockResolvedValue({ data: { error: 'Unauthorized Request' } });

    await expect(compileCode('source', 'cpp')).rejects.toMatchObject({
      code: 'JDOODLE_INVALID_CREDENTIALS',
      statusCode: 503,
      message: expect.stringContaining('JDOODLE_CLIENT_ID and JDOODLE_CLIENT_SECRET in Render'),
    });
  });

  it.each([
    ['execution timeout', 'Execution timed out.', 5],
    ['runtime exception', 'Exception in thread "main" java.lang.ArithmeticException', 11],
  ])('classifies a JDoodle %s response', async (_label, output, statusId) => {
    axios.post.mockImplementation(async (url) => {
      if (url.endsWith('/credit-spent')) return { data: { used: 0 } };
      return { data: { statusCode: 200, output } };
    });

    await expect(executeCode('source', 'java', '')).resolves.toMatchObject({ statusId });
  });

  it('strips a completion marker from successful output', async () => {
    const completionMarker = '__DSA_JUDGE_COMPLETE_RANDOM__';
    axios.post.mockImplementation(async (url) => {
      if (url.endsWith('/credit-spent')) return { data: { used: 0 } };
      return { data: { statusCode: 200, output: `42\n${completionMarker}` } };
    });

    await expect(executeCode('source', 'cpp', '', { completionMarker })).resolves.toMatchObject({
      statusId: 3,
      stdout: '42\n',
    });
  });

  it('treats a missing completion marker as a runtime error, not a matching answer', async () => {
    axios.post.mockImplementation(async (url) => {
      if (url.endsWith('/credit-spent')) return { data: { used: 0 } };
      return { data: { statusCode: 200, output: '42' } };
    });

    await expect(executeCode('source', 'cpp', '', {
      completionMarker: '__DSA_JUDGE_COMPLETE_RANDOM__',
    })).resolves.toMatchObject({
      statusId: 11,
      statusDesc: 'Runtime Error',
    });
  });

  it('never converts JDoodle request errors into a program verdict', async () => {
    axios.post.mockImplementation(async (url) => {
      if (url.endsWith('/credit-spent')) return { data: { used: 0 } };
      return { data: { error: 'service unavailable' } };
    });

    await expect(executeCode('source', 'cpp', '')).rejects.toMatchObject({
      code: 'JDOODLE_UNAVAILABLE',
      statusCode: 503,
    });
  });

  it('exposes only the four supported language mappings', () => {
    expect(Object.keys(LANGUAGE_CONFIG)).toEqual(['cpp', 'java', 'python', 'javascript']);
  });
});
