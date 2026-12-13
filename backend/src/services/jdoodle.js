const crypto = require('crypto');
const axios = require('axios');
const { logger } = require('../middleware/logger');
const { redis } = require('./redis');

const API_URL = 'https://api.jdoodle.com/v1';
const COMPILE_TIMEOUT_MS = 30_000;
const EXECUTION_TIMEOUT_MS = 90_000;
const MAX_FREE_DAILY_CREDITS = 20;
const EXECUTION_LOCK_KEY = 'jdoodle:free-execution-lock';
const EXECUTION_LOCK_TTL_MS = EXECUTION_TIMEOUT_MS + 60_000;
const EXECUTION_LOCK_RETRY_MS = 250;
const RELEASE_EXECUTION_LOCK_SCRIPT = `
  if redis.call('get', KEYS[1]) == ARGV[1] then
    return redis.call('del', KEYS[1])
  end
  return 0
`;

const LANGUAGE_CONFIG = Object.freeze({
  cpp: { language: 'cpp17', versionIndex: '2' },
  java: { language: 'java', versionIndex: '4' },
  python: { language: 'python3', versionIndex: '5' },
  javascript: { language: 'nodejs', versionIndex: '5' },
});

class ExecutionProviderError extends Error {
  constructor(message, code = 'JDOODLE_UNAVAILABLE', statusCode = 503) {
    super(message);
    this.name = 'ExecutionProviderError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

class DailyCreditLimitError extends ExecutionProviderError {
  constructor(message = 'JDoodle daily execution credits are exhausted. They reset at 23:55 UTC.') {
    super(message, 'JDOODLE_QUOTA_EXCEEDED', 429);
    this.name = 'DailyCreditLimitError';
  }
}

let executionLock = Promise.resolve();

const waitForExecutionLock = (signal) => new Promise((resolve, reject) => {
  const finish = () => {
    if (signal) signal.removeEventListener('abort', abort);
    resolve();
  };
  const timer = setTimeout(finish, EXECUTION_LOCK_RETRY_MS);
  const abort = () => {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', abort);
    reject(signal.reason || new Error('JDoodle execution was canceled while waiting for its quota lock.'));
  };

  if (signal?.aborted) abort();
  else if (signal) signal.addEventListener('abort', abort, { once: true });
});

const acquireExecutionLock = async (signal) => {
  const token = crypto.randomUUID();
  while (true) {
    if (signal?.aborted) {
      throw signal.reason || new Error('JDoodle execution was canceled before it started.');
    }

    let acquired;
    try {
      acquired = await redis.set(
        EXECUTION_LOCK_KEY,
        token,
        'PX',
        EXECUTION_LOCK_TTL_MS,
        'NX'
      );
    } catch (error) {
      throw new ExecutionProviderError(
        `JDoodle quota guard is unavailable; execution was not started: ${error.message}`,
        'JDOODLE_GUARD_UNAVAILABLE',
        503
      );
    }
    if (acquired === 'OK') return token;
    await waitForExecutionLock(signal);
  }
};

const withDistributedExecutionLock = async (signal, operation) => {
  const token = await acquireExecutionLock(signal);
  try {
    return await operation();
  } finally {
    try {
      await redis.eval(RELEASE_EXECUTION_LOCK_SCRIPT, 1, EXECUTION_LOCK_KEY, token);
    } catch (error) {
      logger.error(
        { err: error.message },
        '[JDoodle] Could not release execution lock; it will expire automatically'
      );
    }
  }
};

const withExecutionLock = async (operation) => {
  let release;
  const turn = new Promise((resolve) => {
    release = resolve;
  });
  const previous = executionLock;
  executionLock = previous.then(() => turn);
  await previous;

  try {
    return await operation();
  } finally {
    release();
  }
};

const getDailyCreditLimit = () => {
  const configured = process.env.JDOODLE_DAILY_CREDIT_LIMIT || String(MAX_FREE_DAILY_CREDITS);
  const limit = Number(configured);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_FREE_DAILY_CREDITS) {
    throw new Error(`JDOODLE_DAILY_CREDIT_LIMIT must be an integer from 1 to ${MAX_FREE_DAILY_CREDITS}`);
  }
  return limit;
};

const assertJDoodleConfiguration = () => {
  const clientId = (process.env.JDOODLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.JDOODLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('JDOODLE_CLIENT_ID and JDOODLE_CLIENT_SECRET are required for sandboxed code execution');
  }
  getDailyCreditLimit();
  return { clientId, clientSecret };
};

const providerError = (error, operation) => {
  if (error instanceof ExecutionProviderError) return error;

  const status = error.response?.status;
  if (status === 429) return new DailyCreditLimitError();
  const providerMessage = error.response?.data?.error || error.response?.data?.message;
  if (status === 401 || /\bunauthori[sz]ed\b/i.test(String(providerMessage || ''))) {
    return new ExecutionProviderError(
      'JDoodle rejected the configured API credentials. Verify JDOODLE_CLIENT_ID and JDOODLE_CLIENT_SECRET in Render.',
      'JDOODLE_INVALID_CREDENTIALS'
    );
  }

  const message = providerMessage
    ? `JDoodle ${operation} failed: ${String(providerMessage)}`
    : `JDoodle ${operation} request failed${status ? ` (HTTP ${status})` : ''}: ${error.message}`;
  return new ExecutionProviderError(message);
};

const requestJDoodle = async (path, payload, { signal, timeout } = {}) => {
  const credentials = assertJDoodleConfiguration();
  try {
    const response = await axios.post(`${API_URL}/${path}`, {
      ...credentials,
      ...payload,
    }, {
      timeout: timeout || EXECUTION_TIMEOUT_MS,
      signal,
    });

    if (response.data?.error) {
      const error = new Error(String(response.data.error));
      error.response = { status: response.status, data: response.data };
      throw error;
    }
    if (
      response.data?.statusCode !== undefined &&
      Number(response.data.statusCode) !== 200
    ) {
      throw new ExecutionProviderError(`JDoodle returned request status ${response.data.statusCode}.`);
    }
    return response.data;
  } catch (error) {
    const operation = path === 'credit-spent' ? 'credit check' : 'execution';
    const normalized = providerError(error, operation);
    logger.error(
      { operation, code: normalized.code, statusCode: normalized.statusCode, err: normalized.message },
      '[JDoodle] API request failed'
    );
    throw normalized;
  }
};

const getDailyCreditUsage = async (options = {}) => {
  const data = await requestJDoodle('credit-spent', {}, {
    ...options,
    timeout: 10_000,
  });
  const rawUsed = data?.used;
  const used = Number(rawUsed);
  if (
    (typeof rawUsed !== 'number' && !(typeof rawUsed === 'string' && rawUsed.trim() !== '')) ||
    !Number.isInteger(used) ||
    used < 0
  ) {
    throw new ExecutionProviderError('JDoodle returned an invalid daily credit usage response.');
  }
  return used;
};

const compileCode = async (code, language, options = {}) => {
  const languageConfig = LANGUAGE_CONFIG[language];
  if (!languageConfig) throw new Error(`Unsupported language: ${language}`);
  assertJDoodleConfiguration();
  if (options.onStage) await options.onStage('COMPILING');
  logger.info({ language }, '[JDoodle] Starting sandboxed compilation check');

  const data = await requestJDoodle('execute', {
    script: code,
    stdin: '',
    language: languageConfig.language,
    versionIndex: languageConfig.versionIndex,
    compileOnly: true,
  }, {
    signal: options.signal,
    timeout: COMPILE_TIMEOUT_MS,
  });

  const rawCompilationStatus = data?.compilationStatus;
  if (![0, 1, '0', '1'].includes(rawCompilationStatus)) {
    throw new ExecutionProviderError('JDoodle did not return a compilation status.');
  }
  const compilationStatus = Number(rawCompilationStatus);
  if (compilationStatus === 1) {
    logger.info({ language }, '[JDoodle] Compilation failed');
    return {
      statusId: 6,
      statusDesc: 'Compilation Error',
      stdout: '',
      stderr: String(data.output || 'Compilation failed'),
      time: 0,
      memory: null,
    };
  }
  logger.info({ language }, '[JDoodle] Compilation completed');
  return {
    statusId: 3,
    statusDesc: 'Compiled',
    stdout: '',
    stderr: '',
    time: 0,
    memory: null,
  };
};

const isTimeoutOutput = (output) =>
  /\b(?:time limit exceeded|execution timed?\s*out|program timed?\s*out|timed?\s*out after|timeout while running)\b/i.test(output);

const isRuntimeErrorOutput = (output) => {
  const patterns = [
    /^\s*Traceback \(most recent call last\):/im,
    /^\s*(?:Exception in thread|Caused by:|java\.[\w.]+(?:Exception|Error))/im,
    /^\s*(?:TypeError|ReferenceError|RangeError|SyntaxError|Error):/im,
    /^\s*(?:NameError|TypeError|IndexError|ZeroDivisionError|RuntimeError|ValueError|AttributeError|KeyError|AssertionError|RecursionError|ImportError|OverflowError):/im,
    /^\s*(?:Segmentation fault|Floating point exception|Aborted|core dumped)\b/im,
    /^\s*terminate called after throwing an instance of/im,
  ];
  return patterns.some((pattern) => pattern.test(output));
};

const executeCode = async (code, language, stdin, options = {}) => {
  const languageConfig = LANGUAGE_CONFIG[language];
  if (!languageConfig) throw new Error(`Unsupported language: ${language}`);
  assertJDoodleConfiguration();

  return withExecutionLock(() => withDistributedExecutionLock(options.signal, async () => {
    const used = await getDailyCreditUsage({ signal: options.signal });
    const limit = getDailyCreditLimit();
    if (used >= limit) {
      const error = new DailyCreditLimitError();
      logger.warn({ used, limit }, '[JDoodle] Daily credit limit reached');
      throw error;
    }

    if (options.onStage) await options.onStage('RUNNING');
    logger.info({ language, used, limit }, '[JDoodle] Starting sandboxed execution');
    const data = await requestJDoodle('execute', {
      script: code,
      stdin: stdin || '',
      language: languageConfig.language,
      versionIndex: languageConfig.versionIndex,
    }, {
      signal: options.signal,
      timeout: EXECUTION_TIMEOUT_MS,
    });

    const output = String(data.output || '');
    const hasCompletionMarker = options.completionMarker
      ? output.includes(options.completionMarker)
      : true;
    const stdout = options.completionMarker
      ? output.split(options.completionMarker).join('')
      : output;
    if (isTimeoutOutput(output)) {
      logger.info({ language }, '[JDoodle] Execution timed out');
      return {
        statusId: 5,
        statusDesc: 'Time Limit Exceeded',
        stdout: output,
        stderr: '',
        time: Number(data.cpuTime) || 0,
        memory: data.memory ?? null,
      };
    }
    if (isRuntimeErrorOutput(output)) {
      logger.info({ language }, '[JDoodle] Execution ended with a runtime error');
      return {
        statusId: 11,
        statusDesc: 'Runtime Error',
        stdout: output,
        stderr: output,
        time: Number(data.cpuTime) || 0,
        memory: data.memory ?? null,
      };
    }
    if (!hasCompletionMarker) {
      logger.info({ language }, '[JDoodle] Program exited without its completion marker');
      return {
        statusId: 11,
        statusDesc: 'Runtime Error',
        stdout: output,
        stderr: output || 'Program terminated before completing normally.',
        time: Number(data.cpuTime) || 0,
        memory: data.memory ?? null,
      };
    }

    logger.info({ language }, '[JDoodle] Execution completed');
    return {
      statusId: 3,
      statusDesc: 'Execution Completed',
      stdout,
      stderr: '',
      time: Number(data.cpuTime) || 0,
      memory: data.memory ?? null,
    };
  }));
};

module.exports = {
  assertJDoodleConfiguration,
  compileCode,
  executeCode,
  getDailyCreditLimit,
  getDailyCreditUsage,
  LANGUAGE_CONFIG,
  ExecutionProviderError,
  DailyCreditLimitError,
  isRuntimeErrorOutput,
  isTimeoutOutput,
  MAX_FREE_DAILY_CREDITS,
};
