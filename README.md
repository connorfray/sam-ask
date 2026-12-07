# SAM Ask

A small MCP server that does the arithmetic and applies the working rules of software asset management (SAM), so an AI model does not have to do them in its head.

When a software contract comes up for renewal, a handful of questions decide how much room you have:

- When is the last day I can give notice to stop an auto-renewal?
- Is the proposed price increase within the cap the contract allows?
- Are we using more than we bought (a true-up bill), or less (shelfware)?
- Does the quote really give the discount the contract promises?

Behind those sit quieter judgement calls that a renewals desk makes every day:

- This date has passed. Is it overdue, or did it get handled after the list was last updated?
- How much of this contract lands in each fiscal year?
- Is this a price change, or did the scope change?
- Is this deadline still live, or already settled?

And when the quotes come in, the negotiation itself runs on arithmetic:

- Which of the 1, 3 and 5 year quotes is really cheapest, and what should I ask for?
- They cut the discount when we cut seats. Are we paying more per seat for less?
- The invoice says one figure. Which proration rule did they use, if any?
- How much did we save, and which fiscal year does it land in?

Each one is simple, but it is date math, percentage math and a rule that has to be applied the same way every time, which language models get wrong often enough to matter. SAM Ask gives the model a tool for each question. The model reads the contract record, calls the tool, and reports answers that were calculated, not guessed.

All data in this repo is synthetic. The contracts belong to Larkfield Group, a fictional company. Vendor names, products, people, prices and terms are invented, and any resemblance to a real company or contract is coincidental.

## The SAM family

SAM Ask is one of five linked projects that share the same fictional company, Larkfield Group, so a contract you see in one shows up in the others.

- **SAM Runway** is a renewals dashboard that runs on your own computer. It shows what is coming up for renewal, what it costs and what needs a decision.
- **SAM Daybook** is a daily notes app for the same work: tasks, vendor timelines and key dates.
- **SAM Ask** (this repo) is the "ask" layer. It lets an AI model answer questions with real math and fixed rules, and it can read from Runway and Daybook when they are running.
- **SAM Seat Calculator** models the cost of AI seat licences under different mixes of tiers.
- **SAM Lab** compares a local AI model with Claude on contract clause extraction.

Each project stands alone. Together they show one way of working: keep the data local, keep the rules written down, and let the model do the asking, not the arithmetic.

## Authorship

