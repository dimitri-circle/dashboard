# Work Manager automation bridge

This bridge lets the existing Google Apps Script remain the collector while the CircleClick dashboard becomes the human-owned project record.

## Operational loop

```text
Slack channel or Google Meet notes
              ↓
Existing collector normalizes only work fields
              ↓
POST /api/work-manager/ingest with a shared secret
              ↓
Exact source mapping chooses one client and one Work Manager channel
              ↓
New automation-owned work updates automatically
Human-edited work receives a review suggestion and is never silently overwritten
              ↓
Team uses Start / Block / Complete / Details in the dashboard
              ↓
Read-only client review link shows only client-visible work
```

The bridge does not read Slack or Google Meet itself. It accepts normalized findings from an approved collector. It does not send email or post to Slack.

The optional Slack candidate endpoint adds an AI classification step before this normalized bridge. It still never reads or posts to Slack directly.

## Source mapping

Each collector source must be registered in Work Manager before its first ingest:

- `sourceKind`: `slack` or `google_meet`
- `workspaceRef`: a stable workspace key, or an empty string
- `sourceRef`: the Slack channel ID or a stable Meet-series key
- `clientId` and `channelId`: the exact destination lane

Unmatched or inactive sources fail closed; findings are never guessed into a client.

## Request

Set `WORK_MANAGER_INGEST_SECRET` to a random value of at least 24 characters in the dashboard runtime and in the collector's protected configuration. Send it as a bearer token.

```http
POST /api/work-manager/ingest
Authorization: Bearer <WORK_MANAGER_INGEST_SECRET>
Content-Type: application/json
```

```json
{
  "sourceKind": "slack",
  "workspaceRef": "circleclick",
  "sourceRef": "C0BE2423W75",
  "items": [
    {
      "externalId": "1712345678.9012",
      "title": "Publish founder interview",
      "nowText": "Final edit is ready for review.",
      "nextText": "Approve the thumbnail, then publish.",
      "ownerName": "Award",
      "status": "in_progress",
      "dueDate": "2026-09-11",
      "sourceUrl": "https://circleclick.slack.com/archives/C0BE2423W75/p17123456789012",
      "clientVisible": true
    }
  ]
}
```

Send one to 50 items per request. `externalId` must remain stable across retries; for Slack, use the message or thread timestamp. Do not send full transcripts or raw channel history.

## Status safety

- Silence, reactions, and plans are not completion evidence.
- `done` without `completionEvidenceUrl` becomes `needs_evidence`.
- `blocked` without `blockerText` becomes `unknown`.
- Automation-created rows continue to update from the same source identity.
- Once a person edits a row, later automation changes become a visible suggestion. The person chooses whether to save it.

This gives retries idempotent identities while preserving human judgment as the final authority.

## ABK Apps Script adapter

The exact field mapping and fail-isolated sync helper for the existing ABK tracker is in
[`apps-script-abk-work-manager-adapter.gs`](./apps-script-abk-work-manager-adapter.gs).
It defaults every imported item to private, does not post to Slack, and leaves the existing
email and daily deduplicated Slack digest behavior unchanged.

## Hourly and on-demand Slack intake

Set `WORK_MANAGER_INTAKE_URL` in Apps Script to
`https://dashboard-circleclick.vercel.app/api/work-manager/intake/slack`, then run
`installHourlyWorkManagerTrigger()` once. The installer replaces only an older
trigger for the same hourly handler, preventing duplicate runs.

For immediate capture, have the existing Slack Events handler call
`sendSlackCandidatesToWorkManager_()` when a message contains
`@circleclick-task-add`. The hourly scan sends bounded new-message and thread
context to the same helper as a safety net. Exact source mapping remains required.

High-confidence candidates become work; low-confidence untagged chatter is ignored.
If OpenAI is unavailable, an explicitly tagged request still becomes a Needs
clarification item instead of being lost. Slack text is treated as untrusted data.

Dismissed work retains its source identity and audit history. Later scans return a
`dismissed` outcome instead of recreating or changing it. An operator can restore it
from **Dismissed work** in the dashboard.

## Direct Slack commands and channel guides

The direct Slack Events receiver accepts `@task-add <description> by <date> <client> [workstream]`,
`@task-status <client> [by <date>]`, and `@task-help` only from the configured CircleClick
developer and design channels. The status date is inclusive and interpreted in Central
Time. Replies stay in the command's thread. An incomplete add or status command saves a
pending draft, asks only for missing details, and accepts a reply from the original author
in that thread for seven days. Expired drafts are removed during later command handling.
A completed add draft creates a task using the original message
timestamp, so repeated Slack delivery cannot create a second task. The older
`@circleclick-task-add` spelling remains an alias. Status replies include only
client-visible, non-dismissed work; date-filtered results exclude tasks with no due date.

The dashboard's Vercel cron route `GET /api/work-manager/slack/guide` is protected by
`CRON_SECRET`. It checks at 9 AM America/Chicago on weekdays and posts one short,
top-level command guide in `#developer-requests` every other workday. The design
channel can still request help with `@task-help`. The existing
`work_slack_intake_prompts` unique delivery ledger prevents duplicate posts after
cron retries or concurrent invocations. Uncertain deliveries are not retried
automatically, so inspect Slack and the ledger before manually recovering one.

`WORK_MANAGER_SLACK_GUIDE_ENABLED` defaults to `false`. Before enabling it in
production, verify the new commands on the deployed build, the bot's membership
and active `work_sources` mapping in the developer channel, `SLACK_BOT_TOKEN`, and the
two channel-ID environment variables. Pause the previous Codex reminder to avoid
two senders. To stop future guide posts, set the flag back to `false` and redeploy;
this does not alter tasks or past messages.
