# DSA Judge

Full-stack coding judge platform with topic-wise DSA problems, Monaco editor, asynchronous BullMQ submissions, Redis result caching, Server-Sent Events (SSE), and complexity estimation. User code is sent only to JDoodle's isolated execution service; it is never compiled or run inside the API container.

## Architecture

```text
Browser -> Next.js frontend -> Express API + embedded BullMQ worker -> PostgreSQL
                                             |                         ^
                                             +-> Upstash Redis queue --+
                                             +-> JDoodle sandbox -> verdict
```

The API persists each submission and returns its ID immediately. On Render, the API process also runs the BullMQ worker, so a separate paid background worker is not needed. The worker checkpoints completed test cases in Redis, writes verdicts to PostgreSQL, and the frontend receives updates through SSE with a polling fallback. Each JDoodle execution consumes one of the free account's daily credits; compilation checks do not execute the program.

## Project Layout

- `backend` - Express API, Prisma data access, BullMQ worker, judge services
- `frontend` - Next.js App Router application with Monaco editor
- `docker-compose.yml` - local production-like API, worker, PostgreSQL, Redis, and frontend stack

## Prerequisites

- Node.js 20+
- PostgreSQL and Redis for non-Docker development
- Docker Desktop for the complete Compose stack
- JDoodle API credentials for remote execution (`JDOODLE_CLIENT_ID` and `JDOODLE_CLIENT_SECRET`)

## Local Node Setup

```bash
npm run setup
npm run db:generate
npm run db:push
npm run db:seed
npm run dev
```

Set the database, Redis, and JDoodle values in `backend/.env`, and set `ENABLE_WORKER=true`. The API runs on `http://localhost:5001` and the frontend on `http://localhost:3000` by default. `npm run dev` starts the API with its embedded worker plus the frontend, avoiding a second worker process. Local development uses the same remote sandbox as production; there is no local compiler fallback.

## Docker Compose

The Compose stack starts PostgreSQL, Redis, the API, a dedicated BullMQ judge worker, and a Next.js standalone frontend. Both backend containers use the same JDoodle credentials; the worker remains separate in Compose for local process testing:

```bash
docker compose up --build
```

The frontend is available at `http://localhost:3001` and the API at `http://localhost:5002`.

## ₹0 Render Deployment

This setup deliberately uses only vendor free tiers. Check each provider's current dashboard before creating resources; free-tier quotas and terms can change.

1. Create a Neon free PostgreSQL project and copy its pooled connection string into `DATABASE_URL`. Do not create a paid database or enable a paid compute option. For local testing, use a separate Neon project/branch or the local Docker database; do not point schema setup at production data.
2. Create an Upstash Redis database on its Free plan and copy its TLS Redis URL into `REDIS_URL`. Do not use Render Free Key Value for the queue: it is not durable across restarts.
3. Sign in to JDoodle and select only the API's **Free ($0, 20 execution credits/day)** plan. Copy the API Client ID and Client Secret into Render as `JDOODLE_CLIENT_ID` and `JDOODLE_CLIENT_SECRET`. JDoodle API is separate from the website account plan. Its API docs describe Free as $0 but do not say whether every activation flow asks for a payment method; do not enter payment information or activate an upgrade. Proceed only if the API dashboard confirms Free/$0 without requiring payment.
4. Create the backend Render Web Service from `render.yaml` (or configure a Docker Web Service using `backend/Dockerfile`). Keep it on the Free plan. The service runs the API and embedded worker together.
5. Add the environment variables in the table below. Set `ENABLE_WORKER=true`, `JUDGE_CONCURRENCY=1`, and keep `JDOODLE_DAILY_CREDIT_LIMIT` at `20` or lower.
6. Deploy the frontend separately. The current Next.js app uses dynamic routes and standalone server output, so it is not currently a Render Static Site export. Use a free Node/Next.js Web Service (not a paid plan) and set `NEXT_PUBLIC_API_URL` to the backend's public URL ending in `/api`. This adds no paid worker, but the free frontend service may sleep too.
7. Check `https://<backend-host>/health/ready` and Render logs. The logs should show the embedded worker connected and ready. Submit once and check for `[Worker] Picked up submission`, JDoodle execution, and a persisted final verdict.

