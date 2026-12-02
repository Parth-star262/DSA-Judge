# DSA Judge Backend

The backend uses Express, Prisma/PostgreSQL, BullMQ/Redis, and JDoodle's isolated code-execution API. User source is never executed by the backend container.

On Render Free, set `ENABLE_WORKER=true` so the API process also starts the BullMQ worker; this avoids a paid Render Background Worker. The worker uses concurrency one, checkpoints completed test-case results in Redis, and does not automatically retry ambiguous provider executions. If a provider call fails, the submission is finalized as `INTERNAL_ERROR` with a visible message instead of being reported as a user-code verdict.

`npm start` runs the API and starts the embedded worker only when `ENABLE_WORKER=true`. `npm run worker` remains available for local/Docker process testing. Docker Compose keeps the API and worker in separate containers, both sharing the same `DATABASE_URL`, `REDIS_URL`, and JDoodle credentials.

Set `JDOODLE_CLIENT_ID`, `JDOODLE_CLIENT_SECRET`, and `JDOODLE_DAILY_CREDIT_LIMIT` in `backend/.env`. The credit limit defaults to 20 and cannot be configured above JDoodle's documented free allowance. Compilation checks use JDoodle's `compileOnly`; each execution is checked against the provider's daily usage while holding a Redis-backed lock shared by API and worker processes. Execution fails closed if Redis cannot guard the quota check.
