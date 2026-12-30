# QUASAR Telegram group growth

This guide documents the first-party, privacy-conscious growth tools in `bot-worker.js`.

## Setup

1. Add the QUASAR bot to the target supergroup and promote it to administrator. It needs permission to manage invite links to create campaign links, and permission to send messages to welcome members and publish approved posts.
2. Run `worker/configure-telegram.sh` (or the repository's deployment setup) after deploying the worker. The webhook must include the `chat_member` update type; without it, join/leave events and invite attribution will be incomplete.
3. If complete message activity analytics are required, Telegram must deliver ordinary group messages to the bot. Review the bot's privacy-mode setting in BotFather and the group's privacy expectations before changing it. The bot deliberately does not reply to ordinary group messages.
4. Test with a private campaign invite and a test account before sharing links publicly.

## Admin commands (inside the group)

- `/growth` — current member count, tracked joins, active tracked members/authors and invite-source summary.
- `/invite launch-post` — create a named, expiring campaign invite link (100 simultaneous members maximum).
- `/content <topic>` — generate a QUASAR-safe post draft.
- `/question <topic>` — generate a discussion prompt.
- `/publish` — publish the pending draft after an administrator has reviewed it.
- `/cancelcontent` — discard the pending draft.

Only group administrators can run growth commands. Drafts expire after 24 hours. Generated content must not promise returns, imply that QUASAR is live on mainnet, or request funds, seed phrases or private keys.

## Growth loop learned from established communities

The implementation follows a measurable loop rather than optimizing raw member count:

1. **Acquisition:** named invite links identify which campaign actually brought members.
2. **Activation:** a concise welcome explains the project and gives a simple first step.
3. **Engagement:** useful posts and questions invite voluntary replies; AI drafts remain unpublished until reviewed.
4. **Retention:** compare returning active members over time, not just total joins.
5. **Safety:** keep moderation human-controlled; never buy members, mass-DM strangers or flood unrelated groups.

Combot's public feature set demonstrates the value of join/leave analytics, invite attribution, moderation and scheduled content. Rose's documentation emphasizes welcome flows and administrator-controlled group protection. Discord's official community guidance recommends measuring acquisition, first interaction and return visits together. These patterns are adapted to Telegram's Bot API and QUASAR's testnet-only status; no third-party bot code is copied.

## Data and limitations

The bot stores aggregate message counts and Telegram user IDs needed to deduplicate membership/activity events in the configured KV namespace. Per-member join records expire after 90 days; last-seen activity records expire after 30 days. It does not scrape member lists or send unsolicited direct messages. Telegram may not deliver every ordinary message when bot privacy mode is enabled, so message/activity analytics are necessarily partial unless the bot is configured to receive those updates. Invite attribution is available only when Telegram includes the invite link in a membership update. Analytics start when the feature is deployed; historical joins are not reconstructed.
