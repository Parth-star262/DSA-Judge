const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required to run the submission judge worker');
}
if (!process.env.REDIS_URL) {
  throw new Error('REDIS_URL is required to run the submission judge worker');
}

const { assertJDoodleConfiguration } = require('./services/jdoodle');
assertJDoodleConfiguration();

const { startWorker } = require('./workers/judgeWorker');
const { logger } = require('./middleware/logger');
const prisma = require('./services/prisma');
const { redis } = require('./services/redis');

logger.info(
  { executionProvider: 'jdoodle' },
  '[Worker] Execution provider configured'
);
let worker = null;

const startWorkerProcess = async () => {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  logger.info('[Worker] Database connection ready');
  worker = startWorker();
};

const shutdown = async (signal) => {
  logger.info({ signal }, '[Worker] Shutting down');
  try {
    if (worker) await worker.close();
    await Promise.all([prisma.$disconnect(), redis.quit()]);
    process.exit(0);
  } catch (error) {
    logger.error({ err: error.message }, '[Worker] Graceful shutdown failed');
    process.exit(1);
  }
};

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

void startWorkerProcess().catch(async (error) => {
  logger.error({ err: error.message }, '[Worker] Startup failed');
  try {
    if (worker) await worker.close();
    await Promise.all([prisma.$disconnect(), redis.quit()]);
  } catch (cleanupError) {
    logger.error({ err: cleanupError.message }, '[Worker] Startup cleanup failed');
  }
  process.exitCode = 1;
});
