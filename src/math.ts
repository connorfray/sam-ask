/**
 * Renewal math. Pure functions only: no file access, no clock, no MCP code.
 * Same inputs always give the same outputs, which makes them easy to test.
 *
 * Dates are plain calendar dates written as YYYY-MM-DD. They are handled in
 * UTC so time zones and daylight saving never shift a date.
 * Money is in dollars, rounded to cents.
 */
import { DEFAULT_RULES, type Rules } from "./rules.ts";

const MS_PER_DAY = 86_400_000;
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

// ---------- small helpers ----------

/** Parse a strict YYYY-MM-DD date. Rejects dates that do not exist. */
export function parseDate(value: string, label = "date"): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new Error(`${label} must be written as YYYY-MM-DD, got "${value}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`${label} "${value}" is not a real calendar date`);
  }
  return date;
}

export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

/** Whole calendar days from one date to another. Negative if "to" is earlier. */
export function daysBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);
}

export function weekdayName(date: Date): string {
  return WEEKDAY_NAMES[date.getUTCDay()] as string;
}

export function isBusinessDay(date: Date, rules: Rules = DEFAULT_RULES): boolean {
  if (rules.weekendDays.includes(date.getUTCDay())) return false;
  if (rules.holidays.includes(formatDate(date))) return false;
  return true;
}

/** The date itself if it is a business day, otherwise the closest one before it. */
export function priorBusinessDay(date: Date, rules: Rules = DEFAULT_RULES): Date {
  if (rules.weekendDays.length >= 7) {
    throw new Error("rules.weekendDays leaves no business days in the week");
  }
  let current = date;
  while (!isBusinessDay(current, rules)) {
    current = addDays(current, -1);
  }
  return current;
}

/** Round dollars to cents, with halves rounded away from zero. */
export function roundMoney(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const cents = Math.round((Math.abs(value) + 1e-9) * 100);
  return cents === 0 ? 0 : (sign * cents) / 100;
}

export function roundPercent(value: number, rules: Rules = DEFAULT_RULES): number {
  const factor = 10 ** rules.percentDecimals;
  const sign = value < 0 ? -1 : 1;
  const scaled = Math.round((Math.abs(value) + 1e-9) * factor);
  return scaled === 0 ? 0 : (sign * scaled) / factor;
}

function requireFinite(value: number, label: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} must be a number`);
  }
}

function requireNonNegative(value: number, label: string): void {
  requireFinite(value, label);
  if (value < 0) throw new Error(`${label} cannot be negative`);
}

function requireWholeNonNegative(value: number, label: string): void {
  requireNonNegative(value, label);
  if (!Number.isInteger(value)) throw new Error(`${label} must be a whole number`);
}

// ---------- 1. notice deadline ----------

export interface NoticeDeadlineInput {
  /** Last day of the current term, YYYY-MM-DD. */
  termEndDate: string;
  /** Days of written notice the contract requires. */
  noticePeriodDays: number;
  /** True if the contract renews by itself unless notice is given. */
  autoRenew: boolean;
  /** The date to count from, YYYY-MM-DD. */
  today: string;
}

export interface NoticeDeadlineResult {
  term_end_date: string;
  notice_period_days: number;
  auto_renew: boolean;
  today: string;
  /** Last calendar date notice can be given, before any weekend adjustment. */
  raw_deadline: string;
  raw_deadline_weekday: string;
  raw_deadline_is_business_day: boolean;
  /** Same as raw_deadline, or the closest business day before it. */
  last_safe_notice_date: string;
  last_safe_notice_weekday: string;
  /** Calendar days from today to raw_deadline. Negative means it has passed. */
  days_remaining_raw: number;
  /** Calendar days from today to last_safe_notice_date. Negative means it has passed. */
  days_remaining_safe: number;
  /** "open", "due_today" or "missed", judged against last_safe_notice_date. */
  status: "open" | "due_today" | "missed";
  /** True only when the contract auto-renews and the deadline has not passed. */
  action_needed: boolean;
  summary: string;
}

