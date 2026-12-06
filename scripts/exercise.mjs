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
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const serverPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const outputPath = fileURLToPath(new URL("../examples/exercise-output.txt", import.meta.url));

// A fixed "today" so the output is the same every time the script runs.
const TODAY = "2027-01-15";

const calls = [
  { name: "list_contracts", arguments: {} },
  { name: "list_contracts", arguments: { auto_renew: false } },
  { name: "get_contract", arguments: { contract_id: "RM-001" } },
  { name: "notice_deadline", arguments: { contract_id: "RM-001", today: TODAY } },
  { name: "notice_deadline", arguments: { contract_id: "RM-002", today: TODAY } },
  { name: "notice_deadline", arguments: { contract_id: "RM-003", today: TODAY } },
  { name: "notice_deadline", arguments: { contract_id: "RM-005", today: TODAY } },
  { name: "uplift_check", arguments: { contract_id: "RM-001" } },
  { name: "uplift_check", arguments: { contract_id: "RM-007" } },
  { name: "uplift_check", arguments: { contract_id: "RM-008" } },
  { name: "true_up_exposure", arguments: { contract_id: "RM-001" } },
  { name: "true_up_exposure", arguments: { contract_id: "RM-009" } },
  { name: "discount_vs_list", arguments: { contract_id: "RM-001" } },
  { name: "discount_vs_list", arguments: { contract_id: "RM-006" } },
  {
    name: "discount_vs_list",
    arguments: { list_price: 240, quoted_price: 180, contracted_discount_percent: 20, quantity: 800 },
  },
  { name: "get_contract", arguments: { contract_id: "RM-999" } },
];

const lines = [];
function say(text = "") {
  lines.push(text);
  console.log(text);
}

const client = new Client({ name: "renewal-math-exercise", version: "0.1.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: "ignore" }));

const info = client.getServerVersion();
say(`Connected to ${info?.name} ${info?.version} over stdio`);

const { tools } = await client.listTools();
say(`Tools: ${tools.map((tool) => tool.name).join(", ")}`);

for (const call of calls) {
  const result = await client.callTool(call);
  say();
  say(`>>> ${call.name} ${JSON.stringify(call.arguments)}`);
  if (result.isError) say("(tool reported an error)");
  for (const block of result.content) {
    if (block.type === "text") say(block.text);
  }
}

await client.close();

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, lines.join("\n") + "\n", "utf8");
console.error(`\nSaved to ${outputPath}`);
