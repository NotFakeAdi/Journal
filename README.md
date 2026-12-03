# Journal

A private trading journal for one owner: Forex (any pair you configure) and Crypto (spot, CFDs, perpetuals, futures, linear and inverse). It covers trade logging with partial fills and screenshots, daily journals, weekly and monthly reviews, analytics, a calendar, prop-firm accounts and phases, CSV import, exports and backups. Single items (a trade, a review, a report) can be shared through a link plus a separate access code.

It was extracted from the trading-journal module of BreezeSK and is fully independent of it. It has no AI features: every figure is computed deterministically from your trade records.

- Architecture, source map and decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Owner access, guest sharing, private media and the threat model: [docs/ACCESS-AND-SHARING.md](docs/ACCESS-AND-SHARING.md)
- Review periods and what is computed: [docs/REVIEWS.md](docs/REVIEWS.md)
- Backups, the media archive and restore: [docs/BACKUP.md](docs/BACKUP.md)
- Tests and CI: [docs/TESTING.md](docs/TESTING.md)
- Form validation pattern: [docs/VALIDATION.md](docs/VALIDATION.md)
- Accessibility findings and status: [docs/A11Y-FINDINGS.md](docs/A11Y-FINDINGS.md)
- What was delivered, verified and left open: [docs/DELIVERY-REPORT.md](docs/DELIVERY-REPORT.md)
- Calculation conventions inherited from BreezeSK: [docs/SOURCE-TRADING-JOURNAL.md](docs/SOURCE-TRADING-JOURNAL.md). It describes Forex as EURUSD-only, which no longer applies: any pair can be configured.

## Stack

Next.js 16 (App Router, `cacheComponents`), React 19, TypeScript, Tailwind CSS v4, PostgreSQL with Drizzle ORM, zod, Vitest. Node 24.

## Local setup

```bash
npm install
cp .env.example .env.local        # then fill AUTH_SECRET (32+ random chars)
npm run db:start                  # embedded PostgreSQL; keep this terminal open
npm run db:migrate                # in a second terminal
npm run access:set -- --store     # choose your access code (hidden prompt)
npm run dev                       # http://localhost:3000
```

`db:start` runs a real PostgreSQL on port 54339 with no Docker or system install. Its data lives in `~/.journal-data/postgres`, outside the project folder. It creates two databases: `journal`, and `journal_test` for the integration tests.

## Access code

- There is no registration: the code you choose is the only credential. It is stored as a scrypt hash, either in the database (`npm run access:set -- --store`) or in the `OWNER_ACCESS_CODE_HASH` environment variable (`npm run access:set` without `--store` prints the value).
- Change it later under **Settings → Access**. That signs out every other session. An environment-variable hash is rotated by changing the variable instead.
- The first code can never be set from the web.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string. Use a pooled URL in serverless production. |
| `AUTH_SECRET` | recommended | 32+ chars. Keys session/IP hashes and upload signatures. If it is unset in production, one is generated once and stored in `app_secrets`. |
| `OWNER_ACCESS_CODE_HASH` | optional | The access-code hash. When unset, the hash stored in the database is used. |
| `NEXT_PUBLIC_SITE_URL` | yes in prod | Base URL used for share links. |
| `STORAGE_DRIVER` | optional | `local` (development, files on disk), `db` (images stored in Postgres, 4 MB each; the default on Vercel) or `s3` (a private S3-compatible bucket). |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | only with `s3` | A **private** S3-compatible bucket, e.g. Cloudflare R2. Browsers upload with presigned PUTs; images are only ever read back through `/media/<id>` after an access check. The bucket needs CORS allowing PUT from your site's origin. |
| `LOCAL_DATA_DIR` | optional | Where `local` storage and the embedded database keep files. Default `~/.journal-data`. |
| `TRUST_PROXY_HEADERS` | optional | Set to `1` only behind a proxy that overwrites `x-forwarded-for`. On Vercel these headers are trusted automatically. |
| `TEST_DATABASE_URL` | optional | Database for integration tests. Default: `journal_test` on the local embedded server. |

## Database and migrations

- The schema is `db/schema.ts`, with migrations in `drizzle/`:
  - `0000_init` is the full schema;
  - `0001_seed_eurusd` seeds EURUSD;
  - `0002_media_objects` adds image bytes in Postgres;
  - `0003_multi_entry_and_size_input` adds entry models, context timeframes, confluences and the typed position size;
  - `0004_devices_softdelete_permissions` adds trusted devices, trade soft delete and share permissions.
- `npm run db:migrate` applies pending migrations. It is safe to run repeatedly.
- After changing the schema, run `npm run db:generate` and commit the new SQL file.

## Testing

```bash
npm run lint
npm run typecheck
npm test            # unit + integration (integration needs db:start running)
npm run build
```

- Integration tests run against `journal_test`, one file at a time.
- Without a test database, the integration suites are skipped and the unit suites still run.
- CI (`.github/workflows/ci.yml`) runs lint, typecheck, all tests against a Postgres 17 service, a migration of the throwaway CI database, and the production build on every push and pull request to `main`, on Node 24. It never deploys and never touches the production database.

## Backups and restore

See [docs/BACKUP.md](docs/BACKUP.md) for the full details. In short:

- **Export** (`/export`):
  - CSV files of all, Forex or Crypto trades, plus accounts, transactions and daily journals.
  - A complete JSON backup, now format 4. It holds every journal table and a media manifest with checksums. It never contains secrets, sessions, trusted devices or shares.
  - A separate **media archive** with the image bytes, downloaded as a stream.
- **Restore** works into an empty journal or one that already has data:
  1. Upload the backup and see a preview of new, duplicate and conflicting records for each table.
  2. Choose **Add** (the default: new records only, conflicts keep yours), **Resolve** (per conflict or in bulk) or **Replace everything**. Replace needs REPLACE typed and a fresh backup downloaded first.
  3. One transaction: a failure rolls everything back and names the table, row and reason.
  4. Formats 1–3 still restore.
- **Deleted trades** go to *Recently deleted* (Undo, Restore, Delete permanently) and are excluded from every figure.

## Deployment (Vercel + Neon Postgres)

1. Create a Vercel project from this repository and connect a Neon Postgres database (Vercel Marketplace, free plan). That sets `DATABASE_URL`.
2. Set `NEXT_PUBLIC_SITE_URL`. Screenshots are stored in Postgres by default on Vercel, so no bucket is needed.
3. The `vercel-build` script runs migrations, then `next build`.
4. Set the access code, either with `npm run access:set` (paste the printed value into `OWNER_ACCESS_CODE_HASH`) or with `npm run access:set -- --store --env-file=<pulled prod env>`.
5. Open the site and enter your code.


