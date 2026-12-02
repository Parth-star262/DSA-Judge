jest.mock('ioredis', () => jest.fn().mockImplementation(() => ({ on: jest.fn() })));

const { getBullmqConnection } = require('../src/services/redis');

describe('BullMQ Redis connection configuration', () => {
  const originalRedisUrl = process.env.REDIS_URL;

  afterAll(() => {
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
  });

  it('decodes credentials and preserves the Redis database and TLS settings', () => {
    process.env.REDIS_URL = 'rediss://judge-user:secret%40pass@redis.example:6380/2';

    expect(getBullmqConnection()).toEqual({
      host: 'redis.example',
      port: 6380,
      username: 'judge-user',
      password: 'secret@pass',
      db: 2,
      maxRetriesPerRequest: null,
      tls: {},
    });
  });
});
