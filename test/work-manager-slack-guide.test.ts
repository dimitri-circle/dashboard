import assert from "node:assert/strict";
import test from "node:test";
import { buildSlackDashboardGuide, guideReminderDate, runSlackDashboardGuide, slackGuideEnabled } from "../lib/work-manager/slack-guide";

test("guide stays off until explicitly enabled", async () => {
  assert.equal(slackGuideEnabled(undefined), false);
  assert.equal(slackGuideEnabled("false"), false);
  assert.equal(slackGuideEnabled("true"), true);
  const previous = process.env.WORK_MANAGER_SLACK_GUIDE_ENABLED;
  delete process.env.WORK_MANAGER_SLACK_GUIDE_ENABLED;
  try {
    assert.deepEqual(await runSlackDashboardGuide(new Date("2026-09-29T14:00:00Z")), { outcome: "disabled" });
  } finally {
    if (previous === undefined) delete process.env.WORK_MANAGER_SLACK_GUIDE_ENABLED;
    else process.env.WORK_MANAGER_SLACK_GUIDE_ENABLED = previous;
  }
});

test("a scheduled guide posts only to the developer channel when both channels are configured", async (t) => {
  const previousEnv = process.env;
  process.env = {
    ...previousEnv,
    WORK_MANAGER_SLACK_GUIDE_ENABLED: "true",
    WORK_MANAGER_SLACK_WORKSPACE_ID: "workspace",
    WORK_MANAGER_SLACK_CHANNEL_ID: "developer",
    WORK_MANAGER_SLACK_DESIGN_CHANNEL_ID: "design",
    SLACK_BOT_TOKEN: "test",
    SUPABASE_URL: "https://database.invalid",
    SUPABASE_SECRET_KEY: "test",
  };
  t.after(() => { process.env = previousEnv; });

  const recipients: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.href === "https://slack.com/api/chat.postMessage") {
      recipients.push((await request.json()).channel);
      return Response.json({ ok: true, ts: "123.456" });
    }
    assert.equal(url.hostname, "database.invalid");
    if (url.pathname.endsWith("/work_sources")) {
      const filter = url.searchParams.get("source_ref") || "";
      const sources = ["developer", "design"].filter((id) => filter.includes(id));
      return Response.json(sources.map((id) => ({ id, source_ref: id })));
    }
    assert.equal(url.pathname, "/rest/v1/work_slack_intake_prompts");
    if (request.method === "GET") return Response.json([]);
    if (request.method === "POST") return Response.json({ id: "delivery" });
    assert.equal(request.method, "PATCH");
    return new Response(null, { status: 204 });
  });

  const result = await runSlackDashboardGuide(new Date("2026-12-09T15:00:00Z"));
  assert.deepEqual(result, { outcome: "processed", date: "2026-12-09", results: [{ channelId: "developer", outcome: "sent" }] });
  assert.deepEqual(recipients, ["developer"]);
});

test("guide sends at 9 AM Central only on workdays", () => {
  assert.equal(guideReminderDate(new Date("2026-09-29T14:00:00Z")), "2026-09-29");
  assert.equal(guideReminderDate(new Date("2026-09-29T15:00:00Z")), null);
  assert.equal(guideReminderDate(new Date("2026-12-01T15:00:00Z")), "2026-12-01");
  assert.equal(guideReminderDate(new Date("2026-12-01T14:00:00Z")), null);
  assert.equal(guideReminderDate(new Date("2026-10-03T14:00:00Z")), null);
});

test("guide repeats every other workday and never repeats the same day", () => {
  const tuesday = "2026-09-29T14:00:00Z";
  assert.equal(guideReminderDate(new Date("2026-09-29T14:00:00Z"), tuesday), null);
  assert.equal(guideReminderDate(new Date("2026-09-30T14:00:00Z"), tuesday), null);
  assert.equal(guideReminderDate(new Date("2026-10-01T14:00:00Z"), tuesday), "2026-10-01");
  const friday = "2026-10-02T14:00:00Z";
  assert.equal(guideReminderDate(new Date("2026-10-05T14:00:00Z"), friday), null);
  assert.equal(guideReminderDate(new Date("2026-10-06T14:00:00Z"), friday), "2026-10-06");
  assert.equal(guideReminderDate(new Date("2026-10-06T14:00:00Z"), "invalid"), null);
});

test("guide names both supported commands without showing client-only data", () => {
  const guide = buildSlackDashboardGuide("https://dashboard-circleclick.vercel.app/");
  assert.match(guide, /@task-add/);
  assert.match(guide, /@task-status/);
  assert.match(guide, /this channel picks the workstream/);
  assert.doesNotMatch(guide, /add the workstream if your client has more than one/);
  assert.match(guide, /internal-only tasks stay private/);
  assert.match(guide, /https:\/\/dashboard-circleclick\.vercel\.app\/\|Open the dashboard/);
});