export function noticeDeadline(
  input: NoticeDeadlineInput,
  rules: Rules = DEFAULT_RULES,
): NoticeDeadlineResult {
  const termEnd = parseDate(input.termEndDate, "term end date");
  const today = parseDate(input.today, "today");
  requireWholeNonNegative(input.noticePeriodDays, "notice period (days)");

  const countFrom = rules.noticeCountsFrom === "day_after_term_end" ? addDays(termEnd, 1) : termEnd;
  const raw = addDays(countFrom, -(input.noticePeriodDays + rules.noticeSafetyBufferDays));
  const safe = priorBusinessDay(raw, rules);

  const daysRaw = daysBetween(today, raw);
  const daysSafe = daysBetween(today, safe);
  const status = daysSafe > 0 ? "open" : daysSafe === 0 ? "due_today" : "missed";

  let summary: string;
  if (!input.autoRenew) {
    summary =
      "This contract does not auto-renew, so it ends on the term end date unless a renewal is signed. " +
      "The notice date is shown for planning only.";
  } else if (status === "open") {
    summary = `Send notice by ${formatDate(safe)} (${weekdayName(safe)}) to stop the auto-renewal. ${daysSafe} day(s) left.`;
  } else if (status === "due_today") {
    summary = "Today is the last safe day to send notice and stop the auto-renewal.";
  } else if (daysRaw >= 0) {
    summary =
      `The last business day before the deadline has passed, but the raw deadline ${formatDate(raw)} ` +
      `(${weekdayName(raw)}) has not. Notice may still be possible if the contract accepts it on a non-business day.`;
  } else {
    summary = `The notice deadline passed ${-daysRaw} day(s) ago. The contract is set to auto-renew.`;
  }

  return {
    term_end_date: formatDate(termEnd),
    notice_period_days: input.noticePeriodDays,
    auto_renew: input.autoRenew,
    today: formatDate(today),
    raw_deadline: formatDate(raw),
    raw_deadline_weekday: weekdayName(raw),
    raw_deadline_is_business_day: isBusinessDay(raw, rules),
    last_safe_notice_date: formatDate(safe),
    last_safe_notice_weekday: weekdayName(safe),
    days_remaining_raw: daysRaw,
    days_remaining_safe: daysSafe,
    status,
    action_needed: input.autoRenew && daysRaw >= 0,
    summary,
  };
}

// ---------- 2. uplift check ----------

export interface UpliftCheckInput {
  /** What is paid today for the same scope. */
  currentPrice: number;
  /** What the vendor proposes for the renewal term, same scope. */
  proposedPrice: number;
  /** Contract cap on the renewal increase, in percent. null means no cap. */
  upliftCapPercent: number | null;
}

export interface UpliftCheckResult {
  current_price: number;
  proposed_price: number;
  uplift_cap_percent: number | null;
  /** Highest price the cap allows. null when the contract has no cap. */
  allowed_max_price: number | null;
  /** Proposed minus current. Negative means a decrease. */
  proposed_increase_amount: number;
  proposed_uplift_percent: number;
  /** Dollars above the allowed maximum. 0 when within the cap or no cap. */
  overage_amount: number;
  /** Percentage points above the cap, measured on the current price. */
  overage_percent: number;
  pass: boolean;
  status: "within_cap" | "at_cap" | "over_cap" | "no_cap";
  summary: string;
}

