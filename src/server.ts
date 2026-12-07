/**
 * MCP wiring. This file only describes the tools (names, inputs, outputs) and
 * passes calls through to tools.ts. There is no renewal math in here.
 * The contract tools are registered below, the judgement tools in
 * rule-tools.ts and the optional app tools in app-tools.ts.
 */
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { registerAppTools } from "./app-tools.ts";
import type { AppsConfig } from "./apps.ts";
import { registerDealTools } from "./deal-tools.ts";
import { contractSchema } from "./contracts.ts";
import { READ_ONLY, date, fail, ok } from "./mcp-helpers.ts";
import { registerRuleTools } from "./rule-tools.ts";
import {
  type ToolContext,
  getContract,
  listContracts,
  runDiscountVsList,
  runNoticeDeadline,
  runTrueUpExposure,
  runUpliftCheck,
} from "./tools.ts";

export const SERVER_NAME = "sam-ask";
export const SERVER_VERSION = "0.2.0";

const contractId = z
  .string()
  .optional()
  .describe("Id of a contract record, for example LF-001. Its values are used for any input you leave out.");
const money = z.number().describe("Dollars");

export interface ServerOptions {
  /**
   * Settings for the SAM Runway and SAM Daybook tools. Leave this out and
   * those tools are not offered at all.
   */
  apps?: AppsConfig;
}

