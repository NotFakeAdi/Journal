# Backup and restore

Everything is on **Export & backup** (`/export`), and only the owner can use it. There are two downloads. Keep both:

| Download | Route | What it holds |
| --- | --- | --- |
| Complete JSON backup | `GET /export/backup` (`?includeDeleted=1` adds Recently deleted trades) | Every journal record, plus a manifest of the image files |
| Media archive | `GET /export/media-archive` | The image files themselves (the bytes) |

## The JSON backup (format 4)

```json
{
  "format": "journal-backup",
  "version": 4,
  "exportedAt": "2026-12-03T10:00:00.000Z",
  "includesDeleted": false,
  "tables": { "tjTrades": [ … ], … },
  "mediaManifest": [{ "id": "…", "storageKey": "media/2026/12/….webp", "mimeType": "image/webp", "sizeBytes": 48211, "sha256": "…" }]
}
```

`tables` holds one list of rows per table. Every column is included, and dates are ISO strings. Tables are listed in dependency order:

| Key | Contents |
| --- | --- |
| `media` | Image records: id, storage key, file name, type, size, dimensions, alt text, caption, blur preview |
| `tjPropFirms`, `tjRuleTemplates` | Prop firms and reusable rule sets |
| `tjInstruments` | Forex pairs and crypto instruments, with their contract specs |
| `tjAccounts`, `tjAccountPhases`, `tjAccountSnapshots` | Accounts, phases (with the rule snapshot each phase took), balance/equity readings |
| `tjTransactions` | Purchases, fees, refunds, payouts |
| `tjStrategies`, `tjTags` | Strategies and setups, mistake tags |
| `tjImportBatches` | Import history |
| `tjTrades` | Trades with every stored figure (P&L, R, risk, conversion) and their context: entry models, timeframes, confluences, `sizeInput`, notes, and `deletedAt` |
| `tjForexDetails`, `tjCryptoDetails`, `tjTradeExecutions` | Per-trade execution details and partial fills |
| `tjTradeMedia`, `tjTradeStrategies`, `tjTradeTags` | Screenshot links (kind, caption, order), strategy links, tag links |
| `tjDailyJournals`, `tjReviews` | Daily journals and weekly/monthly reviews |
| `tjFxRates`, `tjSettings` | Manual FX rates and journal settings |

`mediaManifest` lists every image record. Each entry has the SHA-256 of the stored file, read when the backup was made. The hash is `null` when the file could not be read at that time.

**Never included:**
- the access code and any other server secret (`app_secrets`);
- owner sessions and trusted devices;
- access attempts;
- guest shares and share sessions;
- the activity log;
- raw image bytes (`media_objects`, and the files themselves). Those go in the media archive.

**Recently deleted trades** are left out by default, together with their details, fills and links. `?includeDeleted=1` adds them, with `deletedAt` set, so a restore puts them back into Recently deleted. The "Replace everything" step downloads this complete form.

## The media archive

The archive is a JSON document. It is streamed one file at a time, so it is never built in memory:

```
{"format":"journal-media-archive","version":1,"exportedAt":"…","items":[
{"id":"…","mime":"image/webp","sha256":"…","base64":"…"},
…
],"missing":["<id of a record whose file couldn't be read>"]}
```

Each item sits on its own line, so a restore can read the upload line by line too (`POST /export/media-archive`). For each item, the restore:

1. checks the base64 bytes against `sha256`. A file that fails is not written;
2. requires an image record with the same id in this journal. Restore the JSON backup first;
3. requires the type, and the size when one is recorded, to match that record;
4. writes the file through `lib/storage` to the record's storage key, using the configured driver (`db`, `local` or `s3`).

A file already in storage is never overwritten. If its bytes are the same, the restore reports it as present. If they differ, it reports the file as kept.

## Restoring the JSON backup

`POST /export/restore?mode=preview`, then `?mode=restore`. Both use multipart `file`, plus an `options` field holding JSON. The whole flow lives in `lib/journal/server/restore.ts`:

1. **Validate.** A zod check of the envelope and the manifest, then every row against its table's column types, and ids that are unique within the file.
2. **Detect the version and migrate:**
   - Formats 1–2: a single entry model becomes a one-item list. Context lists start empty.
   - Formats 1–3: no manifest, so files are checked for presence only.
   - Files from a newer version are refused.
3. **Preview, per table.** Each record is classified as one of:
   - **new**;
   - **exact duplicate**: same id, or same natural key, with identical content;
   - **conflict**: same id with different content, or a natural-key clash under another id.

   Natural keys:
   - a trade's account + external id, or its slug;
   - the slug of an account, firm, strategy or tag;
   - an instrument's asset class + symbol + market type;
   - a phase's account + position;
   - a daily journal's day;
   - a review's period, or its slug;
   - an FX rate's pair + date;
   - an image's storage key.

   A trade is compared together with its details, fills and links, and those rows always follow it. The preview also checks the manifest against storage. Each image comes out as verified, **metadata only** (no file here), a **hash mismatch**, or unverified (an old format with no hash).
4. **Restore in one transaction**, in one of three modes:
   - **Add new records, skip duplicates** (default). Every conflict keeps your version, so nothing existing changes.
   - **Add new, and resolve conflicts.** Each conflict keeps "mine" or takes "theirs" (the backup's), one by one or with one bulk choice. Taking theirs updates the existing record in place: its id stays, and a trade also keeps its slug. Its details, fills and links are replaced by the backup's.
   - **Replace everything.** Wipes every journal table, Recently deleted included, then restores. It needs `confirm: "REPLACE"`, and the route also requires a backup download in the last hour. The UI forces that download first. Image records are not wiped, so no stored file loses its record.

   Any failure rolls back the whole transaction. The error names the table, the row number in the file, the id, and the database's reason. A successful restore reports counts per table: added, replaced, duplicates skipped, conflicts kept.

Nothing is overwritten silently. Only an explicit "theirs" or "Replace everything" changes an existing record.

## What you must back up separately

- **`STORAGE_DRIVER=s3`.** The image bytes live in your bucket. The media archive downloads them, but for a full disaster copy, also back up the bucket with your provider's tools (versioning or replication). The backup holds only the keys and hashes.
- **`STORAGE_DRIVER=local`.** Back up `LOCAL_DATA_DIR/uploads`, or rely on the media archive.
- **`STORAGE_DRIVER=db`.** The bytes are in the `media_objects` table. A database dump (`pg_dump`) carries them; the JSON backup does not. Use the media archive or a dump.
- **Secrets and access.** The access code, `AUTH_SECRET`, S3 credentials and other environment variables are never in a backup. Keep them in your password manager or host settings.
- **Shares.** Guest share links are not in a backup. Create them again after a restore if you need them.

For a complete copy of the database itself, including sessions, shares and the activity log, use `pg_dump` against `DATABASE_URL`.
