# Access and sharing

Journal has one owner and no user accounts. Whoever holds the **access code** is the owner. The owner can also give a guest read-only access to **one** trade, review or report, using a separate link and code.

## The owner access code

The code can be any passphrase of at least 8 characters. Spaces before or after it are ignored, but spaces inside it count. Only a scrypt hash of the code is stored (`lib/auth/password.ts`; N=2^15, r=8, p=3, 16-byte salt). Nothing ever logs the code or sends the hash to a browser.

The server looks for the hash in two places, in this order:

1. The environment variable `OWNER_ACCESS_CODE_HASH`.
2. The database: `app_secrets` key `owner_access_code_hash`.

If neither is set, nobody can enter. `/enter` then explains how to set a code. The first code can never be set from the web.

### Setting or rotating the code

```sh
npm run access:set                      # asks for the code twice (hidden), prints OWNER_ACCESS_CODE_HASH=…
npm run access:set -- --store           # stores the hash in the database and signs out every owner session
npm run access:set -- --store --keep-sessions
echo "my passphrase" | npm run access:set -- --code-from-stdin --store
npm run access:set -- --store --env-file=.env.production.local   # against another database
```

- **Hash in the database (recommended).** Run `--store` once. After that, change the code under **Settings → Access**. You must type the current code, and attempts are rate limited. A change signs out every other session and revokes every trusted device.
- **Hash in an environment variable.** Put the printed value in `OWNER_ACCESS_CODE_HASH` and redeploy. The printed form uses `.` as the separator (`scrypt.15.8.3.<salt>.<hash>`) because `.env` loaders expand `$`. Settings → Access then shows that the code is managed by the variable and does not offer to change it. To rotate the code, run `npm run access:set` again, replace the variable, redeploy, and use **Sign out everywhere**. Changing the variable does not end existing sessions by itself.

### Sessions

- On success the server creates a row in `owner_sessions`. The row stores the SHA-256 of a 256-bit random token; the raw token lives only in the cookie.
- Cookie: `__Host-journal_owner` in production (`journal_owner` in development). It is HTTP-only, `SameSite=Lax` and `Secure` in production, with `Path=/`.
- Sessions last 30 days and slide: the database row is extended when less than 15 days remain, and `proxy.ts` refreshes the cookie on each GET.
- Settings → Access lists the active sessions (browser and OS only, never the full user agent). From there you can sign out one session, this browser, or every session.
- `proxy.ts` only redirects requests without a cookie to `/enter?next=…`. The real check happens in every owner page (`requireOwnerPage`), every server action (`requireOwner`) and every owner route handler. `?next=` accepts only same-origin relative paths, and never `/enter` or `/s/…`.

### Rate limiting (`lib/auth/rate-limit.ts`)

Failures are counted in Postgres over a 15-minute window. The count is reserved under advisory locks before any hashing, so a burst of parallel requests cannot get past the limit.

| Limit | Value | Notes |
| --- | --- | --- |
| Same identifier (`owner`, `share:<publicId>`) from one network (IPv4 address, or IPv6 /64) | 5 failures | |
| One network across all identifiers | 20 failures | |
| One identifier across all networks | 50 failures | For the owner, waived on a **trusted device** |

### Trusted devices (`lib/auth/device.ts`)

A trusted device is a browser that entered the code before. **It grants no access by itself.** Its only effect is that the 50-failure limit across all networks is waived for it, so a stranger who keeps entering wrong codes cannot lock the owner out. The code is still required, and the per-network limits (5 and 20) still apply. `proxy.ts`, `requireOwner` and `requireOwnerPage` only look at the owner session cookie; tests prove that the device cookie alone is refused.

