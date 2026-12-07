/**
 * Opt-in integration run. Not part of "npm test".
 *
 * Starts the built SAM Ask server with the app tools on, calls each live tool
 * against the DEMO copies of SAM Runway and SAM Daybook, then answers three
 * cross-app questions. The real replies are saved to
 * examples/integration-output.txt.
 *
 * Before it reads anything, the script checks that it is talking to demo data:
 *   - Both apps' /api/ping must say "profile": "demo".
 *   - Every source file SAM Runway has loaded must sit in a folder named "demo".
 * If any check fails it stops. SAM Ask itself is also started with
 * SAM_RUNWAY_REQUIRE_PROFILE=demo and SAM_DAYBOOK_REQUIRE_PROFILE=demo, so the
 * client refuses any other profile on every call.
 *
 * Start the two demo servers first (see README), then:
 *   npm run build
 *   npm run integration
 *
 * Addresses (override with environment variables):
 *   SAM_RUNWAY_DEMO_URL   default http://127.0.0.1:8765
 *   SAM_DAYBOOK_DEMO_URL  default http://127.0.0.1:8791
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/client/stdio";

const serverPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const outputPath = fileURLToPath(new URL("../examples/integration-output.txt", import.meta.url));

const RUNWAY = process.env.SAM_RUNWAY_DEMO_URL || "http://127.0.0.1:8765";
const DAYBOOK = process.env.SAM_DAYBOOK_DEMO_URL || "http://127.0.0.1:8791";

function stop(message) {
  console.error(`\nStopped: ${message}\nNothing was read from either app.`);
  process.exit(1);
}

async function getJson(url) {
  const response = await fetch(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

// ---------- guards: demo data only ----------

for (const url of [RUNWAY, DAYBOOK]) {
  if (new URL(url).hostname !== "127.0.0.1") stop(`${url} is not on 127.0.0.1.`);
}

async function demoPing(name, base) {
  let ping;
  try {
    ping = await getJson(`${base}/api/ping`);
  } catch (error) {
    stop(`${name} did not answer /api/ping at ${base} (${error.message}). Start its demo first.`);
  }
  if (ping.profile !== "demo") {
    stop(`${name} at ${base} is running profile "${ping.profile ?? "unknown"}". This script only reads demo data.`);
  }
  return ping;
}

const runwayPing = await demoPing("SAM Runway", RUNWAY);
const daybookPing = await demoPing("SAM Daybook", DAYBOOK);

let runwayStatus;
try {
  runwayStatus = await getJson(`${RUNWAY}/api/status`);
} catch (error) {
  stop(`SAM Runway did not answer at ${RUNWAY} (${error.message}). Start it on the demo data first.`);
}
const runwayPaths = (runwayStatus.sources ?? []).flatMap((source) => source.paths ?? []);
const notDemo = runwayPaths.filter((path) => !/[\\/]demo[\\/]/.test(path));
if (runwayPaths.length === 0 || notDemo.length > 0) {
  stop(`SAM Runway at ${RUNWAY} has sources outside a "demo" folder (${notDemo.length} of ${runwayPaths.length}).`);
}

// ---------- output ----------

const lines = [];
function say(text = "") {
  lines.push(text);
  console.log(text);
}

/** Hide this computer's folder layout, and ids that change on every run. */
function mask(text) {
  return text
    .replace(/[A-Za-z]:(?:\\\\|\\|\/)(?:[^"\\/]+(?:\\\\|\\|\/))*?(demo|_demo)(?=\\\\|\\|\/)/g, "<$1>")
    .replace(/"pid":\s*\d+/g, '"pid": 0')
    .replace(/"install_id":\s*"[^"]*"/g, '"install_id": "<masked>"');
}

const client = new Client({ name: "sam-ask-integration", version: "0.1.0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    stderr: "ignore",
    env: {
      ...getDefaultEnvironment(),
      SAM_ASK_APPS: "1",
      SAM_RUNWAY_URL: RUNWAY,
      SAM_DAYBOOK_URL: DAYBOOK,
      SAM_RUNWAY_REQUIRE_PROFILE: "demo",
      SAM_DAYBOOK_REQUIRE_PROFILE: "demo",
    },
  }),
);

let failures = 0;

/** Call one tool, print the request and the full reply, and return the structured result. */
async function call(name, args, { expectOk = true } = {}) {
  const result = await client.callTool({ name, arguments: args });
  say();
  say(`>>> ${name} ${JSON.stringify(args)}`);
  for (const block of result.content) {
    if (block.type === "text") say(block.text);
  }
  const structured = result.structuredContent ?? {};
  if (expectOk && (result.isError || structured.ok === false)) {
    failures += 1;
    say(`(unexpected: this call did not succeed)`);
  }
  return structured;
}

const today = runwayStatus.today;
const plusDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

say(`SAM Ask integration run against demo data. Today in the demo: ${today}.`);
say(`SAM Runway at ${RUNWAY} (profile "${runwayPing.profile}", all ${runwayPaths.length} source paths in a demo folder).`);
say(`SAM Daybook at ${DAYBOOK} (profile "${daybookPing.profile}").`);

// ---------- part 1: every live tool once ----------

say();
say("=== Part 1: each live tool ===");
const titles = await call("runway_titles", { open: true, ends_to: plusDays(today, 30) });
await call("runway_title", { q: "Tessaly" });
const tessaly = await call("runway_title", { q: "Tessaly CRM" });
await call("runway_title", { id: "r:tessaly_crm", section: "price_history" });
const radar = await call("daybook_radar", {});
const coming = await call("daybook_coming_up", { days: 30, past: 14 });
await call("daybook_search", { q: "true-up" });
await call("daybook_vendor_record", { vendor: "Tessaly" });
await call("daybook_vendor_record", { vendor: "No Such Vendor" }, { expectOk: false });

// ---------- part 2: cross-app questions ----------

say();
say("=== Part 2: cross-app questions ===");

// Question 1. What is due in the next 30 days, and what am I waiting on for those vendors?
say();
say("--- Question 1: what is due in the next 30 days, and what am I waiting on for those vendors? ---");
say("Calls used: daybook_coming_up and daybook_radar (both shown in part 1). Joined on category ids:");
{
  const items = (coming.data?.items ?? []).filter((item) => !item.past_due && item.type === "feed");
  const waiting = (radar.data?.tasks ?? []).filter((task) => task.waiting_name);
  const dueCategories = new Set(items.flatMap((item) => item.category_ids ?? []));
  const answer = {
    due_in_next_30_days: items.map((item) => ({
      date: item.date,
      what: item.label,
      title: item.title,
      category_ids: item.category_ids,
    })),
    waiting_on_for_those_vendors: waiting
      .filter((task) => (task.categories ?? []).some((id) => dueCategories.has(id)))
      .map((task) => ({
        task: task.text,
        waiting_on: task.waiting_name,
        waiting_since: task.waiting_since,
        due: task.due,
        category_ids: task.categories,
      })),
  };
  say(JSON.stringify(answer, null, 2));
}

// Question 2. What are we paying for Tessaly CRM, is the change a price change, and how does it fall across fiscal years?
say();
say("--- Question 2: what are we paying for Tessaly CRM, and is the change from last year a price change? ---");
{
  const position = tessaly.data?.record?.position ?? {};
  say(`From runway_title: annual_current ${position.annual_current} (${position.annual_current_source}), ` +
      `annual_previous ${position.annual_previous} (${position.previous_source}), ` +
      `term ${position.start_date} to ${position.end_date}.`);
  await call("price_change", {
    previous_annual: position.annual_previous,
    current_annual: position.annual_current,
    previous_source_kind: position.previous_source,
    current_source_kind: position.annual_current_source,
  });
  await call("fiscal_year_split", {
    start_date: position.start_date,
    end_date: position.end_date,
    total_cost: position.annual_current,
  });
}

// Question 3. The nearest notice date: how urgent is it, is it still open, and do the two apps agree on it?
// A notice date that has already passed is preferred; if none has, the next one coming up is used.
say();
say("--- Question 3: what is the nearest notice date, is it still open, and does SAM Runway agree? ---");
{
  const notices = (coming.data?.items ?? []).filter((item) => item.type === "feed" && /notice/i.test(item.label ?? ""));
  const passed = notices.find((item) => item.past_due) ?? notices.find((item) => !item.past_due);
  if (!passed) {
    say("No notice date in the demo window today, so this question is skipped.");
  } else {
    const asOf = String(coming.data?.as_of ?? "").slice(0, 10);
    say(`From daybook_coming_up: "${passed.label}" for ${passed.title} is ${passed.date}. The feed is as of ${asOf}.`);
    await call("date_status", { date: passed.date, today, as_of: asOf, record_open: true });
    const other = await call("runway_title", { q: passed.title });
    const position = other.data?.record?.position ?? {};
    const same = position.notice_by === passed.date;
    say(
      `SAM Runway's view of the same title: notice by ${position.notice_by ?? "not recorded"}, term end ${position.end_date}, ` +
        `status "${position.status}", PO issued "${position.po_issued ?? "no"}". ` +
        (same ? "The two apps agree on the notice date." : "The two apps DISAGREE on the notice date."),
    );
    if (!same) failures += 1;
    await call("deadline_state", {
      deadline_date: passed.date,
      today,
      deadline_type: "notice",
      source_kind: "tracker",
      po_issued: /^yes$/i.test(String(position.po_issued ?? "")),
      not_renewing: /not renewing/i.test(String(position.status ?? "")),
      current_term_end: position.end_date,
      deadline_term_end: position.end_date,
    });
  }
}

await client.close();

say();
say(failures === 0 ? "All live calls succeeded." : `${failures} live call(s) did not succeed.`);
void titles;

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, mask(lines.join("\n")) + "\n", "utf8");
console.error(`\nSaved to ${outputPath}`);
process.exit(failures === 0 ? 0 : 1);
