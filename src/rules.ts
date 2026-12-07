/**
 * Business rules for SAM Ask.
 *
 * Every calculation in math.ts and judgement.ts takes a Rules object. Change a value here (or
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

  // ----- date_status -----

  /** A future date this many days away or closer is "soon". */
  soonWithinDays: number;

  /** A future date this many days away or closer (but not "soon") is "upcoming". */
  upcomingWithinDays: number;

  // ----- fiscal_year_split -----

  /** Month the fiscal year starts in. 1 = January, 7 = July. */
  fiscalYearStartMonth: number;

  /**
   * How a fiscal year is named. "end_year": the year starting July 2026 is
   * FY27. "start_year": the same year is FY26.
   */
  fiscalYearNamedFor: "end_year" | "start_year";

  // ----- price_change -----

  /** Gaps, in years, that two annual prices may be compared over. */
  priceChangeYears: number[];

  /**
   * When the two prices come from different kinds of source, an increase
   * above this percent is flagged "check scope" and left out of totals.
   */
  checkScopeIncreaseOverPercent: number;

  /**
   * Same, for decreases: a drop of more than this fraction of the earlier
   * price is flagged. 2 / 3 means "below minus two thirds".
   */
  checkScopeDecreaseOverFraction: number;

  // ----- deadline_state -----

  /** Which situations mark a deadline as Done. Set one to false to switch it off. */
  deadlineDoneWhen: {
    /** A PO is issued, or the decision is not to renew. */
    renewalDecided: boolean;
    /** The deadline came from an unsigned quote and its date has passed. */
    unsignedQuotePassed: boolean;
    /** The deadline is a quote expiry that has lapsed. */
    quoteExpiryLapsed: boolean;
    /** The current term already runs past the deadline. */
    termRunsPast: boolean;
  };

  // ----- deal math (deals.ts) -----

  /** Yearly escalation rates, in percent, that a multi-year lock is compared against. */
  escalationRates: number[];

  /** A printed total within this many dollars of the sum of its years counts as recomputing. */
  printedTotalToleranceDollars: number;

  /** An invoice within this many dollars of a proration convention counts as matching it. */
  prorationMatchToleranceDollars: number;

  /** The band, in percent, searched for the break-even escalation rate, and how many halvings. */
  breakEvenLowPercent: number;
  breakEvenHighPercent: number;
  breakEvenIterations: number;

  /**
   * Share of a year's savings that lands in the fiscal year the deal takes effect, by the fiscal
   * quarter of the effective date (Q1 to Q4). The rest lands in the next fiscal year.
   */
  savingsQuarterShares: [number, number, number, number];
}

export const DEFAULT_RULES: Rules = {
  noticeCountsFrom: "term_end",
  noticeSafetyBufferDays: 0,
  weekendDays: [0, 6],
  holidays: [],
  trueUpPriceMultiplier: 1,
  percentDecimals: 2,
  soonWithinDays: 30,
  upcomingWithinDays: 90,
  fiscalYearStartMonth: 7,
  fiscalYearNamedFor: "end_year",
  priceChangeYears: [1, 3, 5],
  checkScopeIncreaseOverPercent: 200,
  checkScopeDecreaseOverFraction: 2 / 3,
  deadlineDoneWhen: {
    renewalDecided: true,
    unsignedQuotePassed: true,
    quoteExpiryLapsed: true,
    termRunsPast: true,
  },
  escalationRates: [2, 3, 5],
  printedTotalToleranceDollars: 0.5,
  prorationMatchToleranceDollars: 0.05,
  breakEvenLowPercent: -50,
  breakEvenHighPercent: 100,
  breakEvenIterations: 80,
  savingsQuarterShares: [1, 0.75, 0.5, 0.25],
};