export function createServer(ctx: ToolContext, options: ServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "SAM Ask does software asset management math over the contracts of a fictional company, Larkfield Group. " +
        "Use list_contracts to find a contract id, then pass contract_id to the contract tools, or pass raw " +
        "numbers directly. A value passed directly overrides the value on the contract record. " +
        "date_status, fiscal_year_split, price_change and deadline_state take raw values. " +
        "The deal tools (compare_options, stay_test, nte_sizing, proration_check, escalation_schedule, " +
        "savings_summary) take figures read from quotes and contracts; quote every figure they return rather " +
        "than recomputing it. All data is invented.",
    },
  );

  server.registerTool(
    "list_contracts",
    {
      title: "List contracts",
      description:
        "List the synthetic contract records with id, title, vendor, product, term end date, auto-renew flag, " +
        "notice period and annual price. Optional filters.",
      inputSchema: z.object({
        search: z.string().optional().describe("Keep only contracts whose title, vendor or product contains this text"),
        auto_renew: z.boolean().optional().describe("Keep only contracts with this auto-renew setting"),
      }),
      outputSchema: z.object({
        count: z.number(),
        contracts: z.array(
          z.object({
            id: z.string(),
            title: z.string(),
            vendor: z.string(),
            product: z.string(),
            term_end_date: z.string(),
            auto_renew: z.boolean(),
            notice_period_days: z.number(),
            annual_price: z.number(),
          }),
        ),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(listContracts(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_contract",
    {
      title: "Get one contract",
      description: "Return every field of one synthetic contract record, looked up by id.",
      inputSchema: z.object({ contract_id: z.string().describe("Contract id, for example LF-001") }),
      outputSchema: contractSchema,
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(getContract(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "notice_deadline",
    {
      title: "Notice deadline",
      description:
        "Work out the last date notice can be given to stop a renewal. Returns the raw deadline " +
        "(term end date minus the notice period), the last safe notice date (the raw deadline, or the " +
        "business day before it if it falls on a weekend), and the days remaining from today.",
      inputSchema: z.object({
        contract_id: contractId,
        term_end_date: date.optional().describe("Last day of the current term, YYYY-MM-DD"),
        notice_period_days: z.number().int().min(0).optional().describe("Days of notice the contract requires"),
        auto_renew: z.boolean().optional().describe("True if the contract renews by itself unless notice is given"),
        today: date.optional().describe("Date to count from, YYYY-MM-DD. Defaults to the server's current date"),
      }),
      outputSchema: z.object({
        contract_id: z.string().nullable(),
        term_end_date: z.string(),
        notice_period_days: z.number(),
        auto_renew: z.boolean(),
        today: z.string(),
        raw_deadline: z.string().describe("Last calendar date for notice, before any weekend adjustment"),
        raw_deadline_weekday: z.string(),
        raw_deadline_is_business_day: z.boolean(),
        last_safe_notice_date: z.string().describe("The raw deadline, or the closest business day before it"),
        last_safe_notice_weekday: z.string(),
        days_remaining_raw: z.number().describe("Calendar days from today to raw_deadline. Negative if passed"),
        days_remaining_safe: z
          .number()
          .describe("Calendar days from today to last_safe_notice_date. Negative if passed"),
        status: z.enum(["open", "due_today", "missed"]),
        action_needed: z.boolean().describe("True when the contract auto-renews and the deadline has not passed"),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(runNoticeDeadline(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "uplift_check",
    {
      title: "Uplift cap check",
      description:
        "Compare a proposed renewal price with the contract's uplift cap. Returns the highest price the cap " +
        "allows, the overage in dollars and in percentage points, and a pass or fail flag. " +
        "A cap of 0 means no increase is allowed. A cap of null means the contract has no cap.",
      inputSchema: z.object({
        contract_id: contractId,
        current_price: money.optional().describe("What is paid today for the same scope, in dollars"),
        proposed_price: money.optional().describe("Proposed renewal price for the same scope, in dollars"),
        uplift_cap_percent: z
          .number()
          .min(0)
          .nullable()
          .optional()
          .describe("Cap on the increase, in percent. 0 means a price hold. null means no cap"),
      }),
      outputSchema: z.object({
        contract_id: z.string().nullable(),
        current_price: z.number(),
        proposed_price: z.number(),
        uplift_cap_percent: z.number().nullable(),
        allowed_max_price: z.number().nullable().describe("Highest price the cap allows. null when there is no cap"),
        proposed_increase_amount: z.number().describe("Proposed minus current. Negative means a decrease"),
        proposed_uplift_percent: z.number(),
        overage_amount: z.number().describe("Dollars above the allowed maximum. 0 when within the cap or no cap"),
        overage_percent: z.number().describe("Percentage points above the cap, measured on the current price"),
        pass: z.boolean(),
        status: z.enum(["within_cap", "at_cap", "over_cap", "no_cap"]),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(runUpliftCheck(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "true_up_exposure",
    {
      title: "True-up exposure",
      description:
        "Compare entitled units with deployed units. Returns the over-deployment and its cost in dollars " +
        "(true-up exposure), or the unused units and their value (shelfware) when under-deployed.",
      inputSchema: z.object({
        contract_id: contractId,
        entitled_quantity: z.number().int().min(0).optional().describe("Units the contract gives the right to use"),
        deployed_quantity: z.number().int().min(0).optional().describe("Units actually in use"),
        unit_price: z.number().min(0).optional().describe("Contract price for one unit for one year, in dollars"),
      }),
      outputSchema: z.object({
        contract_id: z.string().nullable(),
        entitled_quantity: z.number(),
        deployed_quantity: z.number(),
        unit_price: z.number(),
        true_up_unit_price: z.number().describe("Price used for each over-deployed unit"),
        over_deployment_units: z.number(),
        exposure_amount: z.number().describe("Over-deployed units times the true-up unit price, per year"),
        unused_units: z.number(),
        unused_entitlement_value: z.number().describe("Unused units times the unit price, per year (shelfware)"),
        utilization_percent: z.number().nullable().describe("Deployed as a percent of entitled. null if none entitled"),
        status: z.enum(["over_deployed", "under_deployed", "matched"]),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(runTrueUpExposure(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "discount_vs_list",
    {
      title: "Discount versus list",
      description:
        "Compare a quoted unit price with list price and the contracted discount. Returns the discount the " +
        "quote really gives, the shortfall against the contracted discount in percentage points and dollars, " +
        "and a flag.",
      inputSchema: z.object({
        contract_id: contractId,
        list_price: z.number().positive().optional().describe("List price for one unit, in dollars"),
        quoted_price: z.number().min(0).optional().describe("Quoted price for one unit, in dollars"),
        contracted_discount_percent: z
          .number()
          .min(0)
          .max(100)
          .optional()
          .describe("Discount off list the contract promises, in percent"),
        quantity: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Units on the quote, used for the total shortfall. Defaults to the entitled quantity, or 1"),
      }),
      outputSchema: z.object({
        contract_id: z.string().nullable(),
        list_price: z.number(),
        quoted_price: z.number(),
        contracted_discount_percent: z.number(),
        quantity: z.number(),
        contracted_net_price: z.number().describe("List price after the contracted discount"),
        effective_discount_percent: z.number().describe("Discount the quote gives. Negative if above list"),
        shortfall_percent: z.number().describe("Percentage points short of the contracted discount. 0 if none"),
        shortfall_per_unit: z.number().describe("Dollars per unit above the contracted net price. 0 if none"),
        shortfall_total: z.number(),
        pass: z.boolean(),
        flag: z.enum(["meets_contract", "better_than_contract", "below_contract", "above_list"]),
        summary: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        return ok(runDiscountVsList(ctx, args));
      } catch (error) {
        return fail(error);
      }
    },
  );

  registerRuleTools(server, ctx);
  registerDealTools(server, ctx);
  if (options.apps) registerAppTools(server, options.apps);

  return server;
}