export function upliftCheck(
  input: UpliftCheckInput,
  rules: Rules = DEFAULT_RULES,
): UpliftCheckResult {
  requireFinite(input.currentPrice, "current price");
  if (input.currentPrice <= 0) throw new Error("current price must be greater than zero");
  requireNonNegative(input.proposedPrice, "proposed price");
  if (input.upliftCapPercent !== null) {
    requireNonNegative(input.upliftCapPercent, "uplift cap percent");
  }

  const current = roundMoney(input.currentPrice);
  const proposed = roundMoney(input.proposedPrice);
  const increase = roundMoney(proposed - current);
  const upliftPercent = roundPercent((increase / current) * 100, rules);

  if (input.upliftCapPercent === null) {
    return {
      current_price: current,
      proposed_price: proposed,
      uplift_cap_percent: null,
      allowed_max_price: null,
      proposed_increase_amount: increase,
      proposed_uplift_percent: upliftPercent,
      overage_amount: 0,
      overage_percent: 0,
      pass: true,
      status: "no_cap",
      summary:
        `The contract has no uplift cap, so there is nothing to breach. ` +
        `The proposed change is ${upliftPercent}% and is open to negotiation.`,
    };
  }

  const cap = input.upliftCapPercent;
  const allowedMax = roundMoney(current * (1 + cap / 100));
  const overage = roundMoney(Math.max(0, proposed - allowedMax));
  const overagePercent = overage > 0 ? roundPercent((overage / current) * 100, rules) : 0;
  const pass = overage === 0;
  const status = !pass ? "over_cap" : proposed === allowedMax ? "at_cap" : "within_cap";

  const summary = pass
    ? `Pass. The proposed price ${proposed.toFixed(2)} is ${status === "at_cap" ? "exactly at" : "within"} ` +
      `the ${cap}% cap (maximum ${allowedMax.toFixed(2)}).`
    : `Fail. The proposed price ${proposed.toFixed(2)} is ${overage.toFixed(2)} above the ` +
      `${cap}% cap (maximum ${allowedMax.toFixed(2)}), which is ${overagePercent} percentage points over.`;

  return {
    current_price: current,
    proposed_price: proposed,
    uplift_cap_percent: cap,
    allowed_max_price: allowedMax,
    proposed_increase_amount: increase,
    proposed_uplift_percent: upliftPercent,
    overage_amount: overage,
    overage_percent: overagePercent,
    pass,
    status,
    summary,
  };
}

// ---------- 3. true-up exposure ----------

export interface TrueUpExposureInput {
  /** Units the contract gives the right to use. */
  entitledQuantity: number;
  /** Units actually in use. */
  deployedQuantity: number;
  /** Contract price for one unit for one year. */
  unitPrice: number;
}

export interface TrueUpExposureResult {
  entitled_quantity: number;
  deployed_quantity: number;
  unit_price: number;
  /** Price used for each over-deployed unit (unit price times the rules multiplier). */
  true_up_unit_price: number;
  over_deployment_units: number;
  exposure_amount: number;
  unused_units: number;
  unused_entitlement_value: number;
  /** Deployed as a percent of entitled. null when nothing is entitled. */
  utilization_percent: number | null;
  status: "over_deployed" | "under_deployed" | "matched";
  summary: string;
}

export function trueUpExposure(
  input: TrueUpExposureInput,
  rules: Rules = DEFAULT_RULES,
): TrueUpExposureResult {
  requireWholeNonNegative(input.entitledQuantity, "entitled quantity");
  requireWholeNonNegative(input.deployedQuantity, "deployed quantity");
  requireNonNegative(input.unitPrice, "unit price");

  const unitPrice = roundMoney(input.unitPrice);
  const trueUpUnitPrice = roundMoney(unitPrice * rules.trueUpPriceMultiplier);
  const over = Math.max(0, input.deployedQuantity - input.entitledQuantity);
  const unused = Math.max(0, input.entitledQuantity - input.deployedQuantity);
  const exposure = roundMoney(over * trueUpUnitPrice);
  const unusedValue = roundMoney(unused * unitPrice);
  const utilization =
    input.entitledQuantity === 0
      ? null
      : roundPercent((input.deployedQuantity / input.entitledQuantity) * 100, rules);
  const status = over > 0 ? "over_deployed" : unused > 0 ? "under_deployed" : "matched";

  const summary =
    status === "over_deployed"
      ? `Over-deployed by ${over} unit(s). True-up exposure is ${exposure.toFixed(2)} per year.`
      : status === "under_deployed"
        ? `Under-deployed by ${unused} unit(s). Unused entitlement is worth ${unusedValue.toFixed(2)} per year.`
        : "Deployment matches entitlement. No true-up exposure and no unused entitlement.";

  return {
    entitled_quantity: input.entitledQuantity,
    deployed_quantity: input.deployedQuantity,
    unit_price: unitPrice,
    true_up_unit_price: trueUpUnitPrice,
    over_deployment_units: over,
    exposure_amount: exposure,
    unused_units: unused,
    unused_entitlement_value: unusedValue,
    utilization_percent: utilization,
    status,
    summary,
  };
}

