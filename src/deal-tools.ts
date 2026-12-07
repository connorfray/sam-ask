/**
 * MCP wiring for the six deal tools. The math is in deals.ts and its tolerances in rules.ts.
 * These tools take raw values (figures read from quotes and contracts), not contract ids.
 */
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import {
  PRORATION_CONVENTIONS,
  compareOptions,
  escalationSchedule,
  nteSizing,
  prorationCheck,
  savingsSummary,
  stayTest,
} from "./deals.ts";
import { READ_ONLY, date, fail, ok } from "./mcp-helpers.ts";
import type { ToolContext } from "./tools.ts";

const money = z.number().min(0);
const source = z.string().nullable().optional().describe('Where the figure comes from, for example "[Quote Q-1102 p.1]"');

export function registerDealTools(server: McpServer, ctx: ToolContext): void {
  const r = ctx.rules;

  server.registerTool(
    "compare_options",
    {
      title: "Compare quote options",
      description:
        "Compare renewal quote options against what you pay now (the baseline, never list price). For each option: " +
        "year-one change in dollars and percent, term total, unit price and its change, a reduction penalty flag " +
        "(quantity falls while the unit price rises), whether a printed total recomputes " +
        `(within $${r.printedTotalToleranceDollars.toFixed(2)}), whether the quote is stale, what renewing year by year ` +
        `would cost at ${r.escalationRates.join(", ")} percent escalation, and the break-even escalation above which ` +
        "the lock wins. Also returns anchors: a live longer-term option with the same quantity and a lower yearly rate " +
        "sets the ask for a shorter one.",
      inputSchema: z.object({
        as_of: date.optional().describe("Date to judge stale quotes from, YYYY-MM-DD. Defaults to today"),
        baseline: z.object({
          label: z.string().nullable().optional().describe('What the baseline is, for example "FY27 paid"'),
          annual: money.describe("What you pay now for a year, in dollars"),
          quantity: z.number().positive().nullable().optional().describe("Units the baseline buys"),
          source,
        }),
        options: z
          .array(
            z.object({
              label: z.string().min(1).describe("Unique name for the option"),
              years: z.array(money).nullable().optional().describe("Price for each year, in order"),
              annual: money.nullable().optional().describe("Price per year when every year is the same"),
              term_years: z.number().int().min(1).nullable().optional().describe("Years, used with annual"),
              quantity: z.number().positive().nullable().optional().describe("Units the option buys"),
              unit_price: money.nullable().optional().describe("Unit price, when the quote prints one"),
              expires: date.nullable().optional().describe("Last day the quote is valid, YYYY-MM-DD"),
              printed_total: money.nullable().optional().describe("The term total printed on the quote"),
              source,
            }),
          )
          .min(1),
        escalations: z
          .array(z.number().gt(-100))
          .nullable()
          .optional()
          .describe(`Yearly escalation rates in percent to compare against. Defaults to ${r.escalationRates.join(", ")}`),
      }),
      outputSchema: z.object({
        as_of: z.string(),
        baseline: z.object({
          label: z.string().nullable(),
          annual: z.number(),
          quantity: z.number().nullable(),
          unit_price: z.number().nullable(),
          source: z.string().nullable(),
        }),
        escalations: z.array(z.number()),
        options: z.array(
          z.object({
            label: z.string(),
            source: z.string().nullable(),
            years: z.array(z.number()),
            term_years: z.number(),
            term_total: z.number(),
            avg_per_year: z.number(),
            delta_vs_baseline: z.number().describe("Year one minus the baseline annual"),
            delta_vs_baseline_percent: z.number().nullable(),
            quantity: z.number().nullable(),
            quantity_change: z.number().nullable(),
            unit_price: z.number().nullable(),
            unit_change_percent: z.number().nullable(),
            reduction_penalty: z.boolean(),
            printed_total: z.number().nullable(),
            printed_total_recomputes: z.boolean().nullable(),
            printed_total_difference: z.number().nullable(),
            expires: z.string().nullable(),
            stale: z.boolean(),
            versus_serial: z.array(
              z.object({ escalation_percent: z.number(), serial_total: z.number(), lock_saves: z.number() }),
            ),
            break_even_escalation_percent: z.number().nullable(),
            notes: z.array(z.string()),
          }),
        ),
        anchors: z.array(
          z.object({
            option: z.string(),
            anchor_option: z.string(),
            anchor_avg_per_year: z.number(),
            ask_total: z.number(),
            saving: z.number(),
            option_source: z.string().nullable(),
            anchor_source: z.string().nullable(),
          }),
        ),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(
          compareOptions(
            {
              asOf: args.as_of ?? ctx.today(),
              baseline: args.baseline,
              options: args.options.map((o) => ({
                label: o.label,
                years: o.years,
                annual: o.annual,
                termYears: o.term_years,
                quantity: o.quantity,
                unitPrice: o.unit_price,
                expires: o.expires,
                printedTotal: o.printed_total,
                source: o.source,
              })),
              escalations: args.escalations,
            },
            r,
          ),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "stay_test",
    {
      title: "Stay where we are test",
      description:
        "Check a reduced quote. Cutting units should take their cost off the price at the current unit rate, so the " +
        "reduced configuration should cost at most the full price minus the cut units times the unit rate. Returns " +
        "pass or fail, the overcharge, and the price per remaining unit. Run it before revealing a cut to the vendor.",
      inputSchema: z.object({
        full_price: money.describe("What the full configuration costs now, in dollars"),
        reduced_price: money.describe("What the vendor quotes for the reduced configuration"),
        cut_quantity: z.number().positive().describe("Units being cut"),
        unit_price: money.nullable().optional().describe("Current unit rate. Give this or full_quantity"),
        full_quantity: z.number().positive().nullable().optional().describe("Units in the full configuration"),
      }),
      outputSchema: z.object({
        full_price: z.number(),
        reduced_price: z.number(),
        cut_quantity: z.number(),
        full_quantity: z.number().nullable(),
        unit_price: z.number(),
        unit_price_basis: z.enum(["given", "full price / full quantity"]),
        max_reduced_price: z.number(),
        pass: z.boolean(),
        overcharge: z.number(),
        remaining_quantity: z.number().nullable(),
        implied_unit_after_cut: z.number().nullable(),
        implied_unit_change_percent: z.number().nullable(),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(
          stayTest(
            {
              fullPrice: args.full_price,
              reducedPrice: args.reduced_price,
              cutQuantity: args.cut_quantity,
              unitPrice: args.unit_price,
              fullQuantity: args.full_quantity,
            },
            r,
          ),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "nte_sizing",
    {
      title: "Not-to-exceed sizing",
      description:
        "Size a not-to-exceed ceiling for a purchase order. Fixed spend is the baseline plus an allowance. Each named " +
        "scenario adds blocks of quantity times unit price times periods. Returns each scenario's total and headroom " +
        "under the ceiling, and lists the scenarios that would break it (change-order triggers).",
      inputSchema: z.object({
        nte: money.describe("The proposed ceiling, in dollars"),
        baseline: money.describe("Spend already committed for the period"),
        allowance: money.nullable().optional().describe("A fixed allowance on top of the baseline. Defaults to 0"),
        scenarios: z.array(
          z.object({
            name: z.string().min(1),
            blocks: z.array(
              z.object({
                label: z.string(),
                quantity: z.number().min(0),
                unit_price: money,
                periods: z.number().min(0).nullable().optional().describe("Months, quarters or years. Defaults to 1"),
              }),
            ),
          }),
        ),
      }),
      outputSchema: z.object({
        nte: z.number(),
        baseline: z.number(),
        allowance: z.number(),
        fixed: z.number(),
        fixed_headroom: z.number(),
        scenarios: z.array(
          z.object({
            name: z.string(),
            blocks: z.array(
              z.object({
                label: z.string(),
                quantity: z.number(),
                unit_price: z.number(),
                periods: z.number(),
                amount: z.number(),
              }),
            ),
            blocks_total: z.number(),
            total: z.number(),
            headroom: z.number(),
            over_ceiling: z.boolean(),
          }),
        ),
        largest_scenario: z.string().nullable(),
        largest_total: z.number(),
        over_ceiling: z.array(z.string()),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(
          nteSizing({
            nte: args.nte,
            baseline: args.baseline,
            allowance: args.allowance,
            scenarios: args.scenarios.map((s) => ({
              name: s.name,
              blocks: s.blocks.map((b) => ({
                label: b.label,
                quantity: b.quantity,
                unitPrice: b.unit_price,
                periods: b.periods,
              })),
            })),
          }),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "proration_check",
    {
      title: "Proration check",
      description:
        "Work out a partial-period charge for an annual fee under every convention vendors use: daily over 365, daily " +
        "over the actual year length, whole months plus remaining days, and whole months rounded up or down. With " +
        `check_amount, lists the conventions the invoice matches (within $${r.prorationMatchToleranceDollars.toFixed(2)}). ` +
        "When none match, back-solves the days, start date and months the invoice implies.",
      inputSchema: z.object({
        annual: z.number().positive().describe("The annual fee, in dollars"),
        start_date: date.describe("First day billed, YYYY-MM-DD"),
        end_date: date.describe("Last day billed, YYYY-MM-DD. This day counts"),
        check_amount: money.nullable().optional().describe("The amount on the invoice"),
      }),
      outputSchema: z.object({
        annual: z.number(),
        monthly: z.number(),
        start_date: z.string(),
        end_date: z.string(),
        days: z.number(),
        year_length_days: z.number(),
        whole_months: z.number(),
        remainder_days: z.number(),
        remainder_month_length: z.number(),
        conventions: z.array(
          z.object({ convention: z.enum(PRORATION_CONVENTIONS), label: z.string(), amount: z.number() }),
        ),
        check_amount: z.number().nullable(),
        matches: z.array(z.enum(PRORATION_CONVENTIONS)),
        back_solve: z
          .object({ implied_days: z.number(), implied_start_date: z.string(), implied_months: z.number() })
          .nullable(),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(
          prorationCheck(
            { annual: args.annual, startDate: args.start_date, endDate: args.end_date, checkAmount: args.check_amount },
            r,
          ),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "escalation_schedule",
    {
      title: "Escalation schedule",
      description:
        "Build a multi-year price schedule. Year one is the base; each later year is the prior year's price times " +
        "(1 + rate). Give one rate with a number of years, or a list of rates, one for each year after the first.",
      inputSchema: z.object({
        base: money.describe("Year one price, in dollars"),
        rate: z.number().gt(-100).nullable().optional().describe("One yearly rate in percent, used with years"),
        years: z.number().int().min(1).nullable().optional().describe("Number of years, used with rate"),
        rates: z.array(z.number().gt(-100)).nullable().optional().describe("A rate for each year after the first"),
      }),
      outputSchema: z.object({
        base: z.number(),
        years: z.array(
          z.object({ year: z.number(), step_percent: z.number().nullable(), amount: z.number(), change: z.number() }),
        ),
        term_total: z.number(),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(escalationSchedule(args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "savings_summary",
    {
      title: "Savings summary",
      description:
        "Summarize what a negotiation saved. Hard savings = max(0, baseline minus final). Cost avoidance = max(0, " +
        "quoted minus the larger of final and baseline), so the two never double count. Lifetime = annual times term " +
        "years. With an effective date, one year's savings is split between the fiscal year it takes effect and the " +
        `next by the fiscal quarter of that date (shares ${r.savingsQuarterShares.join(", ")}). A price increase is ` +
        "reported as an increase, never as negative savings.",
      inputSchema: z.object({
        baseline: money.describe("What was paid for the prior comparable year"),
        final: money.describe("The agreed annual price"),
        quoted: money.nullable().optional().describe("The vendor's opening ask, if there was one"),
        term_years: z.number().int().min(1).nullable().optional().describe("Years in the agreed term. Defaults to 1"),
        effective_date: date.nullable().optional().describe("Day the new price takes effect, YYYY-MM-DD"),
        fiscal_year_start_month: z
          .number()
          .int()
          .min(1)
          .max(12)
          .nullable()
          .optional()
          .describe(`Month the fiscal year starts in. Defaults to ${r.fiscalYearStartMonth}`),
      }),
      outputSchema: z.object({
        baseline: z.number(),
        final: z.number(),
        quoted: z.number().nullable(),
        term_years: z.number(),
        hard_savings_annual: z.number(),
        cost_avoidance_annual: z.number(),
        total_annual: z.number(),
        hard_savings_lifetime: z.number(),
        cost_avoidance_lifetime: z.number(),
        total_lifetime: z.number(),
        change_vs_baseline: z.number(),
        change_vs_baseline_percent: z.number().nullable(),
        direction: z.enum(["increase", "decrease", "flat"]),
        effective_date: z.string().nullable(),
        fiscal_year_start_month: z.number(),
        fiscal_quarter: z.number().nullable(),
        share_in_effective_year: z.number().nullable(),
        fiscal_year_split: z
          .array(z.object({ fiscal_year: z.number(), label: z.string(), amount: z.number() }))
          .nullable(),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(
          savingsSummary(
            {
              baseline: args.baseline,
              final: args.final,
              quoted: args.quoted,
              termYears: args.term_years,
              effectiveDate: args.effective_date,
              fiscalYearStartMonth: args.fiscal_year_start_month,
            },
            r,
          ),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );
}
