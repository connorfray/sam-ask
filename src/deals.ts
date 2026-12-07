/**
 * Deal math: the numbers behind a renewal negotiation. Comparing quote options, the "stay where we
 * are" test for a reduction, sizing a not-to-exceed ceiling, checking a prorated invoice, building an
 * escalation schedule and summarizing savings.
 *
 * Pure functions only, like math.ts and judgement.ts: no file access, no clock, no MCP code.
 * Tolerances, escalation rates and fiscal-year shares live in rules.ts.
 *
 * Money is in dollars. Every amount a person would read (a year's price, a total, a saving) is
 * rounded to cents with halves away from zero. Differences are taken between rounded figures, so a
 * reported total minus a reported total always equals the reported difference to the cent.
 */
import { addDays, daysBetween, formatDate, parseDate, roundMoney, roundPercent } from "./math.ts";
import { DEFAULT_RULES, type Rules } from "./rules.ts";

// ---------- helpers ----------

function requireMoney(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label} must be a number`);
  if (value < 0) throw new Error(`${label} cannot be negative`);
  return value;
}

function requirePositiveInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be a whole number of 1 or more`);
  }
  return value;
}

function requirePositive(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a number above 0`);
  }
  return value;
}

/** Percent change from one figure to another, or null when the starting figure is zero. */
function percentChange(from: number, to: number, rules: Rules): number | null {
  return from === 0 ? null : roundPercent(((to - from) / from) * 100, rules);
}

/** "$84,000" or "$87,393.60": cents only when there are cents. */
export function formatMoney(value: number): string {
  const rounded = roundMoney(value);
  const sign = rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  const whole = Math.trunc(abs).toLocaleString("en-US");
  const cents = Math.round((abs - Math.trunc(abs)) * 100);
  return `${sign}$${whole}${cents ? `.${String(cents).padStart(2, "0")}` : ""}`;
}

/** "+$4,200 (+5.00%)", "-$4,500 (-3.57%)", "$0 (0.00%)". */
export function formatDelta(amount: number, percent: number | null): string {
  const sign = amount > 0 ? "+" : "";
  const pct = percent === null ? "" : ` (${percent > 0 ? "+" : ""}${percent.toFixed(2)}%)`;
  return `${sign}${formatMoney(amount)}${pct}`;
}

/** The same day of the month, k months later, held to the last day of a shorter month. */
function addMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
}

function fiscalYearOf(date: Date, startMonth: number, rules: Rules): { fiscal_year: number; label: string } {
  const month = date.getUTCMonth() + 1;
  const startYear = month >= startMonth ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  // A fiscal year that starts in January is the calendar year under either naming rule.
  const fiscalYear = rules.fiscalYearNamedFor === "end_year" && startMonth !== 1 ? startYear + 1 : startYear;
  return { fiscal_year: fiscalYear, label: `FY${String(fiscalYear % 100).padStart(2, "0")}` };
}

function fiscalQuarterOf(date: Date, startMonth: number): 1 | 2 | 3 | 4 {
  const offset = (date.getUTCMonth() + 1 - startMonth + 12) % 12;
  return (Math.floor(offset / 3) + 1) as 1 | 2 | 3 | 4;
}

function checkStartMonth(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 12) {
    throw new Error("fiscal year start month must be a whole number from 1 to 12");
  }
  return value;
}

// ---------- 1. compare quote options ----------

export interface DealBaseline {
  /** What the baseline is, for example "FY27 paid". */
  label?: string | null;
  /** What you pay now for a year. Never the vendor's list price. */
  annual: number;
  /** Units the baseline buys (seats, hosts, domains). Needed for the unit-rate checks. */
  quantity?: number | null;
  /** Where the figure comes from, for example "[Order Form 2025 p.1]". */
  source?: string | null;
}

export interface DealOption {
  /** Name of the option, for example "Q-1102 3-year". Must be unique. */
  label: string;
  /** Price for each year of the term, in order. Give this, or annual and term_years. */
  years?: number[] | null;
  /** Price per year when every year is the same. */
  annual?: number | null;
  /** Number of years, used with annual. */
  termYears?: number | null;
  /** Units the option buys. */
  quantity?: number | null;
  /** Unit price, when the quote prints one. Otherwise year one divided by quantity. */
  unitPrice?: number | null;
  /** Last day the quote is valid, YYYY-MM-DD. */
  expires?: string | null;
  /** The term total the quote prints, to check against the sum of its years. */
  printedTotal?: number | null;
  source?: string | null;
}

export interface CompareOptionsInput {
  /** The date the options are judged on (for stale quotes), YYYY-MM-DD. */
  asOf: string;
  baseline: DealBaseline;
  options: DealOption[];
  /** Yearly escalation rates, in percent, to compare each lock against. Defaults to rules.escalationRates. */
  escalations?: number[] | null;
}

export interface SerialComparison {
  escalation_percent: number;
  /** What the same years would cost renewing one year at a time from the baseline at this rate. */
  serial_total: number;
  /** serial_total minus the option's term total. Positive means the option is cheaper. */
  lock_saves: number;
}

export interface OptionResult {
  label: string;
  source: string | null;
  years: number[];
  term_years: number;
  term_total: number;
  avg_per_year: number;
  /** Year one minus the baseline annual. */
  delta_vs_baseline: number;
  delta_vs_baseline_percent: number | null;
  quantity: number | null;
  quantity_change: number | null;
  unit_price: number | null;
  unit_change_percent: number | null;
  /** Quantity fell and the unit price rose: the vendor re-rated to hold the total. */
  reduction_penalty: boolean;
  printed_total: number | null;
  /** null when no printed total was given. */
  printed_total_recomputes: boolean | null;
  /** Printed total minus the sum of the years. null when no printed total was given. */
  printed_total_difference: number | null;
  expires: string | null;
  /** The quote's validity date has passed: history, not an offer on the table. */
  stale: boolean;
  versus_serial: SerialComparison[];
  /** The yearly escalation at which renewing year by year costs the same as this option. Above it the lock wins. */
  break_even_escalation_percent: number | null;
  notes: string[];
}

export interface AnchorResult {
  /** The shorter option the anchor applies to. */
  option: string;
  /** The longer, cheaper-per-year option it is anchored on. */
  anchor_option: string;
  anchor_avg_per_year: number;
  /** The anchor's yearly rate over the shorter option's term: the ask. */
  ask_total: number;
  /** The shorter option's term total minus the ask. */
  saving: number;
  option_source: string | null;
  anchor_source: string | null;
}

export interface CompareOptionsResult {
  as_of: string;
  baseline: {
    label: string | null;
    annual: number;
    quantity: number | null;
    unit_price: number | null;
    source: string | null;
  };
  escalations: number[];
  options: OptionResult[];
  anchors: AnchorResult[];
  summary: string;
}

function serialYears(baseline: number, ratePercent: number, n: number): number[] {
  const out: number[] = [];
  for (let k = 1; k <= n; k++) out.push(roundMoney(baseline * (1 + ratePercent / 100) ** k));
  return out;
}

function breakEven(baseline: number, termTotal: number, n: number, rules: Rules): number | null {
  if (n < 2 || baseline <= 0) return null;
  // Unrounded serial cost minus the lock. It rises with the rate, so a halving search finds the root.
  const gap = (r: number) => {
    const q = 1 + r / 100;
    let sum = 0;
    for (let k = 1; k <= n; k++) sum += baseline * q ** k;
    return sum - termTotal;
  };
  let lo = rules.breakEvenLowPercent;
  let hi = rules.breakEvenHighPercent;
  if (gap(lo) > 0 || gap(hi) < 0) return null;
  for (let i = 0; i < rules.breakEvenIterations; i++) {
    const mid = (lo + hi) / 2;
    if (gap(mid) < 0) lo = mid;
    else hi = mid;
  }
  return roundPercent((lo + hi) / 2, rules);
}

function optionYears(option: DealOption): number[] {
  const hasYears = Array.isArray(option.years);
  const hasAnnual = option.annual != null || option.termYears != null;
  if (hasYears && hasAnnual) throw new Error(`option "${option.label}": give years, or annual with term_years, not both`);
  if (hasYears) {
    const years = option.years as number[];
    if (years.length === 0) throw new Error(`option "${option.label}": years cannot be empty`);
    return years.map((y, i) => roundMoney(requireMoney(y, `option "${option.label}" year ${i + 1}`)));
  }
  if (option.annual == null) throw new Error(`option "${option.label}": give years, or annual with term_years`);
  const annual = roundMoney(requireMoney(option.annual, `option "${option.label}" annual`));
  const n = requirePositiveInteger(option.termYears ?? 1, `option "${option.label}" term_years`);
  return Array.from({ length: n }, () => annual);
}

export function compareOptions(input: CompareOptionsInput, rules: Rules = DEFAULT_RULES): CompareOptionsResult {
  const asOf = parseDate(input.asOf, "as-of date");
  const baseAnnual = roundMoney(requireMoney(input.baseline?.annual, "baseline annual"));
  const baseQty = input.baseline.quantity == null ? null : requirePositive(input.baseline.quantity, "baseline quantity");
  const baseUnitRaw = baseQty === null ? null : baseAnnual / baseQty;
  const escalations = input.escalations ?? rules.escalationRates;
  for (const r of escalations) {
    if (typeof r !== "number" || !Number.isFinite(r) || r <= -100) throw new Error("escalation rates must be numbers above -100");
  }
  if (!Array.isArray(input.options) || input.options.length === 0) throw new Error("give at least one option");
  const labels = new Set<string>();
  for (const o of input.options) {
    if (!o.label?.trim()) throw new Error("every option needs a label");
    if (labels.has(o.label)) throw new Error(`option label "${o.label}" is used twice`);
    labels.add(o.label);
  }

  const results: OptionResult[] = input.options.map((o) => {
    const years = optionYears(o);
    const n = years.length;
    const termTotal = roundMoney(years.reduce((a, b) => a + b, 0));
    const first = years[0] as number;
    const qty = o.quantity == null ? null : requirePositive(o.quantity, `option "${o.label}" quantity`);
    const unitRaw = o.unitPrice != null ? requireMoney(o.unitPrice, `option "${o.label}" unit price`) : qty === null ? null : first / qty;
    const unitChange = unitRaw === null || baseUnitRaw === null || baseUnitRaw === 0 ? null : roundPercent((unitRaw / baseUnitRaw - 1) * 100, rules);
    const reductionPenalty =
      qty !== null && baseQty !== null && unitRaw !== null && baseUnitRaw !== null && qty < baseQty && unitRaw > baseUnitRaw + 1e-9;

    const printed = o.printedTotal == null ? null : roundMoney(requireMoney(o.printedTotal, `option "${o.label}" printed total`));
    const printedDiff = printed === null ? null : roundMoney(printed - termTotal);
    const recomputes = printedDiff === null ? null : Math.abs(printedDiff) <= rules.printedTotalToleranceDollars + 1e-9;

    const expires = o.expires == null ? null : parseDate(o.expires, `option "${o.label}" expiry`);
    const stale = expires !== null && daysBetween(asOf, expires) < 0;

    const delta = roundMoney(first - baseAnnual);
    const versusSerial = escalations.map((r) => {
      const serialTotal = roundMoney(serialYears(baseAnnual, r, n).reduce((a, b) => a + b, 0));
      return { escalation_percent: r, serial_total: serialTotal, lock_saves: roundMoney(serialTotal - termTotal) };
    });

    const notes: string[] = [];
    if (stale) notes.push(`Stale: the quote expired on ${formatDate(expires as Date)}. It is history, not an offer on the table.`);
    if (recomputes === false) {
      notes.push(`The printed total ${formatMoney(printed as number)} does not recompute: the years add up to ${formatMoney(termTotal)}.`);
    }
    if (reductionPenalty) {
      notes.push(
        `Reduction penalty: quantity falls from ${baseQty} to ${qty} while the unit price rises ${unitChange}%. ` +
          "Ask for the current unit rate on the lower quantity.",
      );
    }

    return {
      label: o.label,
      source: o.source?.trim() || null,
      years,
      term_years: n,
      term_total: termTotal,
      avg_per_year: roundMoney(termTotal / n),
      delta_vs_baseline: delta,
      delta_vs_baseline_percent: percentChange(baseAnnual, first, rules),
      quantity: qty,
      quantity_change: qty === null || baseQty === null ? null : qty - baseQty,
      unit_price: unitRaw === null ? null : roundMoney(unitRaw),
      unit_change_percent: unitChange,
      reduction_penalty: reductionPenalty,
      printed_total: printed,
      printed_total_recomputes: recomputes,
      printed_total_difference: printedDiff,
      expires: expires ? formatDate(expires) : null,
      stale,
      versus_serial: versusSerial,
      break_even_escalation_percent: breakEven(baseAnnual, termTotal, n, rules),
      notes,
    };
  });

  // Anchors: a live option with a longer term, the same quantity and a lower yearly rate sets the
  // ask for a shorter live option. The lowest such rate wins.
  const anchors: AnchorResult[] = [];
  const live = results.filter((r) => !r.stale);
  for (const short of live) {
    const candidates = live.filter(
      (long) => long.term_years > short.term_years && long.quantity === short.quantity && long.avg_per_year < short.avg_per_year,
    );
    if (candidates.length === 0) continue;
    const best = candidates.reduce((a, b) => (b.avg_per_year < a.avg_per_year ? b : a));
    const ask = roundMoney(best.avg_per_year * short.term_years);
    anchors.push({
      option: short.label,
      anchor_option: best.label,
      anchor_avg_per_year: best.avg_per_year,
      ask_total: ask,
      saving: roundMoney(short.term_total - ask),
      option_source: short.source,
      anchor_source: best.source,
    });
  }

  const lines = results.map((r) => {
    const term = r.term_years === 1 ? "1 year" : `${r.term_years} years, ${formatMoney(r.term_total)} total`;
    const flags = [
      r.stale ? "stale" : "",
      r.printed_total_recomputes === false ? "printed total off" : "",
      r.reduction_penalty ? "reduction penalty" : "",
    ]
      .filter(Boolean)
      .join(", ");
    return `${r.label}: ${formatMoney(r.years[0] as number)}/yr year one, ${formatDelta(r.delta_vs_baseline, r.delta_vs_baseline_percent)} versus baseline (${term})${flags ? `; ${flags}` : ""}.`;
  });
  for (const a of anchors) {
    lines.push(`Anchor: ${a.anchor_option}'s ${formatMoney(a.anchor_avg_per_year)}/yr on ${a.option}'s term is ${formatMoney(a.ask_total)}, ${formatMoney(a.saving)} under ${a.option}.`);
  }

  return {
    as_of: formatDate(asOf),
    baseline: {
      label: input.baseline.label?.trim() || null,
      annual: baseAnnual,
      quantity: baseQty,
      unit_price: baseUnitRaw === null ? null : roundMoney(baseUnitRaw),
      source: input.baseline.source?.trim() || null,
    },
    escalations: [...escalations],
    options: results,
    anchors,
    summary: lines.join(" "),
  };
}

// ---------- 2. stay where we are ----------

export interface StayTestInput {
  /** What the full configuration costs now (or is quoted at). */
  fullPrice: number;
  /** What the vendor quotes for the reduced configuration. */
  reducedPrice: number;
  /** Units being cut. */
  cutQuantity: number;
  /** Current unit rate. Give this or full_quantity. */
  unitPrice?: number | null;
  /** Units in the full configuration. Gives the unit rate as full price divided by full quantity. */
  fullQuantity?: number | null;
}

export interface StayTestResult {
  full_price: number;
  reduced_price: number;
  cut_quantity: number;
  full_quantity: number | null;
  unit_price: number;
  unit_price_basis: "given" | "full price / full quantity";
  /** The most the reduced configuration should cost: full price minus the cut units at the current rate. */
  max_reduced_price: number;
  pass: boolean;
  /** How far the reduced quote is above that ceiling. 0 when it passes. */
  overcharge: number;
  remaining_quantity: number | null;
  /** What each remaining unit costs under the reduced quote. */
  implied_unit_after_cut: number | null;
  implied_unit_change_percent: number | null;
  summary: string;
}

export function stayTest(input: StayTestInput, rules: Rules = DEFAULT_RULES): StayTestResult {
  const full = roundMoney(requireMoney(input.fullPrice, "full price"));
  const reduced = roundMoney(requireMoney(input.reducedPrice, "reduced price"));
  const cut = requirePositive(input.cutQuantity, "cut quantity");
  const fullQty = input.fullQuantity == null ? null : requirePositive(input.fullQuantity, "full quantity");
  if (fullQty !== null && cut >= fullQty) throw new Error("cut quantity must be less than the full quantity");
  let unitRaw: number;
  let basis: StayTestResult["unit_price_basis"];
  if (input.unitPrice != null) {
    unitRaw = requireMoney(input.unitPrice, "unit price");
    basis = "given";
  } else if (fullQty !== null) {
    unitRaw = full / fullQty;
    basis = "full price / full quantity";
  } else {
    throw new Error("give unit_price or full_quantity");
  }

  const maxReduced = roundMoney(full - cut * unitRaw);
  const overcharge = roundMoney(Math.max(0, reduced - maxReduced));
  const pass = overcharge === 0;
  const remaining = fullQty === null ? null : fullQty - cut;
  const impliedRaw = remaining === null ? null : reduced / remaining;
  const impliedChange = impliedRaw === null || unitRaw === 0 ? null : roundPercent((impliedRaw / unitRaw - 1) * 100, rules);

  const unitText = formatMoney(unitRaw);
  const summary = pass
    ? `Pass. Cutting ${cut} units at ${unitText} each allows up to ${formatMoney(maxReduced)}, and the reduced quote is ${formatMoney(reduced)}.`
    : `Fail by ${formatMoney(overcharge)}. Cutting ${cut} units at ${unitText} each should bring the price to ${formatMoney(maxReduced)} or less; ` +
      `the reduced quote is ${formatMoney(reduced)}` +
      (impliedRaw === null ? "." : `, which is ${formatMoney(impliedRaw)} per remaining unit (${impliedChange! > 0 ? "+" : ""}${impliedChange}%).`);

  return {
    full_price: full,
    reduced_price: reduced,
    cut_quantity: cut,
    full_quantity: fullQty,
    unit_price: roundMoney(unitRaw),
    unit_price_basis: basis,
    max_reduced_price: maxReduced,
    pass,
    overcharge,
    remaining_quantity: remaining,
    implied_unit_after_cut: impliedRaw === null ? null : roundMoney(impliedRaw),
    implied_unit_change_percent: impliedChange,
    summary,
  };
}

// ---------- 3. not-to-exceed sizing ----------

export interface NteBlock {
  label: string;
  quantity: number;
  unitPrice: number;
  /** How many periods (months, quarters, years) the block runs. Defaults to 1. */
  periods?: number | null;
}

export interface NteScenario {
  name: string;
  blocks: NteBlock[];
}

export interface NteSizingInput {
  /** The proposed not-to-exceed ceiling. */
  nte: number;
  /** Spend already committed for the period. */
  baseline: number;
  /** A fixed allowance on top of the baseline (for example true-ups or price moves). Defaults to 0. */
  allowance?: number | null;
  scenarios: NteScenario[];
}

export interface NteSizingResult {
  nte: number;
  baseline: number;
  allowance: number;
  /** Baseline plus allowance. */
  fixed: number;
  fixed_headroom: number;
  scenarios: {
    name: string;
    blocks: { label: string; quantity: number; unit_price: number; periods: number; amount: number }[];
    blocks_total: number;
    total: number;
    /** Ceiling minus total. Negative means the scenario breaks the ceiling. */
    headroom: number;
    over_ceiling: boolean;
  }[];
  largest_scenario: string | null;
  largest_total: number;
  /** Scenarios that would need a change order. */
  over_ceiling: string[];
  summary: string;
}

export function nteSizing(input: NteSizingInput): NteSizingResult {
  const nte = roundMoney(requireMoney(input.nte, "not-to-exceed ceiling"));
  const baseline = roundMoney(requireMoney(input.baseline, "baseline"));
  const allowance = roundMoney(requireMoney(input.allowance ?? 0, "allowance"));
  const fixed = roundMoney(baseline + allowance);
  if (!Array.isArray(input.scenarios)) throw new Error("scenarios must be a list");
  const names = new Set<string>();
  const scenarios = input.scenarios.map((s) => {
    if (!s.name?.trim()) throw new Error("every scenario needs a name");
    if (names.has(s.name)) throw new Error(`scenario name "${s.name}" is used twice`);
    names.add(s.name);
    const blocks = (s.blocks ?? []).map((b) => {
      const quantity = requireMoney(b.quantity, `"${s.name}" block "${b.label}" quantity`);
      const unit = requireMoney(b.unitPrice, `"${s.name}" block "${b.label}" unit price`);
      const periods = requireMoney(b.periods ?? 1, `"${s.name}" block "${b.label}" periods`);
      return { label: b.label, quantity, unit_price: unit, periods, amount: roundMoney(quantity * unit * periods) };
    });
    const blocksTotal = roundMoney(blocks.reduce((a, b) => a + b.amount, 0));
    const total = roundMoney(fixed + blocksTotal);
    const headroom = roundMoney(nte - total);
    return { name: s.name, blocks, blocks_total: blocksTotal, total, headroom, over_ceiling: headroom < 0 };
  });

  const largest = scenarios.reduce<(typeof scenarios)[number] | null>((a, b) => (a === null || b.total > a.total ? b : a), null);
  const over = scenarios.filter((s) => s.over_ceiling).map((s) => s.name);
  const parts = scenarios.map(
    (s) => `${s.name} ${formatMoney(s.total)} (${s.over_ceiling ? `${formatMoney(-s.headroom)} over` : `${formatMoney(s.headroom)} headroom`})`,
  );
  const summary =
    `Fixed spend ${formatMoney(fixed)} against a ceiling of ${formatMoney(nte)}.` +
    (parts.length ? ` ${parts.join("; ")}.` : "") +
    (over.length ? ` Over the ceiling, so a change order: ${over.join(", ")}.` : parts.length ? " Every scenario fits." : "");

  return {
    nte,
    baseline,
    allowance,
    fixed,
    fixed_headroom: roundMoney(nte - fixed),
    scenarios,
    largest_scenario: largest?.name ?? null,
    largest_total: largest?.total ?? fixed,
    over_ceiling: over,
    summary,
  };
}

// ---------- 4. proration check ----------

export const PRORATION_CONVENTIONS = [
  "daily_365",
  "daily_actual_year",
  "months_plus_days",
  "whole_months_up",
  "whole_months_down",
] as const;
export type ProrationConvention = (typeof PRORATION_CONVENTIONS)[number];

export interface ProrationInput {
  /** The annual fee. */
  annual: number;
  /** First day billed, YYYY-MM-DD. */
  startDate: string;
  /** Last day billed, YYYY-MM-DD. This day counts. */
  endDate: string;
  /** The amount on the invoice, to match against each convention. */
  checkAmount?: number | null;
}

export interface ProrationResult {
  annual: number;
  monthly: number;
  start_date: string;
  end_date: string;
  /** Days billed, counting both ends. */
  days: number;
  /** Days in the twelve months that start on the start date (366 when they hold a 29 February). */
  year_length_days: number;
  whole_months: number;
  remainder_days: number;
  remainder_month_length: number;
  conventions: { convention: ProrationConvention; label: string; amount: number }[];
  check_amount: number | null;
  /** Conventions within the match tolerance of the invoice. */
  matches: ProrationConvention[];
  /** When nothing matches: what the invoice implies. null otherwise. */
  back_solve: { implied_days: number; implied_start_date: string; implied_months: number } | null;
  summary: string;
}

const PRORATION_LABELS: Record<ProrationConvention, string> = {
  daily_365: "daily over 365 days",
  daily_actual_year: "daily over the actual year length",
  months_plus_days: "whole months plus remaining days over that month's length",
  whole_months_up: "whole months, rounded up",
  whole_months_down: "whole months, rounded down",
};

export function prorationCheck(input: ProrationInput, rules: Rules = DEFAULT_RULES): ProrationResult {
  const annual = roundMoney(requirePositive(input.annual, "annual fee"));
  const start = parseDate(input.startDate, "start date");
  const end = parseDate(input.endDate, "end date");
  if (daysBetween(start, end) < 0) throw new Error("end date cannot be before start date");
  const check = input.checkAmount == null ? null : roundMoney(requireMoney(input.checkAmount, "check amount"));

  const days = daysBetween(start, end) + 1;
  const yearLength = daysBetween(start, addMonths(start, 12));
  let months = 0;
  while (daysBetween(addDays(addMonths(start, months + 1), -1), end) >= 0) months++;
  const remainderStart = addMonths(start, months);
  const remainder = daysBetween(remainderStart, end) + 1;
  const remainderMonthLength = daysBetween(remainderStart, addMonths(start, months + 1));

  const amounts: Record<ProrationConvention, number> = {
    daily_365: roundMoney((annual * days) / 365),
    daily_actual_year: roundMoney((annual * days) / yearLength),
    months_plus_days: roundMoney((annual * (months + remainder / remainderMonthLength)) / 12),
    whole_months_up: roundMoney((annual * (months + (remainder > 0 ? 1 : 0))) / 12),
    whole_months_down: roundMoney((annual * months) / 12),
  };
  const conventions = PRORATION_CONVENTIONS.map((c) => ({ convention: c, label: PRORATION_LABELS[c], amount: amounts[c] }));
  const matches =
    check === null
      ? []
      : PRORATION_CONVENTIONS.filter((c) => Math.abs(amounts[c] - check) <= rules.prorationMatchToleranceDollars + 1e-9);

  let backSolve: ProrationResult["back_solve"] = null;
  if (check !== null && matches.length === 0) {
    const impliedDays = (check / annual) * 365;
    backSolve = {
      implied_days: roundPercent(impliedDays, rules),
      implied_start_date: formatDate(addDays(end, -(Math.round(impliedDays) - 1))),
      implied_months: roundPercent(check / (annual / 12), rules),
    };
  }

  let summary = `${days} days from ${formatDate(start)} to ${formatDate(end)} at ${formatMoney(annual)}/yr: ` +
    conventions.map((c) => `${formatMoney(c.amount)} ${c.label}`).join("; ") + ".";
  if (check !== null) {
    summary += matches.length
      ? ` The invoice ${formatMoney(check)} matches ${matches.map((m) => PRORATION_LABELS[m]).join(" and ")}.`
      : ` The invoice ${formatMoney(check)} matches no convention. It implies ${backSolve!.implied_days} days at 365 a year, ` +
        `which would start on ${backSolve!.implied_start_date}, or ${backSolve!.implied_months} months.`;
  }

  return {
    annual,
    monthly: roundMoney(annual / 12),
    start_date: formatDate(start),
    end_date: formatDate(end),
    days,
    year_length_days: yearLength,
    whole_months: months,
    remainder_days: remainder,
    remainder_month_length: remainderMonthLength,
    conventions,
    check_amount: check,
    matches,
    back_solve: backSolve,
    summary,
  };
}

// ---------- 5. escalation schedule ----------

export interface EscalationInput {
  /** Year one price. */
  base: number;
  /** One yearly rate, in percent, used with years. */
  rate?: number | null;
  /** Number of years, used with rate. */
  years?: number | null;
  /** A rate for each year after the first, in percent. Gives one more year than it has rates. */
  rates?: number[] | null;
}

export interface EscalationResult {
  base: number;
  years: { year: number; step_percent: number | null; amount: number; change: number }[];
  term_total: number;
  summary: string;
}

export function escalationSchedule(input: EscalationInput): EscalationResult {
  const base = roundMoney(requireMoney(input.base, "base price"));
  let steps: number[];
  if (input.rates != null) {
    if (input.rate != null || input.years != null) throw new Error("give rates, or rate with years, not both");
    steps = input.rates;
  } else {
    if (input.rate == null || input.years == null) throw new Error("give rates, or rate with years");
    const n = requirePositiveInteger(input.years, "years");
    steps = Array.from({ length: n - 1 }, () => input.rate as number);
  }
  for (const s of steps) {
    if (typeof s !== "number" || !Number.isFinite(s) || s <= -100) throw new Error("rates must be numbers above -100");
  }

  // Each year is the prior year's rounded price times the step, as a vendor would invoice it.
  const years: EscalationResult["years"] = [{ year: 1, step_percent: null, amount: base, change: 0 }];
  let prior = base;
  steps.forEach((step, i) => {
    const amount = roundMoney(prior * (1 + step / 100));
    years.push({ year: i + 2, step_percent: step, amount, change: roundMoney(amount - prior) });
    prior = amount;
  });
  const total = roundMoney(years.reduce((a, y) => a + y.amount, 0));
  return {
    base,
    years,
    term_total: total,
    summary: `${years.length} year(s): ${years.map((y) => formatMoney(y.amount)).join(", ")}; ${formatMoney(total)} total.`,
  };
}

// ---------- 6. savings ----------

export interface SavingsInput {
  /** What was paid for the prior comparable year. */
  baseline: number;
  /** The agreed annual price. */
  final: number;
  /** The vendor's opening ask (first quote), if there was one. */
  quoted?: number | null;
  /** Years in the agreed term. Defaults to 1. */
  termYears?: number | null;
  /** The day the new price takes effect, YYYY-MM-DD. Needed for the fiscal-year split. */
  effectiveDate?: string | null;
  /** Month the fiscal year starts in. Defaults to the value in rules.ts. */
  fiscalYearStartMonth?: number | null;
}

export interface SavingsResult {
  baseline: number;
  final: number;
  quoted: number | null;
  term_years: number;
  /** Reduced spend against the prior comparable year: max(0, baseline minus final). */
  hard_savings_annual: number;
  /** Spend avoided above the baseline: max(0, quoted minus the larger of final and baseline). */
  cost_avoidance_annual: number;
  total_annual: number;
  hard_savings_lifetime: number;
  cost_avoidance_lifetime: number;
  total_lifetime: number;
  /** Final minus baseline. Positive means the price went up, and is reported as an increase. */
  change_vs_baseline: number;
  change_vs_baseline_percent: number | null;
  direction: "increase" | "decrease" | "flat";
  effective_date: string | null;
  fiscal_year_start_month: number;
  fiscal_quarter: 1 | 2 | 3 | 4 | null;
  share_in_effective_year: number | null;
  /** One year's savings split between the fiscal year it takes effect and the next. null without an effective date. */
  fiscal_year_split: { fiscal_year: number; label: string; amount: number }[] | null;
  summary: string;
}

export function savingsSummary(input: SavingsInput, rules: Rules = DEFAULT_RULES): SavingsResult {
  const baseline = roundMoney(requireMoney(input.baseline, "baseline"));
  const final = roundMoney(requireMoney(input.final, "final price"));
  const quoted = input.quoted == null ? null : roundMoney(requireMoney(input.quoted, "quoted price"));
  const termYears = requirePositiveInteger(input.termYears ?? 1, "term years");
  const startMonth = checkStartMonth(input.fiscalYearStartMonth ?? rules.fiscalYearStartMonth);

  const hard = roundMoney(Math.max(0, baseline - final));
  const avoidance = quoted === null ? 0 : roundMoney(Math.max(0, quoted - Math.max(final, baseline)));
  const total = roundMoney(hard + avoidance);
  const change = roundMoney(final - baseline);
  const changePercent = percentChange(baseline, final, rules);
  const direction = change > 0 ? "increase" : change < 0 ? "decrease" : "flat";

  let quarter: SavingsResult["fiscal_quarter"] = null;
  let share: number | null = null;
  let split: SavingsResult["fiscal_year_split"] = null;
  let effective: string | null = null;
  if (input.effectiveDate != null) {
    const date = parseDate(input.effectiveDate, "effective date");
    effective = formatDate(date);
    quarter = fiscalQuarterOf(date, startMonth);
    share = rules.savingsQuarterShares[quarter - 1] as number;
    const thisYear = fiscalYearOf(date, startMonth, rules);
    const nextYear = fiscalYearOf(addMonths(date, 12), startMonth, rules);
    const first = roundMoney(total * share);
    split = [
      { ...thisYear, amount: first },
      { ...nextYear, amount: roundMoney(total - first) },
    ];
  }

  const changeText =
    direction === "flat"
      ? "The final price equals the baseline."
      : `Final versus baseline: ${formatDelta(change, changePercent)}${direction === "increase" ? ", an increase" : ""}.`;
  let summary =
    `Hard savings ${formatMoney(hard)}/yr, cost avoidance ${formatMoney(avoidance)}/yr, ${formatMoney(total)}/yr in all; ` +
    `${formatMoney(roundMoney(total * termYears))} over ${termYears} year(s). ${changeText}`;
  if (split) {
    summary += ` Effective in fiscal Q${quarter}, so ${split.map((s) => `${s.label} ${formatMoney(s.amount)}`).join(", ")}.`;
  }

  return {
    baseline,
    final,
    quoted,
    term_years: termYears,
    hard_savings_annual: hard,
    cost_avoidance_annual: avoidance,
    total_annual: total,
    hard_savings_lifetime: roundMoney(hard * termYears),
    cost_avoidance_lifetime: roundMoney(avoidance * termYears),
    total_lifetime: roundMoney(total * termYears),
    change_vs_baseline: change,
    change_vs_baseline_percent: changePercent,
    direction,
    effective_date: effective,
    fiscal_year_start_month: startMonth,
    fiscal_quarter: quarter,
    share_in_effective_year: share,
    fiscal_year_split: split,
    summary,
  };
}