- **Token.** After each successful entry from a browser that is not already trusted, the server issues a random 256-bit token. Every device gets its own token. Only its SHA-256 is stored in `trusted_devices`, with a label from the user agent ("Chrome on Windows"), the creation time, the last-used time and an expiry.
- **Expiry.** 90 days, sliding: each entry from the device moves the expiry to 90 days from then (the row is written at most once an hour). Re-entering from a trusted device keeps its token and refreshes the cookie's lifetime.
- **Cookie.** `__Host-journal_device` in production (`journal_device` in development). It is HTTP-only, `SameSite=Lax`, `Secure` in production, `Path=/`, with a max-age matching the expiry.
- **Lookup.** A token is trusted only if its hash exists, is not revoked and has not expired. A malformed, unknown, revoked or expired token is untrusted, and the entrance clears that cookie. Cookies issued by the old deterministic HMAC scheme fail the lookup the same way, so they are cleared at the next entry and a new token is issued; nothing needs migrating.
- **Revocation.** Settings → Access lists the active devices (label, when trusted, last used, expiry, and "This device"). You can revoke one device or all of them; sessions stay signed in.
- **Sign out everywhere** ends every session and revokes every trusted device.
- **Changing the code** from Settings → Access signs out every other session and revokes every trusted device, this one included. Each browser is trusted again the next time it enters the code. Rotating `OWNER_ACCESS_CODE_HASH` does not revoke devices by itself; use **Sign out everywhere** afterwards.
- **Signing out** ends this browser's session but keeps it as a trusted device. Choose **Sign out and forget this device** to also revoke its trust.

Failed entries are padded to roughly 450–530 ms. The error message is the same for any wrong code. "Not configured" does the same scrypt work as a real check.

## Guest sharing

A share grants exactly one resource:

| `resource_type` | Resource |
| --- | --- |
| `trade` | One trade (`resource_id`) |
| `weekly_review`, `monthly_review` | One review (`resource_id`) |
| `report` | A scope (`forex`, `crypto` or `combined`) and a date range, stored in `params` |

### Creating a share

Create shares from **Settings → Shares**, or with the `ShareButton` (`components/share/share-button.tsx`) on a trade or review page. Each share has:

- a title, which the guest sees on the entrance;
- its own access code, either typed by the owner (at least 8 characters) or generated (10 characters, with no 0/O/1/I/L);
- an expiry: never, 1, 7 or 30 days, or the end of a chosen day (UTC);
- **permissions**: one checkbox per category (below), with three presets that only tick boxes: *Performance only* (the default), *Full breakdown* and *Custom*. Stored in `shares.permissions`.
- a **preview** of exactly what the guest will receive, built by the same server projection with the chosen permissions, before the link is created. Permissions can be edited later from the share list.

The link is `/s/<publicId>`, where `publicId` is 16 random bytes in base64url. Only the scrypt hash of the code is stored. The code is shown once, with separate Copy buttons for the link and the code, and cannot be shown again. Send the link and the code through different channels.

The share list shows each share's status (active, expired or revoked), how many times it was opened (successful code entries) and when it was last accessed. Revoke ends the share and deletes its guest sessions. Delete removes the share completely.

### What a guest sees

1. A guest opens `/s/<publicId>`. An active share shows the guest entrance: "Shared with you", the share's title and a code field. An unknown, expired or revoked link shows the same neutral "This link is not available" page in every case.
2. The code is checked on the server and rate limited with the identifier `share:<publicId>`.
3. On success the server creates a `share_sessions` row (SHA-256 of a random token) and sets an HTTP-only cookie: `__Secure-journal_share` in production, `journal_share` in development. The cookie is scoped to `Path=/s/<publicId>`, so the browser sends it only to that share's page and its images. Its expiry is the earlier of 7 days and the share's own expiry.
4. Every guest request checks again that the session exists, belongs to this `publicId` and has not expired, and that the share is neither revoked nor expired. Revoking a share ends sessions that are already open.

The owner and guest sessions are separate. The owner cookie grants nothing under `/s/`, and the share cookie grants nothing anywhere else.

### What guests can and cannot see

Guest data comes only from `lib/share/projections.ts`, built field by field from the share's permissions (`lib/share/permissions.ts`). A category that isn't granted leaves its keys out of the guest response altogether, including the props sent to client components. The owner preview uses the same function. Every guest request re-checks that the share exists, isn't revoked or expired, has a valid session for this share, matches the requested resource, and grants the requested category. Guest media is served only for screenshot kinds that are granted.

