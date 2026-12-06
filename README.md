# renewal-math-mcp

A small MCP server that does the arithmetic behind software renewals, so an AI model does not have to do it in its head.

When a software contract comes up for renewal, a handful of questions decide how much room you have:

- When is the last day I can give notice to stop an auto-renewal?
- Is the proposed price increase within the cap the contract allows?
- Are we using more than we bought (a true-up bill), or less (shelfware)?
- Does the quote really give the discount the contract promises?

Each one is simple math, but it is date math and percentage math, which language models get wrong often enough to matter. This server gives the model a tool for each question. The model reads the contract record, calls the tool, and reports numbers that were calculated, not guessed.

All contract data in this repo is synthetic. Vendor names, products, prices and terms are invented, and any resemblance to a real company or contract is coincidental.

## Authorship

The code in this repo was written by Claude Code (Anthropic's coding agent) under my direction and to my specification. I set the scope, the tools, the edge cases and the business rules, and reviewed the result. The domain knowledge (how notice periods, uplift caps, true-ups and discounts work in practice) is mine. The TypeScript is Claude's.

## What is in the box

| Tool | What it answers |
| --- | --- |
| `list_contracts` | Which contract records exist. Optional filters by text and by auto-renew flag. |
| `get_contract` | Every field of one record, by id. |
| `notice_deadline` | The last date notice can be given, the prior business day if that date is a weekend, and the days remaining. |
| `uplift_check` | The highest price the uplift cap allows, the overage in dollars and percentage points, and pass or fail. |
| `true_up_exposure` | Units over entitlement and what they cost, or unused units and what they are worth. |
| `discount_vs_list` | The discount a quote really gives, the shortfall against the contracted discount, and a flag. |

The four math tools accept a `contract_id`, raw numbers, or both. A value passed directly overrides the value on the record, which lets the model answer "what if" questions, for example "what if they came back at 126,000?".

## How the code is laid out

```
data/contracts.json   15 synthetic contract records
src/rules.ts          Business rules in one place (weekend days, holidays, true-up pricing, and so on)
src/math.ts           The math. Pure functions, no file access, no clock, no MCP code
src/contracts.ts      The record shape and the JSON loader
src/tools.ts          Picks inputs (record or direct values) and calls the math
src/server.ts         MCP wiring: tool names, input and output schemas
src/index.ts          Starts the server on stdio
test/                 Unit tests for the math, the tools and the data, plus an end-to-end stdio test
scripts/exercise.mjs  A small MCP client that calls every tool on the built server
examples/             Real output recorded from that client
```

The math is kept apart from the MCP wiring on purpose. You can read, test and change `src/math.ts` without knowing anything about MCP.

## Setup

You need Node.js 22.18 or later (built and tested on Node 26) and git.

```powershell
git clone <this repo>
```

```powershell
cd renewal-math-mcp
```

```powershell
npm install
```

```powershell
npm run build
```

```powershell
npm test
```

`npm run build` compiles the TypeScript into `dist/`. The server entry point is `dist/index.js`.

### Use it in Claude Code

From any folder, register the server with the full path to `dist/index.js`:

```powershell
claude mcp add renewal-math -- node C:\path\to\renewal-math-mcp\dist\index.js
```

Or add it to a project by putting this in a `.mcp.json` file at the project root:

```json
{
  "mcpServers": {
    "renewal-math": {
      "command": "node",
      "args": ["C:\\path\\to\\renewal-math-mcp\\dist\\index.js"]
    }
  }
}
```

Start Claude Code and run `/mcp` to confirm that `renewal-math` is connected. Then ask something like "Which contracts have a notice deadline in the next 120 days?".

### Use it in Claude Desktop

Open Settings, then Developer, then Edit Config. That opens `claude_desktop_config.json` (on Windows it is in `%APPDATA%\Claude`, on macOS in `~/Library/Application Support/Claude`). Add the server:

```json
{
  "mcpServers": {
    "renewal-math": {
      "command": "node",
      "args": ["C:\\path\\to\\renewal-math-mcp\\dist\\index.js"]
    }
  }
}
```

Save the file and restart Claude Desktop. The six tools appear in the tools menu of a new chat.

### Use your own records

Set the `RENEWAL_MATH_DATA` environment variable to the path of another JSON file with the same fields as `data/contracts.json`. The file is checked on startup and the server refuses to start if a record is malformed.

## Worked examples

The output below is real. It was produced by `npm run exercise`, which starts the built server as a child process and calls it over stdio with the official MCP client. The full run is in [examples/exercise-output.txt](examples/exercise-output.txt). "Today" is fixed at 2027-01-15 so the run is repeatable.

### 1. A notice deadline that falls on a Saturday

Contract RM-003 ends on 2027-05-31 and needs 30 days of notice. Counting back gives 2027-05-01, which is a Saturday. Nobody is in the vendor's office to receive a notice that day, so the safe date is the Friday before, which is also in the prior month.

Request:

```json
{ "name": "notice_deadline", "arguments": { "contract_id": "RM-003", "today": "2027-01-15" } }
```

Reply:

```json
{
  "contract_id": "RM-003",
  "term_end_date": "2027-05-31",
  "notice_period_days": 30,
  "auto_renew": true,
  "today": "2027-01-15",
  "raw_deadline": "2027-05-01",
  "raw_deadline_weekday": "Saturday",
  "raw_deadline_is_business_day": false,
  "last_safe_notice_date": "2027-04-30",
  "last_safe_notice_weekday": "Friday",
  "days_remaining_raw": 106,
  "days_remaining_safe": 105,
  "status": "open",
  "action_needed": true,
  "summary": "Send notice by 2027-04-30 (Friday) to stop the auto-renewal. 105 day(s) left."
}
```

### 2. A renewal quote over the uplift cap

Contract RM-001 costs 120,000 a year and caps renewal increases at 5%. The vendor proposes 129,600, an 8% increase.

Request:

```json
{ "name": "uplift_check", "arguments": { "contract_id": "RM-001" } }
```

Reply:

```json
{
  "contract_id": "RM-001",
  "current_price": 120000,
  "proposed_price": 129600,
  "uplift_cap_percent": 5,
  "allowed_max_price": 126000,
  "proposed_increase_amount": 9600,
  "proposed_uplift_percent": 8,
  "overage_amount": 3600,
  "overage_percent": 3,
  "pass": false,
  "status": "over_cap",
  "summary": "Fail. The proposed price 129600.00 is 3600.00 above the 5% cap (maximum 126000.00), which is 3 percentage points over."
}
```

The same quote also fails the discount check. The contract promises 20% off list, and the quoted unit price works out to 13.6% off:

```json
{ "name": "discount_vs_list", "arguments": { "contract_id": "RM-001" } }
```

```json
{
  "contract_id": "RM-001",
  "list_price": 300,
  "quoted_price": 259.2,
  "contracted_discount_percent": 20,
  "quantity": 500,
  "contracted_net_price": 240,
  "effective_discount_percent": 13.6,
  "shortfall_percent": 6.4,
  "shortfall_per_unit": 19.2,
  "shortfall_total": 9600,
  "pass": false,
  "flag": "below_contract",
  "summary": "Fail. The quote gives 13.6% off list, not the contracted 20%. Shortfall is 19.20 per unit, 9600.00 in total."
}
```

### 3. Shelfware worth more than the price increase being argued over

Contract RM-009 entitles 800 hosts and only 430 are in use.

Request:

```json
{ "name": "true_up_exposure", "arguments": { "contract_id": "RM-009" } }
```

Reply:

```json
{
  "contract_id": "RM-009",
  "entitled_quantity": 800,
  "deployed_quantity": 430,
  "unit_price": 192,
  "true_up_unit_price": 192,
  "over_deployment_units": 0,
  "exposure_amount": 0,
  "unused_units": 370,
  "unused_entitlement_value": 71040,
  "utilization_percent": 53.75,
  "status": "under_deployed",
  "summary": "Under-deployed by 370 unit(s). Unused entitlement is worth 71040.00 per year."
}
```

The opposite case, over-deployment, looks like this for RM-001 (500 entitled, 540 deployed):

```json
{
  "contract_id": "RM-001",
  "entitled_quantity": 500,
  "deployed_quantity": 540,
  "unit_price": 240,
  "true_up_unit_price": 240,
  "over_deployment_units": 40,
  "exposure_amount": 9600,
  "unused_units": 0,
  "unused_entitlement_value": 0,
  "utilization_percent": 108,
  "status": "over_deployed",
  "summary": "Over-deployed by 40 unit(s). True-up exposure is 9600.00 per year."
}
```

## Edge cases covered by the tests

- Leap years: a deadline that lands on 29 February, a term that ends on 29 February, the same count in a non-leap year, and the century rule (2100 is not a leap year, 2000 was).
- Month ends: counting back across months of different lengths, and a safe date that lands in the month before the raw deadline.
- Weekends: Saturday and Sunday deadlines both move back to Friday. The raw date and the safe date are both returned.
- Deadlines that are due today, already missed, or in the gap between the safe date and the raw date.
- Zero days of notice, and contracts that do not auto-renew.
- Uplift cap of zero (a price hold), no cap at all, a quote exactly at the cap, one cent over the cap, and a price decrease.
- Over-deployed, under-deployed, matched, nothing entitled, and nothing deployed.
- Quotes that meet, beat or fall short of the contracted discount, a quote above list price, a zero discount, and a 100% discount.
- Prices that need rounding to cents.
- Bad input: dates that do not exist, negative numbers, fractions of a unit, unknown contract ids, and missing values. These come back as readable tool errors, not crashes.

## Assumptions

These are the rules the math follows today. They are my working defaults, written down so they can be challenged. Most of them are single values in `src/rules.ts`.

Notice deadline

- The notice period is counted in calendar days, back from the term end date. Deadline = term end date minus notice days. (Rule `noticeCountsFrom` can switch this to count back from the day after the term ends.)
- Notice given on the deadline day itself counts as on time.
- If the deadline is not a business day, the safe date is the closest business day before it. It never moves forward.
- Business days are Monday to Friday. No public holidays are loaded by default (rule `holidays` takes a list of dates).
- No extra safety margin is taken off the deadline (rule `noticeSafetyBufferDays` is 0).
- Days remaining are calendar days. The status (open, due today, missed) is judged against the safe date, not the raw date.
- A contract that does not auto-renew still gets a notice date, for planning, but is never marked as needing action.
- Dates are plain calendar dates with no time of day and no time zone. If no `today` is passed, the server uses the current date on the machine it runs on.

Uplift check

- The cap is a simple percentage of the current annual price for the same scope. No compounding over multi-year terms and no inflation index.
- A proposed price exactly at the cap passes.
- A cap of 0 means a price hold: any increase fails.
- No cap means the check passes with status `no_cap`, because there is no contract term to breach. That is not the same as the price being acceptable.
- The overage percent is in percentage points of the current price (an 8% increase against a 5% cap is 3 points over).

True-up exposure

- Each over-deployed unit is charged at the contract unit price for a full year (rule `trueUpPriceMultiplier` is 1). No proration, no back-billing for earlier periods, no penalty rate.
- Unused entitlement is valued at the contract unit price for a full year.
- Quantities are whole units.

Discount versus list

- The contracted discount is a percentage off the list price in force at renewal.
- The contracted net price is rounded to cents before it is compared with the quote.
- The shortfall percent is in percentage points (20% promised, 13.6% given, 6.4 points short).
- When a contract id is used, the total shortfall is multiplied by the entitled quantity.

Money and rounding

- All amounts are in one currency, called dollars. No tax, no currency conversion.
- Money is rounded to cents and percentages to two decimal places, with halves rounded away from zero.

Data

- In every record, the unit price is the list price less the contracted discount, the annual price is the unit price times the entitled quantity, and the proposed renewal price is the quoted unit price times the entitled quantity. A test checks this.
- Because the list price is held flat in the sample data, any quote with a price increase also falls short of the contracted discount. In real life the list price often rises too, which is one of the ways a discount quietly erodes.

This is a calculator, not legal advice. Real notice clauses vary (written form, delivery method, business days versus calendar days, who must receive it). Read the contract.

## Changing the rules

Open `src/rules.ts`. Each rule is one named value with a comment that says what it does. Change the value in `DEFAULT_RULES`, run `npm test` to see which expectations move, then `npm run build`. The tests include examples of each rule being changed.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm test` | Run all tests with the Node test runner |
| `npm run typecheck` | Type-check source and tests without building |
| `npm run exercise` | Call every tool on the built server over stdio and save the output |
| `npm start` | Start the server on stdio (it waits for an MCP client) |

Built with the official MCP TypeScript SDK (`@modelcontextprotocol/server` version 2) and zod.
