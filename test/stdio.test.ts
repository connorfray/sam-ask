/**
 * End-to-end check: start the server as a child process and talk to it over
 * stdio with the official MCP client, the same way Claude does.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const client = new Client({ name: "renewal-math-test-client", version: "0.0.0" });

describe("server over stdio", () => {
  before(async () => {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], stderr: "ignore" }));
  });

  after(async () => {
    await client.close();
  });

  test("advertises the six tools", async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      "discount_vs_list",
      "get_contract",
      "list_contracts",
      "notice_deadline",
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
      arguments: { contract_id: "RM-004", today: "2027-01-15" },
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
    const result = await client.callTool({ name: "get_contract", arguments: { contract_id: "RM-999" } });
    assert.equal(result.isError, true);
    const first = (result.content as Array<{ type: string; text?: string }>)[0];
    assert.match(first?.text ?? "", /No contract with id "RM-999"/);
  });
});
