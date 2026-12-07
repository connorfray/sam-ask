/**
 * Judgement rules: how a software asset manager reads a date, a cost or a
 * deadline. Pure functions only, like math.ts: no file access, no clock, no
 * MCP code. The thresholds live in rules.ts.
 */
import { addDays, daysBetween, formatDate, parseDate, roundMoney, roundPercent } from "./math.ts";
import { DEFAULT_RULES, type Rules } from "./rules.ts";

function requireMoney(value: number, label: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label} must be a number`);
  if (value < 0) throw new Error(`${label} cannot be negative`);
}

// ---------- 1. date status ----------

export interface DateStatusInput {
  /** The date to judge, YYYY-MM-DD. */
  date: string;
  /** The date to judge it from, YYYY-MM-DD. */
  today: string;
  /** When the source that holds this date was last updated. null or missing means not known. */
  asOf?: string | null;
  /** True if the record the date belongs to is still open. Defaults to true. */
  recordOpen?: boolean;
}

export type DateStatus =
  | "passed_confirm"
  | "past_at_last_update"
  | "past_record_closed"
  | "soon"
  | "upcoming"
  | "later";

export interface DateStatusResult {
  date: string;
  today: string;
  as_of: string | null;
  record_open: boolean;
  /** Calendar days from today to the date. Negative means the date has passed. */
  days_from_today: number;
  /** Calendar days from the as-of date to the date. null when no as-of date is known. */
  days_from_as_of: number | null;
  is_past: boolean;
  status: DateStatus;
  /** The same status in plain words. */
  label: string;
  /** True for the one status that is a real overdue signal. */
  overdue_signal: boolean;
  summary: string;
}

const DATE_STATUS_LABELS: Record<DateStatus, string> = {
  passed_confirm: "passed, confirm",
  past_at_last_update: "past at last update",
  past_record_closed: "past, record closed",
  soon: "soon",
  upcoming: "upcoming",
  later: "later",
};

export function dateStatus(input: DateStatusInput, rules: Rules = DEFAULT_RULES): DateStatusResult {
  const date = parseDate(input.date, "date");
  const today = parseDate(input.today, "today");
  const asOf = input.asOf == null ? null : parseDate(input.asOf, "as-of date");
  const recordOpen = input.recordOpen ?? true;
  if (asOf && daysBetween(today, asOf) > 0) {
    throw new Error("as-of date cannot be after today: a source cannot have been updated in the future");
  }

  const fromToday = daysBetween(today, date);
  const fromAsOf = asOf ? daysBetween(asOf, date) : null;

  let status: DateStatus;
  let summary: string;
  if (fromToday >= 0) {
    status = fromToday <= rules.soonWithinDays ? "soon" : fromToday <= rules.upcomingWithinDays ? "upcoming" : "later";
    summary =
      fromToday === 0
        ? "The date is today."
        : `The date is ${fromToday} day(s) away, which counts as ${DATE_STATUS_LABELS[status]}.`;
  } else if (fromAsOf === null) {
    status = "passed_confirm";
    summary =
      `The date passed ${-fromToday} day(s) ago. It is not known when the source was last updated, ` +
      "so the outcome is unknown. Confirm what happened.";
  } else if (fromAsOf >= 0) {
    status = "passed_confirm";
    summary =
      `The date passed ${-fromToday} day(s) ago, but it was still ahead when the source was last updated ` +
      `on ${formatDate(asOf as Date)}. The outcome is unknown. Confirm what happened.`;
  } else if (recordOpen) {
    status = "past_at_last_update";
    summary =
      `The date was already ${-fromAsOf} day(s) past when the source was last updated on ` +
      `${formatDate(asOf as Date)}, and the record is still open. This is a real overdue signal.`;
  } else {
    status = "past_record_closed";
    summary = "The date is in the past and the record is closed. Nothing to chase.";
  }

  return {
    date: formatDate(date),
    today: formatDate(today),
    as_of: asOf ? formatDate(asOf) : null,
    record_open: recordOpen,
    days_from_today: fromToday,
    days_from_as_of: fromAsOf,
    is_past: fromToday < 0,
    status,
    label: DATE_STATUS_LABELS[status],
    overdue_signal: status === "past_at_last_update",
    summary,
  };
}

// ---------- 2. fiscal year split ----------

export interface FiscalYearSplitInput {
  /** First day the cost covers, YYYY-MM-DD. */
  startDate: string;
  /** Last day the cost covers, YYYY-MM-DD. This day counts. */
  endDate: string;
  /** Total cost for the whole period, in dollars. */
  totalCost: number;
  /** Month the fiscal year starts in, 1 to 12. Defaults to the value in rules.ts. */
  fiscalYearStartMonth?: number;
}

export interface FiscalYearPortion {
  /** Fiscal year number, for example 2027. */
  fiscal_year: number;
  /** Short name, for example FY27. */
  label: string;
  /** First and last day of the whole fiscal year. */
  fiscal_year_start: string;
  fiscal_year_end: string;
  /** First and last day of the cost period that fall in this fiscal year. */
  period_start: string;
  period_end: string;
  days: number;
  share_percent: number;
  amount: number;
}

export interface FiscalYearSplitResult {
  start_date: string;
  end_date: string;
  total_cost: number;
  fiscal_year_start_month: number;
  /** Days in the period, counting both the start date and the end date. */
  total_days: number;
  /** Total cost divided by total days, before rounding to cents. */
  cost_per_day: number;
  portions: FiscalYearPortion[];
  summary: string;
}

/** First day of the fiscal year that contains the given date. */
function fiscalYearStart(date: Date, startMonth: number): Date {
  const month = date.getUTCMonth() + 1;
  const year = month >= startMonth ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  return new Date(Date.UTC(year, startMonth - 1, 1));
}

export function fiscalYearSplit(input: FiscalYearSplitInput, rules: Rules = DEFAULT_RULES): FiscalYearSplitResult {
  const start = parseDate(input.startDate, "start date");
  const end = parseDate(input.endDate, "end date");
  requireMoney(input.totalCost, "total cost");
  const startMonth = input.fiscalYearStartMonth ?? rules.fiscalYearStartMonth;
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new Error("fiscal year start month must be a whole number from 1 to 12");
  }
  if (daysBetween(start, end) < 0) throw new Error("end date cannot be before start date");

  const total = roundMoney(input.totalCost);
  const totalDays = daysBetween(start, end) + 1;

  const portions: FiscalYearPortion[] = [];
  let cursor = start;
  let daysSoFar = 0;
  let paidSoFar = 0;
  while (daysBetween(cursor, end) >= 0) {
    const fyStart = fiscalYearStart(cursor, startMonth);
    const fyEnd = addDays(new Date(Date.UTC(fyStart.getUTCFullYear() + 1, startMonth - 1, 1)), -1);
    const periodEnd = daysBetween(fyEnd, end) > 0 ? fyEnd : end;
    const days = daysBetween(cursor, periodEnd) + 1;

    // Round the running total, not each piece, so the pieces always add up
    // to the total cost exactly.
    daysSoFar += days;
    const paidThrough = roundMoney((total * daysSoFar) / totalDays);
    const amount = roundMoney(paidThrough - paidSoFar);
    paidSoFar = paidThrough;

    const fiscalYear =
      rules.fiscalYearNamedFor === "end_year" ? fyEnd.getUTCFullYear() : fyStart.getUTCFullYear();
    portions.push({
      fiscal_year: fiscalYear,
      label: `FY${String(fiscalYear % 100).padStart(2, "0")}`,
      fiscal_year_start: formatDate(fyStart),
      fiscal_year_end: formatDate(fyEnd),
      period_start: formatDate(cursor),
      period_end: formatDate(periodEnd),
      days,
      share_percent: roundPercent((days / totalDays) * 100, rules),
      amount,
    });
    cursor = addDays(periodEnd, 1);
  }

  const parts = portions.map((p) => `${p.label} ${p.amount.toFixed(2)} (${p.days} days)`).join(", ");
  return {
    start_date: formatDate(start),
    end_date: formatDate(end),
    total_cost: total,
    fiscal_year_start_month: startMonth,
    total_days: totalDays,
    cost_per_day: total / totalDays,
    portions,
    summary:
      portions.length === 1
        ? `All ${totalDays} days fall in ${portions[0]?.label}, so the whole ${total.toFixed(2)} lands there.`
        : `${total.toFixed(2)} over ${totalDays} days splits as ${parts}.`,
  };
}

// ---------- 3. price change ----------

export interface PriceChangeInput {
  /** The earlier annual price, in dollars. */
  previousAnnual: number;
  /** The later annual price, in dollars. */
  currentAnnual: number;
  /** How many years apart the two prices are. Must be one of rules.priceChangeYears. Defaults to 1. */
  yearsApart?: number;
  /** Kind of source the earlier price came from, for example "invoice" or "tracker". */
  previousSourceKind?: string | null;
  /** Kind of source the later price came from, for example "quote" or "contract". */
  currentSourceKind?: string | null;
}

export interface PriceChangeResult {
  previous_annual: number;
  current_annual: number;
  years_apart: number;
  previous_source_kind: string | null;
  current_source_kind: string | null;
  /** True or false when both source kinds are given, null when either is unknown. */
  sources_differ: boolean | null;
  /** Current minus previous. Negative means a decrease. */
  change_amount: number;
  /** Change as a percent of the previous price. null when the previous price is zero. */
  change_percent: number | null;
  /** The same change as a steady yearly rate over the gap. null when it cannot be worked out. */
  annualized_percent: number | null;
  direction: "increase" | "decrease" | "flat";
  /** "check scope" when the change is too big to be a price change alone, otherwise "ok". */
  flag: "ok" | "check scope";
  /** False when flagged: leave this pair out of any total of price changes. */
  include_in_totals: boolean;
  summary: string;
}

function cleanKind(kind: string | null | undefined): string | null {
  const trimmed = kind?.trim();
  return trimmed ? trimmed : null;
}

export function priceChange(input: PriceChangeInput, rules: Rules = DEFAULT_RULES): PriceChangeResult {
  requireMoney(input.previousAnnual, "previous annual price");
  requireMoney(input.currentAnnual, "current annual price");
  const years = input.yearsApart ?? 1;
  if (!rules.priceChangeYears.includes(years)) {
    throw new Error(`years apart must be one of ${rules.priceChangeYears.join(", ")}`);
  }

  const previous = roundMoney(input.previousAnnual);
  const current = roundMoney(input.currentAnnual);
  const change = roundMoney(current - previous);
  const previousKind = cleanKind(input.previousSourceKind);
  const currentKind = cleanKind(input.currentSourceKind);
  const sourcesDiffer =
    previousKind === null || currentKind === null ? null : previousKind.toLowerCase() !== currentKind.toLowerCase();

  const changePercent = previous === 0 ? null : roundPercent((change / previous) * 100, rules);
  const annualized =
    previous === 0 ? null : roundPercent(((current / previous) ** (1 / years) - 1) * 100, rules);
  const direction = change > 0 ? "increase" : change < 0 ? "decrease" : "flat";

  // Compared on the unrounded figures, with a hair of tolerance, so a change of
  // exactly +200% or exactly minus two thirds is not flagged.
  const tolerance = 1e-9;
  const bigIncrease =
    previous === 0
      ? current > 0
      : change > previous * (rules.checkScopeIncreaseOverPercent / 100) + tolerance;
  const bigDecrease = previous > 0 && -change > previous * rules.checkScopeDecreaseOverFraction + tolerance;
  const flagged = sourcesDiffer === true && (bigIncrease || bigDecrease);

  const shown = changePercent === null ? "from a zero base" : `${changePercent}%`;
  let summary: string;
  if (flagged) {
    summary =
      `Check scope. The price moves ${shown} between a figure from "${previousKind}" and a figure from ` +
      `"${currentKind}". A swing that large across different kinds of source is usually a change in seats, ` +
      "modules or term, not in price. Leave it out of totals until the scope is confirmed.";
  } else if (direction === "flat") {
    summary = "No change in annual price.";
  } else {
    const rate = years > 1 && annualized !== null ? `, about ${annualized}% a year` : "";
    summary = `Annual price ${direction} of ${Math.abs(change).toFixed(2)} (${shown}) over ${years} year(s)${rate}.`;
    if (sourcesDiffer === null && (bigIncrease || bigDecrease)) {
      summary += " The change is large and the source kinds were not given, so the scope is worth a look.";
    }
  }

  return {
    previous_annual: previous,
    current_annual: current,
    years_apart: years,
    previous_source_kind: previousKind,
    current_source_kind: currentKind,
    sources_differ: sourcesDiffer,
    change_amount: change,
    change_percent: changePercent,
    annualized_percent: annualized,
    direction,
    flag: flagged ? "check scope" : "ok",
    include_in_totals: !flagged,
    summary,
  };
}

// ---------- 4. deadline state ----------

export const DEADLINE_TYPES = ["notice", "term_end", "quote_expiry", "other"] as const;
export type DeadlineType = (typeof DEADLINE_TYPES)[number];

export const DEADLINE_SOURCES = ["signed_contract", "unsigned_quote", "tracker", "other"] as const;
export type DeadlineSource = (typeof DEADLINE_SOURCES)[number];

export interface DeadlineStateInput {
  /** The deadline, YYYY-MM-DD. */
  deadlineDate: string;
  /** The date to judge it from, YYYY-MM-DD. */
  today: string;
  /** What kind of deadline it is. Defaults to "other". */
  deadlineType?: DeadlineType;
  /** Where the deadline came from. Defaults to "other". */
  sourceKind?: DeadlineSource;
  /** True once a purchase order is issued for the renewal. */
  poIssued?: boolean;
  /** True once the decision is not to renew. */
  notRenewing?: boolean;
  /** Last day of the term in force now, YYYY-MM-DD. */
  currentTermEnd?: string | null;
  /** Last day of the term this deadline belongs to, YYYY-MM-DD. */
  deadlineTermEnd?: string | null;
}

export type DeadlineReason =
  | "po_issued"
  | "not_renewing"
  | "unsigned_quote_date_passed"
  | "quote_expiry_lapsed"
  | "term_runs_past_deadline"
  | "still_open";

export interface DeadlineStateResult {
  deadline_date: string;
  today: string;
  deadline_type: DeadlineType;
  source_kind: DeadlineSource;
  /** Calendar days from today to the deadline. Negative means it has passed. */
  days_from_today: number;
  is_past: boolean;
  state: "done" | "open";
  reason: DeadlineReason;
  /** A warning when an input was missing and a rule could not be applied. null if none. */
  caution: string | null;
  summary: string;
}

export function deadlineState(input: DeadlineStateInput, rules: Rules = DEFAULT_RULES): DeadlineStateResult {
  const deadline = parseDate(input.deadlineDate, "deadline date");
  const today = parseDate(input.today, "today");
  const type = input.deadlineType ?? "other";
  const source = input.sourceKind ?? "other";
  if (!DEADLINE_TYPES.includes(type)) throw new Error(`deadline type must be one of ${DEADLINE_TYPES.join(", ")}`);
  if (!DEADLINE_SOURCES.includes(source)) throw new Error(`source kind must be one of ${DEADLINE_SOURCES.join(", ")}`);
  const currentTermEnd = input.currentTermEnd == null ? null : parseDate(input.currentTermEnd, "current term end");
  const deadlineTermEnd = input.deadlineTermEnd == null ? null : parseDate(input.deadlineTermEnd, "deadline term end");

  const fromToday = daysBetween(today, deadline);
  const isPast = fromToday < 0;
  const on = rules.deadlineDoneWhen;

  // "The current term already runs past it." For a term end, a quote expiry or
  // any other date, the current term end is compared with the deadline itself.
  // A notice date always sits inside its own term, so for notice deadlines the
  // comparison needs the end of the term the notice belongs to.
  let termRunsPast = false;
  let caution: string | null = null;
  if (currentTermEnd) {
    if (deadlineTermEnd) {
      termRunsPast = daysBetween(deadlineTermEnd, currentTermEnd) > 0;
    } else if (type === "notice") {
      caution =
        "This is a notice deadline and deadline_term_end was not given, so it could not be checked " +
        "whether the current term has already moved past the term this notice belongs to.";
    } else {
      termRunsPast = daysBetween(deadline, currentTermEnd) > 0;
    }
  }

  let reason: DeadlineReason = "still_open";
  let summary: string;
  if (on.renewalDecided && input.poIssued) {
    reason = "po_issued";
    summary = "Done. A PO is issued, so the renewal is decided.";
  } else if (on.renewalDecided && input.notRenewing) {
    reason = "not_renewing";
    summary = "Done. The decision is not to renew.";
  } else if (on.unsignedQuotePassed && source === "unsigned_quote" && isPast) {
    reason = "unsigned_quote_date_passed";
    summary = "Done. The date came from an unsigned quote and has passed, so it no longer binds anyone.";
  } else if (on.quoteExpiryLapsed && type === "quote_expiry" && isPast) {
    reason = "quote_expiry_lapsed";
    summary = "Done. The quote has expired. A new quote would bring a new date.";
  } else if (on.termRunsPast && termRunsPast) {
    reason = "term_runs_past_deadline";
    summary =
      `Done. The current term runs to ${formatDate(currentTermEnd as Date)}, past this deadline, ` +
      "so the renewal it guarded has already happened.";
  } else if (isPast) {
    summary = `Open and ${-fromToday} day(s) past. Nothing on record settles it, so it needs a look.`;
  } else if (fromToday === 0) {
    summary = "Open and due today.";
  } else {
    summary = `Open. ${fromToday} day(s) to go.`;
  }

  return {
    deadline_date: formatDate(deadline),
    today: formatDate(today),
    deadline_type: type,
    source_kind: source,
    days_from_today: fromToday,
    is_past: isPast,
    state: reason === "still_open" ? "open" : "done",
    reason,
    caution: reason === "still_open" ? caution : null,
    summary,
  };
}