| Resource | Categories (each one on or off) | Never shared |
| --- | --- | --- |
| Trade | Execution details (instrument, direction, status, dates, session, a neutral account label) · Prices (entry, exit, stop, target) · Position size · Risk and R · P&L · Strategy and setup (strategies, setups, entry models, timeframes, confluences, market bias) · Thesis · Entry reasoning · Exit reasoning · Psychology (emotions) · Discipline rating · Execution rating · Mistake tags · Notes and lesson · Screenshots by kind: before, entry, exit, post, other | Private notes (under every combination: tested over 256 combinations), account nickname, firm, phase, account number, balances, transactions, receipts, other trades, trade ids and slugs, other media, and deleted trades. |
| Weekly or monthly review | Performance statistics · P&L and R · Strategy observations · Psychological observations · Mistakes · Written reflection · Lessons · Next-period goals · General notes. Every reflection section and every computed report block maps to exactly one category. | Ids and slugs of the best and worst trades, and links into the owner app. |
| Report | Statistics · P&L and R · Equity curve. Without P&L, the equity curve is cumulative **R**, never money. | Trade ids, account groupings, and anything outside the range or scope. |

**Legacy shares** (created before permissions existed, `permissions = {}`) keep their old behaviour: their categories come from `includeNotes` and `includeMedia`.

Guest pages have no app shell and no links into the owner app. All pages carry `noindex` and `Referrer-Policy: no-referrer`.

## Media

Media is never public, and the storage driver does not create public URLs.

- **Owner:** `/media/<id>` (`app/media/[id]/route.ts`) requires an owner session and returns a plain 404 otherwise.
- **Guest:** `/s/<publicId>/media/<id>` requires a valid guest session for that share. The share must be a trade share with screenshots included, and the media must be attached to that trade. Images from daily journals and reviews are never shared.
- **Response headers:** `Content-Type` comes from the media row (raster image types only), with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`. Cache-Control is `private, max-age=3600` for the owner and `private, no-store` for guests, so revocation applies on the next request.
- **Helpers:** `toMediaItem().url` and `mediaUrl(id)` (`lib/media/url.ts`) return `/media/<id>`. `publicMediaUrl(storageKey)` in `lib/storage` is a deprecated alias that returns the same owner URL.
- **Do not use `next/image` for these URLs.** Its optimiser fetches the image without the browser's cookies, so it gets a 404, and it would cache the result outside the authorisation check. Use a plain `<img>`.
- **Storage:**
  - `local`: files live under `LOCAL_DATA_DIR/uploads`, which no route serves directly. Uploads go to `PUT /media/upload`, which needs an owner session **and** an HMAC-signed URL bound to one `incoming/<id>` key, content type and size, valid for 10 minutes.
  - `s3`: use a private bucket with no public domain or public bucket policy. The browser uploads with a presigned PUT whose content type and length are signed. The server reads objects with its own credentials and streams them. `S3_PUBLIC_URL` is no longer used.

## Threat model

| Threat | Mitigation |
| --- | --- |
| Guessing the owner code online | Per-network and overall rate limits in Postgres, padded timing, and a uniform error. Use a long passphrase. |
| Locking the owner out | The overall limit is waived on trusted devices (random per-device tokens, stored as SHA-256, revocable); per-network limits still apply and the code is always required. |
| Stolen session or device cookie | HTTP-only, `__Host-`, Secure and SameSite=Lax. The owner can sign out sessions and revoke devices individually or everywhere. Changing the code ends every other session and revokes every device. A stolen device cookie grants nothing without the code. |
| Database leak | Only scrypt hashes of codes and SHA-256 hashes of session and device tokens are stored. Network addresses are stored as HMACs (AUTH_SECRET), never in the clear. |
| Guessing share links | A `publicId` has 128 random bits. Even with the link, the code is required, and attempts are rate limited per share. |
| A guest reaching more than one resource | A session is bound to one share. Every request checks the session and the share again, and projections only read the share's own resource. Guest media must be attached to the shared trade. |
| Leaking private fields | Explicit column allow-lists in projections. Tests assert that the serialised views contain no private notes, account references, balances or ids. |
| Open redirects through `?next=` | Only same-origin relative paths are honoured. |
| Media bypassing authorisation | There are no public object URLs. Every image goes through an authorised route with `Cache-Control: private`, and the bucket is private. |

What remains:

- A guest who has the code can save what they see.
- A share with no expiry stays open until it is revoked.
- Anyone who reaches the per-share limit of 50 failures across networks can temporarily lock legitimate guests out of that share.
- If `AUTH_SECRET` leaks, an attacker can forge local upload signatures and reverse network hashes by brute force. Trusted-device tokens are random and no longer derived from it.