### Backend environment variables

| Variable | Value/source |
| --- | --- |
| `DATABASE_URL` | Neon connection string; use the pooled URL and include the provider's SSL parameters |
| `REDIS_URL` | Upstash Redis TLS URL (`rediss://...`) |
| `JWT_SECRET` | Generate a long random secret; do not reuse an example value |
| `ENABLE_WORKER` | `true` |
| `JUDGE_CONCURRENCY` | `1` to avoid concurrent free-credit consumption |
| `JDOODLE_CLIENT_ID` | JDoodle API credentials page |
| `JDOODLE_CLIENT_SECRET` | JDoodle API credentials page; secret, never expose to frontend |
| `JDOODLE_DAILY_CREDIT_LIMIT` | `20` by default; integer from `1` to `20` |
| `PORT` | Leave unset; Render supplies it |
| `NODE_ENV` | `production` (set by the Docker image) |

### Credit limits and behavior

JDoodle documents one credit per execution, a free usage-check endpoint, and a 20-credit daily free allowance that resets at 23:55 UTC. JDoodle says calls after the allowance is exhausted receive HTTP 429 and are not charged. `compileOnly` is used to report compilation errors without running code. A normal submission uses one credit per test case. An Accepted submission also uses one credit for each configured scaling input when that problem has at least three scaling inputs; seeded problems currently use two or four scaling inputs. Custom-input runs also use one credit. So estimate `T + S` credits for an Accepted submission (`T` test cases and `S` scaling inputs, or zero scaling runs when fewer than three exist), and `T` for other verdicts. The cap is configurable downward, but startup rejects values above 20. Before each execution, the app checks JDoodle's usage and takes a Redis-backed lock shared by local API/worker processes, preventing concurrent requests from racing past the configured cap. If Redis is unavailable, code execution fails closed without contacting JDoodle. The generated harness emits a per-submission completion marker; missing markers and provider-reported runtime/timeout diagnostics cannot be mistaken for an Accepted result. If the daily allowance is exhausted or JDoodle is unavailable, the submission becomes a visible judge error, never Accepted or Wrong Answer.

The adapter currently pins C++17 (JDoodle `cpp17`, version index 2), Java 17 (index 4), Python 3.11.5 (index 5), and Node.js 20.9 (index 5), according to JDoodle's published version list. JDoodle version indices are positional, so review that list before changing these pins.

The Free API does not provide internet access to submitted programs. Provider execution timeouts are surfaced as TLE when JDoodle reports a timeout; provider/network failures are treated as judge errors. Free services can sleep, scale to zero, restart, or hit provider quotas, so this is appropriate for learning and demonstrations, not a production SLA.

## Useful Commands

- `npm run dev:backend` - API only
- `npm run dev:worker` - standalone judge worker; use this instead of the embedded worker when `ENABLE_WORKER=false`
- `npm run dev:frontend` - frontend only
- `npm run lint` - frontend lint
- `npm run typecheck` - frontend type check
- `npm run db:seed` - seed demo data
- `npm --prefix backend test` - backend tests

## Access Control

Authentication is JWT-based. `User.role` remains the source of truth for enrollment and administrator authorization. The `Enrollment` model records enrollment events for auditability without changing existing role-based behavior.

- `FREE` users receive only level-one hints.
- `ENROLLED` users receive deeper hints and editorials.
- `ADMIN` users can manage problems and view the protected leaderboard.

## Demo Accounts

- Admin: `admin@dsajudge.com` / `admin123`
- Enrolled student: `student@dsajudge.com` / `student123`

Change demo credentials before using a deployed environment.

## Verification Smoke Flow

1. Start the API and worker.
2. Log in with a demo account.
3. Open a problem and run sample/custom input.
4. Submit a solution and verify queued, judging, and completed SSE states.
5. Confirm the result is available from the submission endpoint after completion.
6. Confirm free users cannot access protected hints/editorials.
7. Confirm only administrators can access the leaderboard.
