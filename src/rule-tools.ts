/**
 * MCP wiring for the four judgement tools. The rules themselves are in
 * judgement.ts and their thresholds in rules.ts.
 */
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { DEADLINE_SOURCES, DEADLINE_TYPES } from "./judgement.ts";
import { READ_ONLY, date, fail, ok } from "./mcp-helpers.ts";
import {
  type ToolContext,
  runDateStatus,
  runDeadlineState,
  runFiscalYearSplit,
  runPriceChange,
} from "./tools.ts";

export function registerRuleTools(server: McpServer, ctx: ToolContext): void {
  const r = ctx.rules;

  server.registerTool(
    "date_status",
    {
      title: "Date status",
      description:
        "Judge a date against today and against the date its source was last updated (the as-of date). " +
        `A future date is "soon" within ${r.soonWithinDays} days, "upcoming" within ${r.upcomingWithinDays} days, ` +
        'otherwise "later". A past date is "passed, confirm" when it passed on or after the as-of date ' +
        '(the outcome is unknown), and "past at last update" when it was already past at the as-of date and ' +
        "the record is still open (the real overdue signal). With no as-of date, every past date is " +
        '"passed, confirm".',
      inputSchema: z.object({
        date: date.describe("The date to judge, YYYY-MM-DD"),
        today: date.optional().describe("Date to judge from, YYYY-MM-DD. Defaults to the server's current date"),
        as_of: date
          .nullable()
          .optional()
          .describe("When the source holding this date was last updated, YYYY-MM-DD. Leave out or null if unknown"),
        record_open: z.boolean().optional().describe("True if the record is still open. Defaults to true"),
      }),
      outputSchema: z.object({
        date: z.string(),
        today: z.string(),
        as_of: z.string().nullable(),
        record_open: z.boolean(),
        days_from_today: z.number().describe("Calendar days from today to the date. Negative if passed"),
        days_from_as_of: z.number().nullable().describe("Calendar days from the as-of date to the date"),
        is_past: z.boolean(),
        status: z.enum(["passed_confirm", "past_at_last_update", "past_record_closed", "soon", "upcoming", "later"]),
        label: z.string().describe("The status in plain words"),
        overdue_signal: z.boolean().describe("True only for past at last update"),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(runDateStatus(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "fiscal_year_split",
    {
      title: "Fiscal year split",
      description:
        "Split a cost over fiscal years by days. Both the start date and the end date count. " +
        `The fiscal year starts in month ${r.fiscalYearStartMonth} unless another month is given. ` +
        "The portions always add up to the total cost. With a contract_id and no other inputs, the split " +
        "covers the contract's current term at its annual price.",
      inputSchema: z.object({
        contract_id: z.string().optional().describe("Id of a contract record. Its term and annual price are used"),
        start_date: date.optional().describe("First day the cost covers, YYYY-MM-DD"),
        end_date: date.optional().describe("Last day the cost covers, YYYY-MM-DD. This day counts"),
        total_cost: z.number().min(0).optional().describe("Total cost for the whole period, in dollars"),
        fiscal_year_start_month: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .describe("Month the fiscal year starts in. 1 = January, 7 = July"),
      }),
      outputSchema: z.object({
        contract_id: z.string().nullable(),
        start_date: z.string(),
        end_date: z.string(),
        total_cost: z.number(),
        fiscal_year_start_month: z.number(),
        total_days: z.number().describe("Days in the period, counting both ends"),
        cost_per_day: z.number(),
        portions: z.array(
          z.object({
            fiscal_year: z.number(),
            label: z.string().describe("Short name, for example FY27"),
            fiscal_year_start: z.string(),
            fiscal_year_end: z.string(),
            period_start: z.string(),
            period_end: z.string(),
            days: z.number(),
            share_percent: z.number(),
            amount: z.number(),
          }),
        ),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(runFiscalYearSplit(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "price_change",
    {
      title: "Price change",
      description:
        `Compare two annual prices that are ${r.priceChangeYears.join(", ")} years apart. Returns the change in ` +
        "dollars and percent, and the same change as a yearly rate. When the two figures come from different " +
        `kinds of source and the change is over +${r.checkScopeIncreaseOverPercent} percent or a drop of more ` +
        'than two thirds, the result is flagged "check scope" and should be left out of totals, because a ' +
        "swing that size is usually a change in seats, modules or term, not in price.",
      inputSchema: z.object({
        previous_annual: z.number().min(0).describe("The earlier annual price, in dollars"),
        current_annual: z.number().min(0).describe("The later annual price, in dollars"),
        years_apart: z.number().int().optional().describe("How many years apart the two prices are. Defaults to 1"),
        previous_source_kind: z
          .string()
          .nullable()
          .optional()
          .describe('Kind of source for the earlier price, for example "invoice", "tracker" or "contract"'),
        current_source_kind: z
          .string()
          .nullable()
          .optional()
          .describe('Kind of source for the later price, for example "quote" or "contract"'),
      }),
      outputSchema: z.object({
        previous_annual: z.number(),
        current_annual: z.number(),
        years_apart: z.number(),
        previous_source_kind: z.string().nullable(),
        current_source_kind: z.string().nullable(),
        sources_differ: z.boolean().nullable().describe("null when either source kind is unknown"),
        change_amount: z.number().describe("Current minus previous. Negative means a decrease"),
        change_percent: z.number().nullable().describe("null when the previous price is zero"),
        annualized_percent: z.number().nullable().describe("The change as a steady yearly rate"),
        direction: z.enum(["increase", "decrease", "flat"]),
        flag: z.enum(["ok", "check scope"]),
        include_in_totals: z.boolean().describe("False when flagged check scope"),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(runPriceChange(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "deadline_state",
    {
      title: "Deadline state",
      description:
        "Decide whether a deadline is Done or still Open. A deadline is Done when the renewal is decided " +
        "(a PO is issued, or the decision is not to renew), when it came from an unsigned quote and its date " +
        "has passed, when it is a quote expiry that has lapsed, or when the current term already runs past it. " +
        "For a notice deadline, also give deadline_term_end (the end of the term the notice belongs to).",
      inputSchema: z.object({
        deadline_date: date.describe("The deadline, YYYY-MM-DD"),
        today: date.optional().describe("Date to judge from, YYYY-MM-DD. Defaults to the server's current date"),
        deadline_type: z.enum(DEADLINE_TYPES).optional().describe('What kind of deadline it is. Defaults to "other"'),
        source_kind: z.enum(DEADLINE_SOURCES).optional().describe('Where the deadline came from. Defaults to "other"'),
        po_issued: z.boolean().optional().describe("True once a purchase order is issued for the renewal"),
        not_renewing: z.boolean().optional().describe("True once the decision is not to renew"),
        current_term_end: date.nullable().optional().describe("Last day of the term in force now, YYYY-MM-DD"),
        deadline_term_end: date
          .nullable()
          .optional()
          .describe("Last day of the term this deadline belongs to, YYYY-MM-DD"),
      }),
      outputSchema: z.object({
        deadline_date: z.string(),
        today: z.string(),
        deadline_type: z.enum(DEADLINE_TYPES),
        source_kind: z.enum(DEADLINE_SOURCES),
        days_from_today: z.number().describe("Calendar days from today to the deadline. Negative if passed"),
        is_past: z.boolean(),
        state: z.enum(["done", "open"]),
        reason: z.enum([
          "po_issued",
          "not_renewing",
          "unsigned_quote_date_passed",
          "quote_expiry_lapsed",
          "term_runs_past_deadline",
          "still_open",
        ]),
        caution: z.string().nullable().describe("A warning when a rule could not be applied"),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(runDeadlineState(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );
}