// ---------- 4. discount versus list ----------

export interface DiscountVsListInput {
  /** List price for one unit. */
  listPrice: number;
  /** Quoted price for one unit. */
  quotedPrice: number;
  /** Discount off list the contract promises, in percent. */
  contractedDiscountPercent: number;
  /** Units on the quote. Used for the total shortfall. Defaults to 1. */
  quantity?: number;
}

export interface DiscountVsListResult {
  list_price: number;
  quoted_price: number;
  contracted_discount_percent: number;
  quantity: number;
  /** List price after the contracted discount. The most the quote should be. */
  contracted_net_price: number;
  /** Discount the quote actually gives. Negative when the quote is above list. */
  effective_discount_percent: number;
  /** Percentage points the quote falls short of the contracted discount. 0 if none. */
  shortfall_percent: number;
  /** Dollars per unit above the contracted net price. 0 if none. */
  shortfall_per_unit: number;
  shortfall_total: number;
  pass: boolean;
  flag: "meets_contract" | "better_than_contract" | "below_contract" | "above_list";
  summary: string;
}

export function discountVsList(
  input: DiscountVsListInput,
  rules: Rules = DEFAULT_RULES,
): DiscountVsListResult {
  requireFinite(input.listPrice, "list price");
  if (input.listPrice <= 0) throw new Error("list price must be greater than zero");
  requireNonNegative(input.quotedPrice, "quoted price");
  requireNonNegative(input.contractedDiscountPercent, "contracted discount percent");
  if (input.contractedDiscountPercent > 100) {
    throw new Error("contracted discount percent cannot be more than 100");
  }
  const quantity = input.quantity ?? 1;
  requireWholeNonNegative(quantity, "quantity");

  const list = roundMoney(input.listPrice);
  const quoted = roundMoney(input.quotedPrice);
  const contracted = input.contractedDiscountPercent;
  const netPrice = roundMoney(list * (1 - contracted / 100));
  const effective = roundPercent(((list - quoted) / list) * 100, rules);
  const shortfallPerUnit = roundMoney(Math.max(0, quoted - netPrice));
  const pass = shortfallPerUnit === 0;
  const shortfallPercent = pass ? 0 : roundPercent(contracted - ((list - quoted) / list) * 100, rules);
  const shortfallTotal = roundMoney(shortfallPerUnit * quantity);

  const flag = quoted > list
    ? "above_list"
    : !pass
      ? "below_contract"
      : quoted < netPrice
        ? "better_than_contract"
        : "meets_contract";

  const summary =
    flag === "above_list"
      ? `Fail. The quote ${quoted.toFixed(2)} is above list price ${list.toFixed(2)}. ` +
        `It should be no more than ${netPrice.toFixed(2)}. Shortfall is ${shortfallTotal.toFixed(2)} in total.`
      : flag === "below_contract"
        ? `Fail. The quote gives ${effective}% off list, not the contracted ${contracted}%. ` +
          `Shortfall is ${shortfallPerUnit.toFixed(2)} per unit, ${shortfallTotal.toFixed(2)} in total.`
        : flag === "better_than_contract"
          ? `Pass. The quote gives ${effective}% off list, better than the contracted ${contracted}%.`
          : `Pass. The quote matches the contracted ${contracted}% discount.`;

  return {
    list_price: list,
    quoted_price: quoted,
    contracted_discount_percent: contracted,
    quantity,
    contracted_net_price: netPrice,
    effective_discount_percent: effective,
    shortfall_percent: shortfallPercent,
    shortfall_per_unit: shortfallPerUnit,
    shortfall_total: shortfallTotal,
    pass,
    flag,
    summary,
  };
}
