/**
 * The tools as plain functions. No MCP code here.
 *
 * Each tool takes a contract_id, raw values, or both. A value passed
 * directly always wins over the value on the contract record, so a model can
 * ask "what if" questions (for example a different proposed price).
 *
 * The math itself lives in math.ts. This file only decides which inputs to
 * use and gives a clear error when one is missing.
 */
import { type Contract, findContract } from "./contracts.ts";
import {
  type DiscountVsListResult,
  type NoticeDeadlineResult,
  type TrueUpExposureResult,
  type UpliftCheckResult,
  daysBetween,
  discountVsList,
  noticeDeadline,
  parseDate,
  trueUpExposure,
  upliftCheck,
} from "./math.ts";
import {
  type DateStatusResult,
  type DeadlineSource,
  type DeadlineStateResult,
  type DeadlineType,
  type FiscalYearSplitResult,
  type PriceChangeResult,
  dateStatus,
  deadlineState,
  fiscalYearSplit,
  priceChange,
} from "./judgement.ts";
import { DEFAULT_RULES, type Rules } from "./rules.ts";

export interface ToolContext {
  contracts: readonly Contract[];
  rules: Rules;
  /** Returns today's date as YYYY-MM-DD. Only used when a call gives no "today". */
  today: () => string;
}

export function systemToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function makeContext(contracts: readonly Contract[], overrides: Partial<ToolContext> = {}): ToolContext {
  return { contracts, rules: DEFAULT_RULES, today: systemToday, ...overrides };
}

type WithContract<T> = T & { contract_id: string | null };

function lookup(ctx: ToolContext, id: string | undefined): Contract | undefined {
  return id === undefined ? undefined : findContract(ctx.contracts, id);
}

/** Use the direct value if given, otherwise the contract value, otherwise fail. */
function need<T>(direct: T | undefined, fromContract: T | undefined, argName: string): T {
  if (direct !== undefined) return direct;
  if (fromContract !== undefined) return fromContract;
  throw new Error(`Missing input: give ${argName}, or a contract_id to read it from a contract record`);
}

// ---------- list_contracts and get_contract ----------

export interface ListContractsArgs {
  /** Keep only contracts whose title, vendor or product contains this text. */
  search?: string;
  /** Keep only contracts with this auto-renew setting. */
  auto_renew?: boolean;
}

export interface ContractSummary {
  id: string;
  title: string;
  vendor: string;
  product: string;
  term_end_date: string;
  auto_renew: boolean;
  notice_period_days: number;
  annual_price: number;
}

export function listContracts(
  ctx: ToolContext,
  args: ListContractsArgs = {},
): { count: number; contracts: ContractSummary[] } {
  const search = args.search?.trim().toLowerCase();
  const contracts = ctx.contracts
    .filter((c) => args.auto_renew === undefined || c.auto_renew === args.auto_renew)
    .filter(
      (c) =>
        !search ||
        c.title.toLowerCase().includes(search) ||
        c.vendor.toLowerCase().includes(search) ||
        c.product.toLowerCase().includes(search),
    )
    .map((c) => ({
      id: c.id,
      title: c.title,
      vendor: c.vendor,
      product: c.product,
      term_end_date: c.term_end_date,
      auto_renew: c.auto_renew,
      notice_period_days: c.notice_period_days,
      annual_price: c.annual_price,
    }));
  return { count: contracts.length, contracts };
}

export function getContract(ctx: ToolContext, args: { contract_id: string }): Contract {
  return findContract(ctx.contracts, args.contract_id);
}

// ---------- 1. notice_deadline ----------

export interface NoticeDeadlineArgs {
  contract_id?: string;
  term_end_date?: string;
  notice_period_days?: number;
  auto_renew?: boolean;
  today?: string;
}

export function runNoticeDeadline(
  ctx: ToolContext,
  args: NoticeDeadlineArgs,
): WithContract<NoticeDeadlineResult> {
  const contract = lookup(ctx, args.contract_id);
  const result = noticeDeadline(
    {
      termEndDate: need(args.term_end_date, contract?.term_end_date, "term_end_date"),
      noticePeriodDays: need(args.notice_period_days, contract?.notice_period_days, "notice_period_days"),
      autoRenew: need(args.auto_renew, contract?.auto_renew, "auto_renew"),
      today: args.today ?? ctx.today(),
    },
    ctx.rules,
  );
  return { contract_id: contract?.id ?? null, ...result };
}

// ---------- 2. uplift_check ----------

export interface UpliftCheckArgs {
  contract_id?: string;
  current_price?: number;
  proposed_price?: number;
  /** A number, or null for "the contract has no cap". */
  uplift_cap_percent?: number | null;
}

export function runUpliftCheck(ctx: ToolContext, args: UpliftCheckArgs): WithContract<UpliftCheckResult> {
  const contract = lookup(ctx, args.contract_id);
  const result = upliftCheck(
    {
      currentPrice: need(args.current_price, contract?.annual_price, "current_price"),
      proposedPrice: need(
        args.proposed_price,
        contract?.proposed_renewal_price ?? undefined,
        "proposed_price (this contract has no renewal quote on record)",
      ),
      upliftCapPercent: need(
        args.uplift_cap_percent,
        contract?.uplift_cap_percent,
        "uplift_cap_percent (use null for no cap)",
      ),
    },
    ctx.rules,
  );
  return { contract_id: contract?.id ?? null, ...result };
}