The code in this repo was written by Claude Code (Anthropic's coding agent) under the direction of Connor Fray (me) and to my specification. I set the scope, the tools, the edge cases and the business rules, and reviewed the result. The domain knowledge (how notice periods, uplift caps, true-ups and discounts work in practice) is mine. The TypeScript is Claude's.

## What is in the box

| Tool | What it answers |
| --- | --- |
| `list_contracts` | Which contract records exist. Optional filters by text and by auto-renew flag. |
| `get_contract` | Every field of one record, by id. |
| `notice_deadline` | The last date notice can be given, the prior business day if that date is a weekend, and the days remaining. |
| `uplift_check` | The highest price the uplift cap allows, the overage in dollars and percentage points, and pass or fail. |
| `true_up_exposure` | Units over entitlement and what they cost, or unused units and what they are worth. |
| `discount_vs_list` | The discount a quote really gives, the shortfall against the contracted discount, and a flag. |

| `date_status` | Whether a date is soon, upcoming, passed and needing confirmation, or truly overdue, judged against today and the date the source was last updated. |
| `fiscal_year_split` | How a cost divides over fiscal years, by days. |
| `price_change` | The change between two annual prices 1, 3 or 5 years apart, with a "check scope" flag when the swing is too big to be price alone. |
| `deadline_state` | Whether a deadline is Done or still Open. |

Six deal tools do the negotiation math. They take figures read from quotes and contracts:

| Tool | What it answers |
| --- | --- |
| `compare_options` | For each quote option against what you pay now: the year-one change in dollars and percent, term total, unit price and its change, a reduction penalty flag (fewer units, higher unit price), whether a printed total recomputes, whether the quote is stale, the cost of renewing year by year at 2, 3 and 5 percent instead, and the break-even escalation. Plus anchors: a longer term at a lower yearly rate sets the ask for a shorter one. |
| `stay_test` | Whether a reduced quote takes the cut units off at the current unit rate, and by how much it overcharges if not. |
| `nte_sizing` | A not-to-exceed ceiling against named growth scenarios: each scenario's total, its headroom, and which ones would need a change order. |
| `proration_check` | A partial-period charge under five billing conventions, which one an invoice matches, and when none does, the days, start date and months the invoice implies. |
| `escalation_schedule` | A multi-year price schedule from one rate or a rate for each year. |
| `savings_summary` | Hard savings, cost avoidance and lifetime value without double counting, an increase reported as an increase, and the fiscal-year split by the quarter the deal takes effect. |

They are built for SAM Agent, the family's negotiation agent (in progress), which calls them for every figure it puts in a draft.

The contract tools accept a `contract_id`, raw numbers, or both. A value passed directly overrides the value on the record, which lets the model answer "what if" questions, for example "what if they came back at 126,000?". `fiscal_year_split` also accepts a `contract_id`. The other three judgement tools take raw values.

Six more tools read from SAM Runway and SAM Daybook. They are off by default. See "Reading from SAM Runway and SAM Daybook" below.

## How the code is laid out

```
data/company.json     The fictional company: departments, vendors, products, resellers
data/portfolio.json   The shared demo portfolio, copied unchanged from SAM Runway (used by a test)
data/contracts.json   15 synthetic contract records for that company
src/rules.ts          Business rules in one place (weekend days, fiscal year start, thresholds, and so on)
src/math.ts           Renewal math. Pure functions, no file access, no clock, no MCP code
src/judgement.ts      Judgement rules (date status, fiscal split, price change, deadline state). Also pure
src/deals.ts          Deal math (options, stay test, NTE sizing, proration, escalation, savings). Also pure
src/deal-tools.ts     MCP wiring for the deal tools
src/contracts.ts      The record shape and the JSON loader
src/tools.ts          Picks inputs (record or direct values) and calls the math
src/server.ts         MCP wiring for the contract tools
src/rule-tools.ts     MCP wiring for the judgement tools
src/apps.ts           Read-only client for SAM Runway and SAM Daybook, with its safety rules
src/app-tools.ts      MCP wiring for the app tools (only when turned on)
src/index.ts          Starts the server on stdio
scripts/integration.mjs  Opt-in run against the demo copies of the two apps
test/                 Unit tests for the math, the rules, the tools, the data and the app client
                      (against a local mock server), plus end-to-end stdio tests
scripts/exercise.mjs  A small MCP client that calls every tool on the built server
examples/             Real output recorded from that client
```

The math and the rules are kept apart from the MCP wiring on purpose. You can read, test and change `src/math.ts`, `src/judgement.ts` and `src/deals.ts` without knowing anything about MCP.

## Setup

You need Node.js 22.18 or later (built and tested on Node 26) and git.

```powershell
git clone https://github.com/connorfray/sam-ask
```

```powershell
cd sam-ask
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
claude mcp add sam-ask -- node C:\path\to\sam-ask\dist\index.js
```

Or add it to a project by putting this in a `.mcp.json` file at the project root:

```json
{
  "mcpServers": {
    "sam-ask": {
      "command": "node",
      "args": ["C:\\path\\to\\sam-ask\\dist\\index.js"]
    }
  }
}
```

Start Claude Code and run `/mcp` to confirm that `sam-ask` is connected. Then ask something like "Which contracts have a notice deadline in the next 120 days?".

### Use it in Claude Desktop

Open Settings, then Developer, then Edit Config. That opens `claude_desktop_config.json` (on Windows it is in `%APPDATA%\Claude`, on macOS in `~/Library/Application Support/Claude`). Add the server:

```json
{
  "mcpServers": {
    "sam-ask": {
      "command": "node",
      "args": ["C:\\path\\to\\sam-ask\\dist\\index.js"]
    }
  }
}
```

Save the file and restart Claude Desktop. The tools appear in the tools menu of a new chat.

### Use your own records

Set the `SAM_ASK_DATA` environment variable to the path of another JSON file with the same fields as `data/contracts.json`. The file is checked on startup and the server refuses to start if a record is malformed.

### Reading from SAM Runway and SAM Daybook

SAM Ask can also read from the two sibling apps when they are running on the same computer. This is off by default. Turn it on by starting the server with the environment variable `SAM_ASK_APPS` set to `1`, for example in the Claude config:

```json
{
  "mcpServers": {
    "sam-ask": {
      "command": "node",
      "args": ["C:\\path\\to\\sam-ask\\dist\\index.js"],
      "env": { "SAM_ASK_APPS": "1" }
    }
  }
}
```

That adds six tools:

| Tool | What it asks |
| --- | --- |
| `runway_title` | SAM Runway: everything about one software title |
| `runway_titles` | SAM Runway: a filtered list of titles |
| `daybook_radar` | SAM Daybook: the open work that needs attention |
| `daybook_coming_up` | SAM Daybook: key dates ahead and recently passed |
| `daybook_vendor_record` | SAM Daybook: the full record for one vendor |
| `daybook_search` | SAM Daybook: search the notes |

The rules these tools follow are fixed in `src/apps.ts`:

- Read only. They send GET requests and nothing else. There is no code that can POST, PATCH, PUT or DELETE.
- This computer only. The address must be plain http on 127.0.0.1. Any other host, including `localhost` and other machines on the network, is refused before a request is made. Redirects are refused too.
- Ping first. Each call checks `/api/ping` on the app. For an older copy of SAM Runway with no ping route, `/api/status` is tried instead (only on a 404). If nothing answers, the tool returns a clear "app is not running" result and sends nothing else.
- Profile guard. Both apps say in their ping which profile they are running (`real` or `demo`). Every result reports it as `app_profile`. Set `SAM_RUNWAY_REQUIRE_PROFILE` or `SAM_DAYBOOK_REQUIRE_PROFILE` and any other profile is refused before anything is read. A SAM Runway reached through the `/api/status` fallback names no profile, so a required profile refuses it.
- Data, not instructions. Whatever the app returns is handed back as data. Text inside a note or a title is never treated as a command.

Settings, all optional:

| Variable | Default | Meaning |
| --- | --- | --- |
| `SAM_RUNWAY_URL` | `http://127.0.0.1:8765` | Where SAM Runway listens |
| `SAM_DAYBOOK_URL` | `http://127.0.0.1:8770` | Where SAM Daybook listens |
| `SAM_RUNWAY_PING_PATH` | `/api/ping` | Path that answers when SAM Runway is up (`/api/status` is the fallback on a 404) |
| `SAM_RUNWAY_REQUIRE_PROFILE` | not set | Only read SAM Runway when it runs this profile, for example `demo` |
| `SAM_DAYBOOK_PING_PATH` | `/api/ping` | Path that answers when SAM Daybook is up |
| `SAM_DAYBOOK_REQUIRE_PROFILE` | not set | Only read SAM Daybook when it runs this profile, for example `demo` |
| `SAM_ASK_APP_TIMEOUT_MS` | `5000` | How long to wait for an app |

The default SAM Daybook address is the one a normal install uses, so out of the box the tools read your own Daybook. To point SAM Ask at the demos, set `SAM_DAYBOOK_URL` to `http://127.0.0.1:8791`, and set both `SAM_RUNWAY_REQUIRE_PROFILE` and `SAM_DAYBOOK_REQUIRE_PROFILE` to `demo`.

`daybook_vendor_record` takes a vendor name or a category id. With a name, it looks the id up in the app's own category list first.

Status: the unit tests run these tools against a mock server. They have also been run against the demo data of both apps (see "Cross-app examples" below). They have not been run against anyone's real data.

## Worked examples

The output below is real. It was produced by `npm run exercise`, which starts the built server as a child process and calls it over stdio with the official MCP client. The full run is in [examples/exercise-output.txt](examples/exercise-output.txt). "Today" is fixed at 2027-01-15 so the run is repeatable.

### 1. A notice deadline that falls on a Saturday

Contract LF-003 ends on 2027-05-31 and needs 30 days of notice. Counting back gives 2027-05-01, which is a Saturday. Nobody is in the vendor's office to receive a notice that day, so the safe date is the Friday before, which is also in the prior month.

Request:

```json
{ "name": "notice_deadline", "arguments": { "contract_id": "LF-003", "today": "2027-01-15" } }
```

Reply:

```json
{
  "contract_id": "LF-003",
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

Contract LF-001 costs 120,000 a year and caps renewal increases at 5%. The vendor proposes 129,600, an 8% increase.

Request:

```json
{ "name": "uplift_check", "arguments": { "contract_id": "LF-001" } }
```

Reply:

```json
{
  "contract_id": "LF-001",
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
{ "name": "discount_vs_list", "arguments": { "contract_id": "LF-001" } }
```

```json
{
  "contract_id": "LF-001",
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

Contract LF-009 entitles 800 hosts and only 430 are in use.

Request:

```json
{ "name": "true_up_exposure", "arguments": { "contract_id": "LF-009" } }
```

Reply:

```json
{
  "contract_id": "LF-009",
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

The opposite case, over-deployment, looks like this for LF-001 (500 entitled, 540 deployed):

```json
{
  "contract_id": "LF-001",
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

### 4. A date that has passed: overdue, or just not updated?

A list of dates is only as fresh as its last update. A date that passed after the list was last updated may well have been dealt with. A date that was already in the past when the list was last updated, on a record that is still open, is the one to worry about.

Passed five days ago, list last updated ten days ago:

```json
{ "name": "date_status", "arguments": { "date": "2027-01-10", "today": "2027-01-15", "as_of": "2027-01-05" } }
```

```json
{
  "date": "2027-01-10",
  "today": "2027-01-15",
  "as_of": "2027-01-05",
  "record_open": true,
  "days_from_today": -5,
  "days_from_as_of": 5,
  "is_past": true,
  "status": "passed_confirm",
  "label": "passed, confirm",
  "overdue_signal": false,
  "summary": "The date passed 5 day(s) ago, but it was still ahead when the source was last updated on 2027-01-05. The outcome is unknown. Confirm what happened."
}```

Already past when the list was last updated:

```json
{ "name": "date_status", "arguments": { "date": "2026-12-20", "today": "2027-01-15", "as_of": "2027-01-05" } }
```

```json
{
  "date": "2026-12-20",
  "today": "2027-01-15",
  "as_of": "2027-01-05",
  "record_open": true,
  "days_from_today": -26,
  "days_from_as_of": -16,
  "is_past": true,
  "status": "past_at_last_update",
  "label": "past at last update",
  "overdue_signal": true,
  "summary": "The date was already 16 day(s) past when the source was last updated on 2027-01-05, and the record is still open. This is a real overdue signal."
}```

### 5. Splitting a contract over fiscal years

Larkfield's fiscal year starts in July. Contract LF-012 runs from 2026-04-16 to 2027-04-15, so it straddles two fiscal years.

```json
{ "name": "fiscal_year_split", "arguments": { "contract_id": "LF-012" } }
```

```json
{
  "contract_id": "LF-012",
  "start_date": "2026-04-16",
  "end_date": "2027-04-15",
  "total_cost": 65610,
  "fiscal_year_start_month": 7,
  "total_days": 365,
  "cost_per_day": 179.75342465753425,
  "portions": [
    {
      "fiscal_year": 2026,
      "label": "FY26",
      "fiscal_year_start": "2025-07-01",
      "fiscal_year_end": "2026-06-30",
      "period_start": "2026-04-16",
      "period_end": "2026-06-30",
      "days": 76,
      "share_percent": 20.82,
      "amount": 13661.26
    },
    {
      "fiscal_year": 2027,
      "label": "FY27",
      "fiscal_year_start": "2026-07-01",
      "fiscal_year_end": "2027-06-30",
      "period_start": "2026-07-01",
      "period_end": "2027-04-15",
      "days": 289,
      "share_percent": 79.18,
      "amount": 51948.74
    }
  ],
  "summary": "65610.00 over 365 days splits as FY26 13661.26 (76 days), FY27 51948.74 (289 days)."
}```

### 6. A price change that is really a scope change

An invoice from three years ago says 18,000 a year. Today's quote says 91,800. That is not a 410% price increase. It is almost certainly more seats, more modules or a different term, and it would wreck any total it was added to.

```json
{ "name": "price_change", "arguments": { "previous_annual": 18000, "current_annual": 91800, "years_apart": 3, "previous_source_kind": "invoice", "current_source_kind": "quote" } }
```

```json
{
  "previous_annual": 18000,
  "current_annual": 91800,
  "years_apart": 3,
  "previous_source_kind": "invoice",
  "current_source_kind": "quote",
  "sources_differ": true,
  "change_amount": 73800,
  "change_percent": 410,
  "annualized_percent": 72.13,
  "direction": "increase",
  "flag": "check scope",
  "include_in_totals": false,
  "summary": "Check scope. The price moves 410% between a figure from \"invoice\" and a figure from \"quote\". A swing that large across different kinds of source is usually a change in seats, modules or term, not in price. Leave it out of totals until the scope is confirmed."
}```

### 7. A deadline that no longer needs chasing

A term end date of 2026-12-31 is still on the list, but the current term already runs to 2027-12-31. The renewal that date guarded has happened.

```json
{ "name": "deadline_state", "arguments": { "deadline_date": "2026-12-31", "today": "2027-01-15", "deadline_type": "term_end", "source_kind": "signed_contract", "current_term_end": "2027-12-31" } }
```

```json
{
  "deadline_date": "2026-12-31",
  "today": "2027-01-15",
  "deadline_type": "term_end",
  "source_kind": "signed_contract",
  "days_from_today": -15,
  "is_past": true,
  "state": "done",
  "reason": "term_runs_past_deadline",
  "caution": null,
  "summary": "Done. The current term runs to 2027-12-31, past this deadline, so the renewal it guarded has already happened."
}```

### 8. Three quotes, and the ask hiding in the longest one

Larkfield pays 84,000 a year for 400 seats. The vendor quotes 88,200 for one year, 86,520 a year for three (printed total 259,560) and 85,680 a year for five.

```json
{ "name": "compare_options", "arguments": { "as_of": "2027-01-15",
  "baseline": { "label": "FY27 paid", "annual": 84000, "quantity": 400, "source": "[Order Form 2026 p.1]" },
  "options": [
    { "label": "1-year", "annual": 88200, "term_years": 1, "quantity": 400, "source": "[Quote LQ-1101 p.1]" },
    { "label": "3-year", "annual": 86520, "term_years": 3, "quantity": 400, "printed_total": 259560, "source": "[Quote LQ-1102 p.1]" },
    { "label": "5-year", "annual": 85680, "term_years": 5, "quantity": 400, "source": "[Quote LQ-1103 p.1]" } ] } }
```

The 3-year option, from the reply:

```json
{
  "label": "3-year",
  "term_total": 259560,
  "delta_vs_baseline": 2520,
  "delta_vs_baseline_percent": 3,
  "unit_price": 216.3,
  "printed_total_recomputes": true,
  "versus_serial": [
    { "escalation_percent": 2, "serial_total": 262215.07, "lock_saves": 2655.07 },
    { "escalation_percent": 3, "serial_total": 267424.67, "lock_saves": 7864.67 },
    { "escalation_percent": 5, "serial_total": 278050.5, "lock_saves": 18490.5 }
  ],
  "break_even_escalation_percent": 1.49
}
```

Locking three years beats renewing year by year at any escalation above 1.49% a year. But the vendor has already shown it will sell the same seats for 85,680 a year over five years, and that rate is the ask for the shorter terms:

```json
{
  "option": "3-year",
  "anchor_option": "5-year",
  "anchor_avg_per_year": 85680,
  "ask_total": 257040,
  "saving": 2520,
  "option_source": "[Quote LQ-1102 p.1]",
  "anchor_source": "[Quote LQ-1103 p.1]"
}
```

### 9. A cut that costs more per seat

Larkfield wants to go from 240 seats to 180. It pays 52,800 now, so 220 a seat. The reduced quote is 48,600.

```json
{ "name": "stay_test", "arguments": { "full_price": 52800, "reduced_price": 48600, "cut_quantity": 60, "full_quantity": 240 } }
```

```json
{
  "unit_price": 220,
  "max_reduced_price": 39600,
  "pass": false,
  "overcharge": 9000,
  "implied_unit_after_cut": 270,
  "implied_unit_change_percent": 22.73,
  "summary": "Fail by $9,000. Cutting 60 units at $220 each should bring the price to $39,600 or less; the reduced quote is $48,600, which is $270 per remaining unit (+22.73%)."
}
```

The total went down, so the quote looks like a saving. Per seat it is 22.73% more. `compare_options` raises the same thing as `reduction_penalty: true`. The full output of every deal tool, including the proration back-solve and both savings cases, is in [examples/exercise-output.txt](examples/exercise-output.txt).

## Cross-app examples

These three questions need more than one source. The output is real: it was captured by `npm run integration`, which starts SAM Ask with the app tools on and calls it over stdio while the demo copies of SAM Runway and SAM Daybook are running. The full run, with every reply in full, is in [examples/integration-output.txt](examples/integration-output.txt). Folder paths on the recording computer are masked.

The two demos tell one story. SAM Runway's demo generator writes the portfolio (`portfolio.json`), and SAM Daybook builds its tracker, notes and vendor folders from a byte-identical copy, so a title has the same term end, notice date, amount and status in both. Both place their dates relative to the day they are built. This run was captured when "today" in the demos was 2026-12-07.

### A. What is due in the next 30 days, and what am I waiting on for those vendors?

Two calls to SAM Daybook: `daybook_coming_up` with `{ "days": 30, "past": 14 }` for the dates, and `daybook_radar` for open tasks that are waiting on someone. The script joins the two on the vendor's category id. This excerpt shows the first 8 of the 20 dates, one per line, and every waiting task for those vendors:

```json
{
  "due_in_next_30_days": [
    { "date": "2026-12-12", "what": "Term ends", "title": "Wrenfield Asset Discovery", "category_ids": [44] },
    { "date": "2026-12-15", "what": "Non-renewal notice by", "title": "Ironbark Endpoint", "category_ids": [19] },
    { "date": "2026-12-15", "what": "Term ends", "title": "Northgate Procure", "category_ids": [26] },
    { "date": "2026-12-16", "what": "Quote expiry", "title": "Halcyon Grid", "category_ids": [16] },
    { "date": "2026-12-18", "what": "Quote expiry", "title": "Tamarind Cloud", "category_ids": [38] },
    { "date": "2026-12-19", "what": "Quote expiry", "title": "Brightwater Software", "category_ids": [4] },
    { "date": "2026-12-19", "what": "Term ends", "title": "Copperleaf CAD", "category_ids": [8] },
    { "date": "2026-12-21", "what": "Non-renewal notice by", "title": "Sablepoint HRIS", "category_ids": [34] }
  ],
  "waiting_on_for_those_vendors": [
    { "task": "Ask Bram for the sizing review before agreeing a tier", "waiting_on": "Bram de Vries", "waiting_since": "2026-12-03", "due": "2026-12-09", "category_ids": [16] },
    { "task": "Ask Tomas whether a three year term fits the finance roadmap", "waiting_on": "Tomas Reyes", "waiting_since": "2026-12-04", "due": "2026-12-09", "category_ids": [4] },
    { "task": "Get Marcus's go-ahead on the new commitment", "waiting_on": "Marcus Oyelaran", "waiting_since": "2026-12-04", "due": "2026-12-10", "category_ids": [38] },
    { "task": "Get the signed security addendum back from Elena", "waiting_on": "Elena Brandt", "waiting_since": "2026-12-02", "due": "2026-12-11", "category_ids": [44] },
    { "task": "Send Priya the Endpoint renewal decision", "waiting_on": "Priya Raman", "waiting_since": "2026-12-03", "due": "2026-12-14", "category_ids": [19] },
    { "task": "Ask Sofia whether the 6 percent cap carries past a three year term", "waiting_on": "Sofia Marchetti", "waiting_since": "2026-11-17", "due": null, "category_ids": [4] }
  ]
}
```

The category ids are SAM Daybook's: 44 is Wrenfield Systems, 19 Ironbark Security, 26 Northgate Ledger, 16 Halcyon Grid, 38 Tamarind Cloud, 4 Brightwater Software, 8 Copperleaf Works and 34 Sablepoint. So the Ironbark Endpoint notice date on 2026-12-15 has a decision waiting on Priya Raman, due the day before it.

### B. What are we paying for Tessaly CRM, and is the change from last year a price change?

`runway_title` with `{ "q": "Tessaly CRM" }` returns the title's position in SAM Runway. The script printed the figures it took from that reply:

```
From runway_title: annual_current 228000 (Contract matrix (executed contract)), annual_previous 223088.22 (ServiceNow), term 2026-03-28 to 2027-03-27.
```

The two prices come from different kinds of source, which is exactly when a scope change can hide as a price change. `price_change` checks:

```json
{
  "previous_annual": 223088.22,
  "current_annual": 228000,
  "years_apart": 1,
  "previous_source_kind": "ServiceNow",
  "current_source_kind": "Contract matrix (executed contract)",
  "sources_differ": true,
  "change_amount": 4911.78,
  "change_percent": 2.2,
  "annualized_percent": 2.2,
  "direction": "increase",
  "flag": "ok",
  "include_in_totals": true,
  "summary": "Annual price increase of 4911.78 (2.2%) over 1 year(s)."
}```

A 2.2% rise is well inside the limits, so it counts as a price change and stays in totals. Then `fiscal_year_split` spreads the current price over the term:

```json
{
  "contract_id": null,
  "start_date": "2026-03-28",
  "end_date": "2027-03-27",
  "total_cost": 228000,
  "fiscal_year_start_month": 7,
  "total_days": 365,
  "cost_per_day": 624.6575342465753,
  "portions": [
    {
      "fiscal_year": 2026,
      "label": "FY26",
      "fiscal_year_start": "2025-07-01",
      "fiscal_year_end": "2026-06-30",
      "period_start": "2026-03-28",
      "period_end": "2026-06-30",
      "days": 95,
      "share_percent": 26.03,
      "amount": 59342.47
    },
    {
      "fiscal_year": 2027,
      "label": "FY27",
      "fiscal_year_start": "2026-07-01",
      "fiscal_year_end": "2027-06-30",
      "period_start": "2026-07-01",
      "period_end": "2027-03-27",
      "days": 270,
      "share_percent": 73.97,
      "amount": 168657.53
    }
  ],
  "summary": "228000.00 over 365 days splits as FY26 59342.47 (95 days), FY27 168657.53 (270 days)."
}```

The FY27 share, 168,657.53, is the same figure SAM Runway shows as this title's current fiscal year spend (`sn_spend_cur_fy` in its reply). Two programs written separately, applying the same by-days rule, agree to the cent.

### C. What is the nearest notice date, is it still open, and do the two apps agree on it?

The script takes the nearest notice date from `daybook_coming_up`. It prefers one that has already passed; on this build day none had, so it took the next one:

```
From daybook_coming_up: "Non-renewal notice by" for Ironbark Endpoint is 2026-12-15. The feed is as of 2026-12-07.
```

`date_status` judges it against today and the feed's as-of date:

```json
{
  "date": "2026-12-15",
  "today": "2026-12-07",
  "as_of": "2026-12-07",
  "record_open": true,
  "days_from_today": 8,
  "days_from_as_of": 8,
  "is_past": false,
  "status": "soon",
  "label": "soon",
  "overdue_signal": false,
  "summary": "The date is 8 day(s) away, which counts as soon."
}```

`runway_title` asks SAM Runway about the same title, and the script compares the two notice dates:

```
SAM Runway's view of the same title: notice by 2026-12-15, term end 2027-02-13, status "Within 90 days", PO issued "no". The two apps agree on the notice date.
```

Then `deadline_state` applies the Done rules with SAM Runway's facts: no PO, not marked as not renewing, and the term in force is the one this notice belongs to.

```json
{
  "deadline_date": "2026-12-15",
  "today": "2026-12-07",
  "deadline_type": "notice",
  "source_kind": "tracker",
  "days_from_today": 8,
  "is_past": false,
  "state": "open",
  "reason": "still_open",
  "caution": null,
  "summary": "Open. 8 day(s) to go."
}```

Read together with example A: the notice is 8 days out, both apps agree on the date, nothing has settled it, and the decision it needs is the task waiting on Priya Raman. Had the date already passed, `date_status` would have said "past at last update" (the source was refreshed today and still shows it open), which is the real overdue signal; see worked example 4 for that rule on its own.

### Running the integration yourself

The integration run is opt-in and is not part of `npm test`. Build and start both demo servers as each app's README describes (SAM Runway: `tools\demo\make_demo.py`, then `server\app.py serve` on port 8765; SAM Daybook: `scripts\seed_demo.py --reset`, then `-m daybook --profile demo` on port 8791), then:

```powershell
npm run build
```

```powershell
npm run integration
```

The script refuses to run unless both apps' `/api/ping` say `"profile": "demo"`, and also checks that every source SAM Runway has loaded sits in a folder named `demo`. It starts SAM Ask with `SAM_RUNWAY_REQUIRE_PROFILE=demo` and `SAM_DAYBOOK_REQUIRE_PROFILE=demo`, so every single call checks the profile again. It never reads a real profile. The addresses can be changed with `SAM_RUNWAY_DEMO_URL` and `SAM_DAYBOOK_DEMO_URL`.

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
- Date status: the 30 and 90 day boundaries, today, a date that passed on the as-of date itself, one day before it, a closed record, and no as-of date.
- Fiscal year split: a term that fits one fiscal year, a leap year, a three-year term over four fiscal years, a single day, cents that do not divide evenly (the portions still add up exactly), and other fiscal year start months.
- Price change: exactly +200% and one cent over, exactly minus two thirds and one cent under, same and different source kinds, unknown source kinds, and a zero starting price.
- Deadline state: each of the Done reasons, a live notice deadline that must not be closed by mistake, and each rule switched off.
- Compare options: a printed total 50 cents off (recomputes) and 51 cents off (does not), a quote valid through the as-of date itself, anchors that must skip stale options, other quantities and equal rates, a ramp of different yearly prices, a printed unit price, no quantities at all, a zero baseline, a break-even outside the search band, and a lock cheaper than flat (negative break-even).
- Stay test: exactly at the ceiling, one cent over, a given unit rate with no full quantity, and a cut as large as the whole quantity.
- Proration: twelve months that hold 29 February (366 days), a start on the 31st, whole months with no remainder, a single day, and a five-cent match.
- Savings: each fiscal quarter, odd cents that must still add up, a calendar fiscal year, no ask, a flat price, and an ask below the final price.
- App client: every call against a mock server, an app that is not running, a ping that fails, addresses that are not 127.0.0.1, unsafe paths, a redirect, an oversized reply, text that tries to give instructions, a profile that is not the required one, and a vendor name that matches none or several.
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

Date status

- "Soon" is today up to 30 days ahead. "Upcoming" is 31 to 90 days ahead. Anything further is "later". Today counts as soon, not as passed.
- A past date is "passed, confirm" if it passed on or after the as-of date (the day the source was last updated), because nobody has recorded the outcome yet.
- A past date is "past at last update" if it was already past at the as-of date and the record is still open. This is the only status treated as a real overdue signal.
- With no as-of date, every past date is "passed, confirm".
- A record is taken to be open unless told otherwise. A past date on a closed record is "past, record closed".

Fiscal year split

- Cost is spread evenly by day, and both the start date and the end date count.
- The fiscal year starts in July (rule `fiscalYearStartMonth`) and is named for the calendar year it ends in: July 2026 to June 2027 is FY27 (rule `fiscalYearNamedFor`).
- The running total is rounded to cents, not each piece, so the portions always add up to the total exactly.
- With a contract id and no total cost, the total is the annual price times the number of years in the term.

Price change

- "Over 1, 3 or 5 years" is read as: the two annual prices are 1, 3 or 5 years apart (rule `priceChangeYears`). The tool reports the total change and the same change as a steady yearly rate.
- "Check scope" needs both things: the two figures come from different kinds of source, and the change is more than +200% or a drop of more than two thirds. Exactly +200% or exactly minus two thirds is not flagged.
- Source kinds are free text and compared without regard to capitals. If either is missing, nothing is flagged, but the summary says a large change is worth a look.
- A flagged pair is marked `include_in_totals: false`.

Deadline state

- The reasons are checked in this order: PO issued, not renewing, unsigned quote whose date has passed, lapsed quote expiry, current term runs past the deadline. The first that applies is reported.
- "Passed" and "lapsed" mean strictly before today. A date that is today is still open.
- "The current term already runs past it" compares the current term end with the deadline date. A notice date always falls inside its own term, so for a notice deadline the comparison uses the end of the term the notice belongs to (`deadline_term_end`). If that is not given, the rule is skipped and the result carries a caution, so a live notice deadline is never closed by mistake.

Deal math

- The baseline is what you pay now for the same scope, never the vendor's list price.
- Year-one change is the option's first year minus the baseline annual. An option's average is its term total divided by its years.
- The unit price is the printed one when given, otherwise year one divided by quantity. A reduction penalty needs both quantities: fewer units and a higher unit price.
- Year-by-year renewal ("serial") prices each year as baseline times (1 + rate) to the power of the year, rounded to cents each year, then summed. Lock saves = serial total minus the option's term total.
- Break-even is found by halving the band from -50% to +100% eighty times, on unrounded serial costs. There is none for one-year options or outside the band.
- A quote is stale when its last valid day is before the as-of date. Stale options neither get nor give anchors. An anchor needs a longer term, the same quantity and a strictly lower yearly rate; the lowest wins.
- Stay test: the reduced price may be at most the full price minus the cut units times the current unit rate (given, or full price divided by full quantity).
- Proration: "actual year length" is the number of days in the twelve months that start on the start date. Months are counted from the start date, held to the last day of a shorter month. The remainder days are divided by the length of the month they fall in. A back-solve is offered only when nothing matches.
- Escalation: each year is the prior year's rounded price times (1 + rate), as a vendor would invoice it.
- Savings: hard = max(0, baseline minus final); avoidance = max(0, ask minus the larger of final and baseline); lifetime = annual times term years. The share in the fiscal year the deal takes effect is 1.00, 0.75, 0.50 or 0.25 by quarter, and the rest goes to the next fiscal year, so the two parts always add up.

Reading from the apps

- The colleague-names option of SAM Runway (`owners`) is not exposed.
- A reply over 1 MB is refused with a request to narrow the question.

Money and rounding

- All amounts are in one currency, called dollars. No tax, no currency conversion.
- Money is rounded to cents and percentages to two decimal places, with halves rounded away from zero.

Data

- In every record, the unit price is the list price less the contracted discount, the annual price is the unit price times the entitled quantity, and the proposed renewal price is the quoted unit price times the entitled quantity. A test checks this.
- Because the list price is held flat in the sample data, any quote with a price increase also falls short of the contracted discount. In real life the list price often rises too, which is one of the ways a discount quietly erodes.
- SAM Ask's 15 contracts are edge cases built for the math, not titles from the shared demo portfolio. So that SAM Ask never gives a second set of facts for a title SAM Runway and SAM Daybook already describe, each one is a department's own contract, named the way the tracker names those: "Product (Department)", for example `Kestrel Archive (Legal)`. A test checks that no contract title is on the portfolio in `data/portfolio.json`. When this was written, none was a title SAM Runway knew from any other source either (ServiceNow or untracked spend). For a tracker title, ask SAM Runway.

This is a calculator, not legal advice. Real notice clauses vary (written form, delivery method, business days versus calendar days, who must receive it). Read the contract.

## Changing the rules

Open `src/rules.ts`. Each rule is one named value with a comment that says what it does: weekend days, holidays, the soon and upcoming windows, the fiscal year start month, the check scope thresholds, which situations mark a deadline as Done, the escalation rates a lock is compared against, the printed-total and proration tolerances, the break-even search band and the fiscal-quarter savings shares. Change the value in `DEFAULT_RULES`, run `npm test` to see which expectations move, then `npm run build`. The tests include examples of each rule being changed.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm test` | Run all tests with the Node test runner |
| `npm run typecheck` | Type-check source and tests without building |
| `npm run exercise` | Call every tool on the built server over stdio and save the output. The app tools are run against an unused port, so no real app is contacted |
| `npm run integration` | Opt-in. Call the live tools against the two demo apps and save the output. Refuses anything but demo data |
| `npm start` | Start the server on stdio (it waits for an MCP client) |

Built with the official MCP TypeScript SDK (`@modelcontextprotocol/server` version 2) and zod.

## License

MIT, copyright Connor Fray. See [LICENSE](LICENSE).
