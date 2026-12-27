# mugenriki

Private single-page point-of-sale app for the shop. Sign-in is Google with an approved-email list. It runs on Cloudflare Workers Free with D1 (database), R2 (stored AI reports) and Workers AI.

## Prerequisites

- A Cloudflare account with Workers, D1, R2 and Workers AI enabled (Free plan).
- A Google OAuth app with authorized redirect URI:
  `https://mugenriki.ncvyn.workers.dev/api/auth/callback/google`
- An approved-emails list (comma-separated; an empty list approves nobody).
- Node >= 22.23.4 and pnpm.

## Local development

```sh
pnpm install
cp .dev.vars.example .dev.vars   # then fill DUMMY values only; never real secrets
pnpm dev
pnpm check
pnpm test
pnpm test:e2e
pnpm build
```

`.dev.vars` is git-ignored. Never put real secrets, the workbook, or shop data into git.

## Deploy

The Cloudflare CLI is a project dependency, so run it through pnpm:

```sh
pnpm exec cf deploy --mode production
```

The production worker is `mugenriki` at https://mugenriki.ncvyn.workers.dev.
`cloudflare.config.ts` declares the `REPORTS` R2 binding with no name, so the first deploy auto-provisions the bucket (`mugenriki-reports`).

Secrets are updated on the worker one at a time (the CLI requires `--type`):

```sh
pnpm exec cf workers secrets update BETTER_AUTH_SECRET --worker mugenriki --type secret_text --text "<value>"
pnpm exec cf workers secrets update GOOGLE_CLIENT_ID --worker mugenriki --type secret_text --text "<value>"
pnpm exec cf workers secrets update GOOGLE_CLIENT_SECRET --worker mugenriki --type secret_text --text "<value>"
pnpm exec cf workers secrets update APPROVED_EMAILS --worker mugenriki --type secret_text --text "<value>"
```

Never commit secret values.

## Operations

### D1 restore points

The production database is `mugenriki-db` (uuid `b7fda7c0-de99-4b90-8dc6-d5c5cc37c5a9`).

Get the current bookmark:

```sh
pnpm exec cf d1 time-travel get-bookmark b7fda7c0-de99-4b90-8dc6-d5c5cc37c5a9
```

Restore to a bookmark:

```sh
pnpm exec cf d1 time-travel restore b7fda7c0-de99-4b90-8dc6-d5c5cc37c5a9 --bookmark <bookmark> --force
```

`--force` skips the confirmation prompt.

### Import workflow

The workbook (`mugen 1.xlsx`) is git-ignored and never committed.

1. Check the workbook and write the exception report:

   ```sh
   pnpm import:check
   ```

   This reconciles the day rows and writes `import-exceptions.json` (git-ignored). Review that file before applying.

2. Optional: verify on a scratch non-production database:

   ```sh
   pnpm exec cf d1 create --name mugenriki-import-check
   pnpm exec cf d1 migrations apply <scratch-uuid> --dir migrations --pattern "migrations/*/migration.sql"
   pnpm import:apply --remote --database mugenriki-import-check
   pnpm exec cf d1 delete <scratch-uuid> --force
   ```

   Never touch the unrelated `adu-tutor-d1` database.

3. Apply to production:

   ```sh
   pnpm import:apply --remote
   ```

   This defaults to `mugenriki-db`. The import is idempotent (deterministic ids and `INSERT OR IGNORE`), so re-running is safe and leaves counts unchanged.

### CPU measurement

Tail the worker's observability events into a capture file, then summarize them:

```sh
pnpm exec cf observability tail --worker mugenriki > cpu-capture.ndjson
node scripts/measure-cpu.ts cpu-capture.ndjson
```

The script reports per-route invocation counts, p50/p95/max CPU milliseconds and exceeded-CPU errors. Exit code 1 means exceeded-CPU events were captured; exit code 2 means worker events were present but no CPU field could be read.

### Workers AI

Every Generate click in the AI overview calls Workers AI and consumes the account's free allocation. Avoid repeated clicks unless needed.