// ---------- 3. true_up_exposure ----------

export interface TrueUpExposureArgs {
  contract_id?: string;
  entitled_quantity?: number;
  deployed_quantity?: number;
  unit_price?: number;
}

export function runTrueUpExposure(
  ctx: ToolContext,
  args: TrueUpExposureArgs,
): WithContract<TrueUpExposureResult> {
  const contract = lookup(ctx, args.contract_id);
  const result = trueUpExposure(
    {
      entitledQuantity: need(args.entitled_quantity, contract?.entitled_quantity, "entitled_quantity"),
      deployedQuantity: need(args.deployed_quantity, contract?.deployed_quantity, "deployed_quantity"),
      unitPrice: need(args.unit_price, contract?.unit_price, "unit_price"),
    },
    ctx.rules,
  );
  return { contract_id: contract?.id ?? null, ...result };
}

// ---------- 4. discount_vs_list ----------

export interface DiscountVsListArgs {
  contract_id?: string;
  list_price?: number;
  quoted_price?: number;
  contracted_discount_percent?: number;
  quantity?: number;
}

export function runDiscountVsList(
  ctx: ToolContext,
  args: DiscountVsListArgs,
): WithContract<DiscountVsListResult> {
  const contract = lookup(ctx, args.contract_id);
  const result = discountVsList(
    {
      listPrice: need(args.list_price, contract?.list_unit_price, "list_price"),
      quotedPrice: need(
        args.quoted_price,
        contract?.quoted_unit_price ?? undefined,
        "quoted_price (this contract has no renewal quote on record)",
      ),
      contractedDiscountPercent: need(
        args.contracted_discount_percent,
        contract?.contracted_discount_percent,
        "contracted_discount_percent",
      ),
      quantity: args.quantity ?? contract?.entitled_quantity ?? 1,
    },
    ctx.rules,
  );
  return { contract_id: contract?.id ?? null, ...result };
}

// ---------- judgement tools (raw values only, see judgement.ts) ----------

export interface DateStatusArgs {
  date: string;
  today?: string;
  as_of?: string | null;
  record_open?: boolean;
}

export function runDateStatus(ctx: ToolContext, args: DateStatusArgs): DateStatusResult {
  return dateStatus(
    { date: args.date, today: args.today ?? ctx.today(), asOf: args.as_of, recordOpen: args.record_open },
    ctx.rules,
  );
}

export interface FiscalYearSplitArgs {
  contract_id?: string;
  start_date?: string;
  end_date?: string;
  total_cost?: number;
  fiscal_year_start_month?: number;
}

/**
 * With a contract_id, the split covers the current term. The total cost is
 * the annual price times the length of the term in years, counted by days.
 */
export function runFiscalYearSplit(
  ctx: ToolContext,
  args: FiscalYearSplitArgs,
): WithContract<FiscalYearSplitResult> {
  const contract = lookup(ctx, args.contract_id);
  const startDate = need(args.start_date, contract?.term_start_date, "start_date");
  const endDate = need(args.end_date, contract?.term_end_date, "end_date");
  let totalCost = args.total_cost;
  if (totalCost === undefined && contract) {
    const termDays = daysBetween(parseDate(startDate, "start date"), parseDate(endDate, "end date")) + 1;
    const years = Math.max(1, Math.round(termDays / 365.25));
    totalCost = contract.annual_price * years;
  }
  const result = fiscalYearSplit(
    {
      startDate,
      endDate,
      totalCost: need(totalCost, undefined, "total_cost"),
      fiscalYearStartMonth: args.fiscal_year_start_month,
    },
    ctx.rules,
  );
  return { contract_id: contract?.id ?? null, ...result };
}

export interface PriceChangeArgs {
  previous_annual: number;
  current_annual: number;
  years_apart?: number;
  previous_source_kind?: string | null;
  current_source_kind?: string | null;
}

export function runPriceChange(ctx: ToolContext, args: PriceChangeArgs): PriceChangeResult {
  return priceChange(
    {
      previousAnnual: args.previous_annual,
      currentAnnual: args.current_annual,
      yearsApart: args.years_apart,
      previousSourceKind: args.previous_source_kind,
      currentSourceKind: args.current_source_kind,
    },
    ctx.rules,
  );
}

export interface DeadlineStateArgs {
  deadline_date: string;
  today?: string;
  deadline_type?: DeadlineType;
  source_kind?: DeadlineSource;
  po_issued?: boolean;
  not_renewing?: boolean;
  current_term_end?: string | null;
  deadline_term_end?: string | null;
}

export function runDeadlineState(ctx: ToolContext, args: DeadlineStateArgs): DeadlineStateResult {
  return deadlineState(
    {
      deadlineDate: args.deadline_date,
      today: args.today ?? ctx.today(),
      deadlineType: args.deadline_type,
      sourceKind: args.source_kind,
      poIssued: args.po_issued,
      notRenewing: args.not_renewing,
      currentTermEnd: args.current_term_end,
      deadlineTermEnd: args.deadline_term_end,
    },
    ctx.rules,
  );
}
