# Telegram runtime decision and retirement plan — 2026-12-24

## Decision

Cloudflare Worker is the canonical and only supported runtime for
@Quasar_2026_bot. Telegram Serverless is retired from repository CI/CD.
The old source is retained as a historical archive; it is not a supported
runtime and must not be deployed.

## Repository changes in this PR

- Remove .github/workflows/bot-deploy.yml; no workflow will run
  tgcloud push or tgcloud migrate.
- Remove the tgcloud CLI dependency and deploy/status/run scripts from
  bot/package.json.
- Remove bot/tgcloud.jsonc, which exists only to configure the retired
  platform.
- Rewrite bot/README-BOT.md as an explicit archive notice and point to
  worker/README.md.
- Declare Cloudflare Worker canonical in worker/README.md.
- Keep bot/tgcloud/** source/schema as historical evidence. It is not
  invoked by CI and is not automatically deployed.

## Important boundary: repo retirement is not remote decommissioning

This PR does not call Telegram Bot API, change setWebhook, delete a
Telegram Serverless application, remove its remote database, or deploy the
Cloudflare Worker. A workflow deletion only prevents future GitHub Actions
runs after this PR is merged. Any already deployed Telegram Serverless
application may continue to exist remotely.

Before manually deleting the old Serverless app or its database, the owner
must verify the Cloudflare Worker is healthy and currently owns the bot
webhook. Live status was not independently confirmed during this repository
audit. Do not remove remote data until its retention/migration needs are known.

## Validation

- Static review of both deployment workflows, both runtime READMEs, the old
  tgcloud package/configuration and handler.
- CI must validate the Draft PR before it is considered complete.
- No secrets read or requested; no deploy, webhook mutation, Telegram API
  request, or on-chain action performed.
