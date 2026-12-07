/**
 * Starts the built server (dist/index.js) as a child process, calls every
 * tool at least once over stdio, prints each request and reply, and saves the
 * same text to examples/exercise-output.txt.
 *
 * Run "npm run build" first, then "npm run exercise".
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { createServer } from "node:http";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/client/stdio";

const serverPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const outputPath = fileURLToPath(new URL("../examples/exercise-output.txt", import.meta.url));

// A fixed "today" so the output is the same every time the script runs.
const TODAY = "2027-01-15";

const calls = [
  { name: "list_contracts", arguments: {} },
  { name: "list_contracts", arguments: { auto_renew: false } },
  { name: "get_contract", arguments: { contract_id: "LF-001" } },
  { name: "notice_deadline", arguments: { contract_id: "LF-001", today: TODAY } },
  { name: "notice_deadline", arguments: { contract_id: "LF-002", today: TODAY } },
  { name: "notice_deadline", arguments: { contract_id: "LF-003", today: TODAY } },
  { name: "notice_deadline", arguments: { contract_id: "LF-005", today: TODAY } },
  { name: "uplift_check", arguments: { contract_id: "LF-001" } },
  { name: "uplift_check", arguments: { contract_id: "LF-007" } },
  { name: "uplift_check", arguments: { contract_id: "LF-008" } },
  { name: "true_up_exposure", arguments: { contract_id: "LF-001" } },
  { name: "true_up_exposure", arguments: { contract_id: "LF-009" } },
  { name: "discount_vs_list", arguments: { contract_id: "LF-001" } },
  { name: "discount_vs_list", arguments: { contract_id: "LF-006" } },
  {
    name: "discount_vs_list",
    arguments: { list_price: 240, quoted_price: 180, contracted_discount_percent: 20, quantity: 800 },
  },
  { name: "date_status", arguments: { date: "2027-02-01", today: TODAY } },
  { name: "date_status", arguments: { date: "2027-01-10", today: TODAY, as_of: "2027-01-05" } },
  { name: "date_status", arguments: { date: "2026-12-20", today: TODAY, as_of: "2027-01-05" } },
  { name: "date_status", arguments: { date: "2026-12-20", today: TODAY } },
  { name: "fiscal_year_split", arguments: { contract_id: "LF-012" } },
  { name: "fiscal_year_split", arguments: { start_date: "2026-10-01", end_date: "2029-09-30", total_cost: 109600 } },
  { name: "price_change", arguments: { previous_annual: 120000, current_annual: 129600 } },
  {
    name: "price_change",
    arguments: {
      previous_annual: 18000,
      current_annual: 91800,
      years_apart: 3,
      previous_source_kind: "invoice",
      current_source_kind: "quote",
    },
  },
  { name: "deadline_state", arguments: { deadline_date: "2027-04-01", today: TODAY, deadline_type: "notice", po_issued: true } },
  {
    name: "deadline_state",
    arguments: { deadline_date: "2027-01-10", today: TODAY, deadline_type: "quote_expiry", source_kind: "unsigned_quote" },
  },
  {
    name: "deadline_state",
    arguments: {
      deadline_date: "2026-12-31",
      today: TODAY,
      deadline_type: "term_end",
      source_kind: "signed_contract",
      current_term_end: "2027-12-31",
    },
  },
  { name: "deadline_state", arguments: { deadline_date: "2026-12-30", today: TODAY, deadline_type: "notice", source_kind: "signed_contract" } },
  { name: "get_contract", arguments: { contract_id: "LF-999" } },
  {
    name: "compare_options",
    arguments: {
      as_of: TODAY,
      baseline: { label: "FY27 paid", annual: 84000, quantity: 400, source: "[Order Form 2026 p.1]" },
      options: [
        { label: "1-year", annual: 88200, term_years: 1, quantity: 400, source: "[Quote LQ-1101 p.1]" },
        { label: "3-year", annual: 86520, term_years: 3, quantity: 400, printed_total: 259560, source: "[Quote LQ-1102 p.1]" },
        { label: "5-year", annual: 85680, term_years: 5, quantity: 400, source: "[Quote LQ-1103 p.1]" },
      ],
    },
  },
  {
    name: "compare_options",
    arguments: {
      as_of: "2027-03-01",
      baseline: { annual: 52800, quantity: 240 },
      options: [
        { label: "Q-2207", annual: 48600, quantity: 180, expires: "2027-02-15" },
        { label: "Q-2231", years: [46800, 48204], quantity: 180, printed_total: 95040, expires: "2027-04-30" },
      ],
    },
  },
  { name: "stay_test", arguments: { full_price: 52800, reduced_price: 48600, cut_quantity: 60, full_quantity: 240 } },
  {
    name: "nte_sizing",
    arguments: {
      nte: 420000,
      baseline: 310000,
      allowance: 15000,
      scenarios: [
        {
          name: "Planned growth",
          blocks: [
            { label: "Extra seats", quantity: 120, unit_price: 30, periods: 12 },
            { label: "Premium add-on", quantity: 40, unit_price: 45, periods: 12 },
          ],
        },
        {
          name: "Full rollout",
          blocks: [
            { label: "Extra seats", quantity: 300, unit_price: 30, periods: 12 },
            { label: "Premium add-on", quantity: 40, unit_price: 45, periods: 12 },
          ],
        },
      ],
    },
  },
  { name: "proration_check", arguments: { annual: 27600, start_date: "2027-02-10", end_date: "2027-12-31", check_amount: 25180.27 } },
  { name: "escalation_schedule", arguments: { base: 64000, rates: [3, 4, 5] } },
  { name: "savings_summary", arguments: { baseline: 126000, quoted: 139860, final: 121500, term_years: 3, effective_date: "2026-08-01" } },
  { name: "savings_summary", arguments: { baseline: 72400, quoted: 78192, final: 74572, term_years: 2, effective_date: "2026-11-15" } },
];

// Calls for the second run, with the app tools turned on. Both apps are
// pointed at a port with nothing listening, so no real app is contacted and
// every call shows the "app is not running" answer.
const appCalls = [
  { name: "runway_title", arguments: { q: "Pennant BI Server" } },
  { name: "runway_titles", arguments: { ends_to: "2027-06-30", open: true } },
  { name: "daybook_radar", arguments: {} },
  { name: "daybook_coming_up", arguments: { days: 90 } },
  { name: "daybook_vendor_record", arguments: { category_id: "12" } },
  { name: "daybook_search", arguments: { q: "renewal quote" } },
];

const lines = [];
function say(text = "") {
  lines.push(text);
  console.log(text);
}

const client = new Client({ name: "sam-ask-exercise", version: "0.1.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: "ignore" }));

const info = client.getServerVersion();
say(`Connected to ${info?.name} ${info?.version} over stdio`);

const { tools } = await client.listTools();
say(`Tools: ${tools.map((tool) => tool.name).join(", ")}`);

async function run(mcpClient, list) {
  for (const call of list) {
    const result = await mcpClient.callTool(call);
    say();
    say(`>>> ${call.name} ${JSON.stringify(call.arguments)}`);
    if (result.isError) say("(tool reported an error)");
    for (const block of result.content) {
      if (block.type === "text") say(block.text);
    }
  }
}

await run(client, calls);
await client.close();

// Second run: app tools on, apps off.
const spare = createServer();
await new Promise((resolve) => spare.listen(0, "127.0.0.1", resolve));
const deadPort = spare.address().port;
await new Promise((resolve) => spare.close(resolve));
const dead = `http://127.0.0.1:${deadPort}`;

const appsClient = new Client({ name: "sam-ask-exercise", version: "0.1.0" });
await appsClient.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    stderr: "ignore",
    env: { ...getDefaultEnvironment(), SAM_ASK_APPS: "1", SAM_RUNWAY_URL: dead, SAM_DAYBOOK_URL: dead },
  }),
);
say();
say("=== Second run: SAM_ASK_APPS=1, both apps pointed at an unused port ===");
say(`Tools: ${(await appsClient.listTools()).tools.map((tool) => tool.name).join(", ")}`);
await run(appsClient, appCalls);
await appsClient.close();

mkdirSync(dirname(outputPath), { recursive: true });
// The unused port differs on every run, so it is masked to keep the saved file stable.
const text = lines.join("\n").replaceAll(dead, "http://127.0.0.1:<unused port>");
writeFileSync(outputPath, text + "\n", "utf8");
console.error(`\nSaved to ${outputPath}`);
