/**
 * Business rules for the renewal math.
 *
 * Every calculation in math.ts takes a Rules object. Change a value here (or
 * pass your own Rules object to a function) to change how the math behaves.
 * Nothing else in the code base needs to change.
 */
export interface Rules {
  /**
   * Which date the notice period is counted back from.
   * "term_end": deadline = term end date minus the notice days.
   * "day_after_term_end": deadline = (term end date + 1 day) minus the notice
   * days. Use this if the contract counts back from the renewal date.
   */
  noticeCountsFrom: "term_end" | "day_after_term_end";

  /** Extra calendar days of safety taken off the deadline. 0 means none. */
  noticeSafetyBufferDays: number;

  /** Days of the week that are not business days. 0 = Sunday, 6 = Saturday. */
  weekendDays: number[];

  /** Extra non-business days as YYYY-MM-DD strings (public holidays etc). */
  holidays: string[];

  /**
   * Price charged for each over-deployed unit, as a multiple of the contract
   * unit price. 1 means true-ups are charged at the contract unit price.
   */
  trueUpPriceMultiplier: number;

  /** Decimal places used when percentages are reported. */
  percentDecimals: number;
}

export const DEFAULT_RULES: Rules = {
  noticeCountsFrom: "term_end",
  noticeSafetyBufferDays: 0,
  weekendDays: [0, 6],
  holidays: [],
  trueUpPriceMultiplier: 1,
  percentDecimals: 2,
};
