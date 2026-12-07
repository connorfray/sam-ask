/**
 * End-to-end check: start the server as a child process and talk to it over
 * stdio with the official MCP client, the same way Claude does.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/client/stdio";

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const client = new Client({ name: "sam-ask-test-client", version: "0.0.0" });

describe("server over stdio", () => {
  before(async () => {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], stderr: "ignore" }));
  });

  after(async () => {
    await client.close();
  });

  test("advertises the sixteen tools, and no app tools unless they are turned on", async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      "compare_options",
      "date_status",
      "deadline_state",
      "discount_vs_list",
      "escalation_schedule",
      "fiscal_year_split",
      "get_contract",
      "list_contracts",
      "notice_deadline",
      "nte_sizing",
      "price_change",
      "proration_check",
      "savings_summary",
      "stay_test",
      "true_up_exposure",
      "uplift_check",
    ]);
    for (const tool of tools) {
      assert.ok(tool.description, `${tool.name} has a description`);
      assert.ok(tool.outputSchema, `${tool.name} has an output schema`);
    }
  });

  test("a tool call returns structured content and matching text", async () => {
    const result = await client.callTool({
      name: "notice_deadline",
      arguments: { contract_id: "LF-004", today: "2027-01-15" },
    });
    assert.notEqual(result.isError, true);
    const structured = result.structuredContent as Record<string, unknown>;
    assert.equal(structured.raw_deadline, "2027-08-01");
    assert.equal(structured.last_safe_notice_date, "2027-07-30");
    const first = (result.content as Array<{ type: string; text?: string }>)[0];
    assert.deepEqual(JSON.parse(first?.text ?? ""), structured);
  });

  test("a null cap travels over the wire as no cap", async () => {
    const result = await client.callTool({
      name: "uplift_check",
      arguments: { current_price: 1000, proposed_price: 1500, uplift_cap_percent: null },
    });
    assert.equal((result.structuredContent as Record<string, unknown>).status, "no_cap");
  });

  test("an unknown contract id comes back as a tool error, not a crash", async () => {
    const result = await client.callTool({ name: "get_contract", arguments: { contract_id: "LF-999" } });
    assert.equal(result.isError, true);
    const first = (result.content as Array<{ type: string; text?: string }>)[0];
    assert.match(first?.text ?? "", /No contract with id "LF-999"/);
  });

  test("the four judgement tools answer over the wire", async () => {
    const structured = async (name: string, args: Record<string, unknown>) =>
      (await client.callTool({ name, arguments: args })).structuredContent as Record<string, unknown>;
    const status = await structured("date_status", { date: "2026-12-20", today: "2027-01-15", as_of: "2027-01-05" });
    assert.equal(status.label, "past at last update");
    const split = await structured("fiscal_year_split", { contract_id: "LF-012" });
    assert.deepEqual((split.portions as Array<{ label: string }>).map((p) => p.label), ["FY26", "FY27"]);
    const change = await structured("price_change", {
      previous_annual: 10000,
      current_annual: 35000,
      previous_source_kind: "invoice",
      current_source_kind: "quote",
    });
    assert.equal(change.flag, "check scope");
    const deadline = await structured("deadline_state", { deadline_date: "2027-03-01", today: "2027-01-15", po_issued: true });
    assert.equal(deadline.state, "done");
  });

  test("the six deal tools answer over the wire, with snake_case inputs", async () => {
    const structured = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      assert.notEqual(result.isError, true, `${name} answered without an error`);
      return result.structuredContent as Record<string, unknown>;
    };
    const compare = await structured("compare_options", {
      as_of: "2027-01-15",
      baseline: { annual: 84000, quantity: 400 },
      options: [
        { label: "3-year", annual: 86520, term_years: 3, quantity: 400, printed_total: 259560 },
        { label: "5-year", annual: 85680, term_years: 5, quantity: 400 },
      ],
    });
    const anchors = compare.anchors as Array<{ ask_total: number }>;
    assert.equal(anchors[0]?.ask_total, 257040);
    const stay = await structured("stay_test", { full_price: 52800, reduced_price: 48600, cut_quantity: 60, full_quantity: 240 });
    assert.equal(stay.overcharge, 9000);
    const nte = await structured("nte_sizing", {
      nte: 1000,
      baseline: 600,
      scenarios: [{ name: "s", blocks: [{ label: "b", quantity: 5, unit_price: 100 }] }],
    });
    assert.deepEqual(nte.over_ceiling, ["s"]);
    const prorate = await structured("proration_check", {
      annual: 27600,
      start_date: "2027-02-10",
      end_date: "2027-12-31",
      check_amount: 25180.27,
    });
    assert.equal((prorate.back_solve as { implied_start_date: string }).implied_start_date, "2027-02-02");
    const schedule = await structured("escalation_schedule", { base: 64000, rates: [3, 4, 5] });
    assert.equal(schedule.term_total, 270461.44);
    const savings = await structured("savings_summary", {
      baseline: 72400,
      quoted: 78192,
      final: 74572,
      term_years: 2,
      effective_date: "2026-11-15",
    });
    assert.equal(savings.direction, "increase");
    const bad = await client.callTool({ name: "escalation_schedule", arguments: { base: 1, rate: 2 } });
    assert.equal(bad.isError, true);
  });
});

describe("server over stdio with the app tools turned on", () => {
  const appsClient = new Client({ name: "sam-ask-test-client", version: "0.0.0" });

  before(async () => {
    // Point both apps at a port with nothing listening, so no real app is ever contacted.
    const spare = createServer();
    await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
    const dead = `http://127.0.0.1:${(spare.address() as AddressInfo).port}`;
    await new Promise((resolve) => spare.close(resolve));
    await appsClient.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [entry],
        stderr: "ignore",
        env: { ...getDefaultEnvironment(), SAM_ASK_APPS: "1", SAM_RUNWAY_URL: dead, SAM_DAYBOOK_URL: dead },
      }),
    );
  });

  after(async () => {
    await appsClient.close();
  });

  test("adds the six app tools", async () => {
    const names = (await appsClient.listTools()).tools.map((t) => t.name);
    assert.equal(names.length, 22);
    for (const name of [
      "runway_title",
      "runway_titles",
      "daybook_radar",
      "daybook_coming_up",
      "daybook_vendor_record",
      "daybook_search",
    ]) {
      assert.ok(names.includes(name), name);
    }
  });

  test("an app that is switched off gives a clear answer, not a failure", async () => {
    const result = await appsClient.callTool({ name: "runway_title", arguments: { q: "Pennant BI Server" } });
    assert.notEqual(result.isError, true);
    const structured = result.structuredContent as Record<string, unknown>;
    assert.equal(structured.outcome, "not_running");
    assert.match(String(structured.message), /SAM Runway is not running/);
    const daybook = await appsClient.callTool({ name: "daybook_search", arguments: { q: "renewal" } });
    assert.equal((daybook.structuredContent as Record<string, unknown>).outcome, "not_running");
  });
});

