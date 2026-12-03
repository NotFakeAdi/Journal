# Testing

All tests are [Vitest](https://vitest.dev) files under `tests/` (`tests/**/*.test.ts`, see `vitest.config.mts`). They run in plain Node. `server-only` is stubbed, and test files run one at a time because the integration tests share one database.

## Kinds of test

| Kind | Files | Needs a database |
| --- | --- | --- |
| Unit (pure calculation, validation, formatting) | `tests/*.test.ts` without `.integration` | No |
| Financial regression | `tests/regression-{forex,crypto,sizing,metrics}.test.ts` | No |
| Integration (server code against real Postgres) | `tests/*.integration.test.ts` | Yes |

The regression suites pin the money engines (`lib/journal/calc/*`, `lib/journal/reports.ts`) to figures **worked out by hand**. The arithmetic is in a comment next to each expectation, and no expected value is copied from the engine's output. If one of them fails, treat it as a possible calculation bug first. Changing the expected number needs a new hand calculation and an agreed convention.

A test marked `it.fails` documents a confirmed, still-open engine bug. It passes while the bug exists. Once the engine is fixed it turns red: then change it to a plain `it`.

## Running locally

```bash
npm run db:start          # embedded PostgreSQL on 127.0.0.1:54339; creates `journal` and `journal_test`
npx vitest run            # everything (same as `npm test`)
npx vitest run tests/regression-forex.test.ts   # one file
npx vitest                # watch mode
```

Before you push, run the full set of checks that CI runs:

```bash
npm run lint
npx next typegen && npx tsc --noEmit
npx vitest run
```

### Which database the integration tests use

Each integration file loads `.env.local` and then `.env` if they exist, and picks its database like this:

1. `TEST_DATABASE_URL`, if set.
2. Otherwise, if `DATABASE_URL` is the local embedded server (`127.0.0.1:54339/journal`), the same server's `journal_test` database.
3. Otherwise, nothing. The file's `describe` block is **skipped** (`describe.skipIf(!TEST_URL)`), and Vitest reports those tests as skipped, not failed.

So without a database, `npx vitest run` still runs every unit and regression test and skips the integration ones. Never point `TEST_DATABASE_URL` at a database whose data you care about. The tests create and delete their own rows, and the restore test creates and drops a throwaway database next to it (the user needs `CREATEDB`).

Each integration file applies the migrations in `drizzle/` to the test database in `beforeAll`, so there is no separate migrate step for tests.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and every pull request to `main`. It has read-only permissions, references no secrets and deploys nothing. A newer run on the same ref cancels the older one.

| Step | Command |
| --- | --- |
| Install | `npm ci` (Node 24.x, npm cache) |
| Lint | `npm run lint` |
| Typecheck | `npx next typegen && npx tsc --noEmit` |
| Tests | `npx vitest run`, unit, regression and integration |
| Migrate the CI database | `npm run db:migrate` (the throwaway service database only) |
| Build | `npx next build` |

A `postgres:17` service container provides the database, with a `pg_isready` health check. The job sets:

- `TEST_DATABASE_URL` and `DATABASE_URL` to `postgres://journal:journal@localhost:5432/journal_test` (the service; gone when the job ends);
- `AUTH_SECRET` to a fixed 48-character CI-only string. It is not a secret.

In CI the integration tests therefore **run**; they are not skipped. The build gets the same migrated database in case a prerendered route reads from it (`cacheComponents`).

### Install scripts (`allowScripts`)

`allowScripts` in `package.json` lists `esbuild` and `@embedded-postgres/windows-x64`. In the npm that ships with Node 24 this field is advisory. Unlisted install scripts still run, and npm prints a notice. On the Linux runner, `npm ci` installs `@embedded-postgres/linux-x64` (an optional dependency). Its `postinstall` script only creates symlinks for the bundled binaries, and it is not on the list, so npm prints a notice and runs it. A failing install script on an optional dependency doesn't fail the install anyway. CI never starts embedded Postgres, because it uses the service container.
