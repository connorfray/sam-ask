import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dateStatus, deadlineState, fiscalYearSplit, priceChange } from "../src/judgement.ts";
import { DEFAULT_RULES, type Rules } from "../src/rules.ts";

const TODAY = "2027-01-15";

describe("date_status", () => {
  const status = (date: string, asOf?: string | null, recordOpen?: boolean) =>
    dateStatus({ date, today: TODAY, asOf, recordOpen });

  test("future dates: soon within 30 days, upcoming within 90, later beyond", () => {
    assert.equal(status("2027-01-16").status, "soon");
    assert.equal(status("2027-02-14").days_from_today, 30);
    assert.equal(status("2027-02-14").status, "soon");
    assert.equal(status("2027-02-15").status, "upcoming");
    assert.equal(status("2027-04-15").days_from_today, 90);
    assert.equal(status("2027-04-15").status, "upcoming");
    assert.equal(status("2027-04-16").status, "later");
  });

  test("today counts as soon, not as passed", () => {
    const r = status(TODAY);
    assert.equal(r.status, "soon");
    assert.equal(r.is_past, false);
    assert.equal(r.days_from_today, 0);
  });

  test("passed after the as-of date: outcome unknown, so passed, confirm", () => {
    const r = status("2027-01-10", "2027-01-05");
    assert.equal(r.status, "passed_confirm");
    assert.equal(r.label, "passed, confirm");
    assert.equal(r.days_from_today, -5);
    assert.equal(r.days_from_as_of, 5);
    assert.equal(r.overdue_signal, false);
  });

  test("passed on the as-of date itself is still passed, confirm", () => {
    assert.equal(status("2027-01-05", "2027-01-05").status, "passed_confirm");
  });

  test("already past at the as-of date and still open: the real overdue signal", () => {
    const r = status("2026-12-20", "2027-01-05");
    assert.equal(r.status, "past_at_last_update");
    assert.equal(r.label, "past at last update");
    assert.equal(r.days_from_as_of, -16);
    assert.equal(r.overdue_signal, true);
  });

  test("one day before the as-of date is enough", () => {
    assert.equal(status("2027-01-04", "2027-01-05").status, "past_at_last_update");
  });

  test("already past at the as-of date but the record is closed: nothing to chase", () => {
    const r = status("2026-12-20", "2027-01-05", false);
    assert.equal(r.status, "past_record_closed");
    assert.equal(r.overdue_signal, false);
  });

  test("no as-of date: every past date is passed, confirm", () => {
    for (const asOf of [undefined, null]) {
      const r = status("2025-06-30", asOf);
      assert.equal(r.status, "passed_confirm");
      assert.equal(r.as_of, null);
      assert.equal(r.days_from_as_of, null);
    }
  });

  test("the as-of date does not change the status of a future date", () => {
    assert.equal(status("2027-02-01", "2026-06-01").status, "soon");
  });

  test("an as-of date in the future is rejected", () => {
    assert.throws(() => status("2027-01-10", "2027-01-16"), /cannot be after today/);
  });

  test("bad dates are rejected", () => {
    assert.throws(() => status("2027-02-30"), /not a real calendar date/);
    assert.throws(() => status("2027-01-10", "last week"), /YYYY-MM-DD/);
  });

  test("rules: the soon and upcoming windows can be changed", () => {
    const rules: Rules = { ...DEFAULT_RULES, soonWithinDays: 7, upcomingWithinDays: 14 };
    assert.equal(dateStatus({ date: "2027-01-22", today: TODAY }, rules).status, "soon");
    assert.equal(dateStatus({ date: "2027-01-23", today: TODAY }, rules).status, "upcoming");
    assert.equal(dateStatus({ date: "2027-01-30", today: TODAY }, rules).status, "later");
  });
});

describe("fiscal_year_split", () => {
  const split = (startDate: string, endDate: string, totalCost: number, fiscalYearStartMonth?: number, rules?: Rules) =>
    fiscalYearSplit({ startDate, endDate, totalCost, fiscalYearStartMonth }, rules);

  test("a term that matches one July to June fiscal year", () => {
    const r = split("2026-07-01", "2027-06-30", 120000);
    assert.equal(r.total_days, 365);
    assert.equal(r.portions.length, 1);
    assert.equal(r.portions[0]?.label, "FY27");
    assert.equal(r.portions[0]?.fiscal_year, 2027);
    assert.equal(r.portions[0]?.fiscal_year_start, "2026-07-01");
    assert.equal(r.portions[0]?.fiscal_year_end, "2027-06-30");
    assert.equal(r.portions[0]?.amount, 120000);
    assert.equal(r.portions[0]?.share_percent, 100);
  });

  test("a calendar-year term splits across two fiscal years by days", () => {
    const r = split("2027-01-01", "2027-12-31", 36500);
    assert.deepEqual(
      r.portions.map((p) => [p.label, p.period_start, p.period_end, p.days, p.amount]),
      [
        ["FY27", "2027-01-01", "2027-06-30", 181, 18100],
        ["FY28", "2027-07-01", "2027-12-31", 184, 18400],
      ],
    );
  });

  test("a leap year adds a day to the first half", () => {
    const r = split("2028-01-01", "2028-12-31", 36600);
    assert.equal(r.total_days, 366);
    assert.deepEqual(r.portions.map((p) => [p.label, p.days, p.amount]), [
      ["FY28", 182, 18200],
      ["FY29", 184, 18400],
    ]);
  });

  test("a three-year term touches four fiscal years", () => {
    const r = split("2026-10-01", "2029-09-30", 109600);
    assert.equal(r.total_days, 1096);
    assert.deepEqual(r.portions.map((p) => [p.label, p.days, p.amount]), [
      ["FY27", 273, 27300],
      ["FY28", 366, 36600],
      ["FY29", 365, 36500],
      ["FY30", 92, 9200],
    ]);
  });

  test("both the start date and the end date count", () => {
    const oneDay = split("2027-06-30", "2027-06-30", 500);
    assert.equal(oneDay.total_days, 1);
    assert.equal(oneDay.portions[0]?.amount, 500);
    const twoDays = split("2027-06-30", "2027-07-01", 500);
    assert.equal(twoDays.total_days, 2);
    assert.deepEqual(twoDays.portions.map((p) => [p.label, p.days, p.amount]), [
      ["FY27", 1, 250],
      ["FY28", 1, 250],
    ]);
  });

  test("portions always add up to the total, even when cents do not divide evenly", () => {
    const r = split("2027-06-29", "2027-07-01", 100);
    assert.deepEqual(r.portions.map((p) => p.amount), [66.67, 33.33]);
    const odd = split("2026-04-16", "2027-04-15", 65610);
    assert.deepEqual(odd.portions.map((p) => [p.label, p.days, p.amount]), [
      ["FY26", 76, 13661.26],
      ["FY27", 289, 51948.74],
    ]);
    for (const result of [r, odd, split("2025-11-17", "2030-02-03", 987654.32)]) {
      const sum = result.portions.reduce((total, p) => total + Math.round(p.amount * 100), 0);
      assert.equal(sum, Math.round(result.total_cost * 100));
      assert.equal(result.portions.reduce((total, p) => total + p.days, 0), result.total_days);
    }
  });

  test("a different fiscal year start month", () => {
    const calendar = split("2026-07-01", "2027-06-30", 36500, 1);
    assert.deepEqual(calendar.portions.map((p) => [p.label, p.days, p.amount]), [
      ["FY26", 184, 18400],
      ["FY27", 181, 18100],
    ]);
    const october = split("2026-07-01", "2027-06-30", 36500, 10);
    assert.deepEqual(october.portions.map((p) => [p.label, p.period_end, p.days]), [
      ["FY26", "2026-09-30", 92],
      ["FY27", "2027-06-30", 273],
    ]);
  });

  test("rules: default start month and naming by start year", () => {
    const rules: Rules = { ...DEFAULT_RULES, fiscalYearStartMonth: 4, fiscalYearNamedFor: "start_year" };
    const r = split("2026-04-01", "2027-03-31", 1000, undefined, rules);
    assert.equal(r.fiscal_year_start_month, 4);
    assert.equal(r.portions.length, 1);
    assert.equal(r.portions[0]?.label, "FY26");
  });

  test("zero cost splits to zeros", () => {
    assert.deepEqual(split("2027-01-01", "2027-12-31", 0).portions.map((p) => p.amount), [0, 0]);
  });

  test("bad inputs are rejected", () => {
    assert.throws(() => split("2027-07-01", "2027-06-30", 100), /end date cannot be before start date/);
    assert.throws(() => split("2027-01-01", "2027-12-31", -1), /negative/);
    assert.throws(() => split("2027-01-01", "2027-12-31", 100, 13), /1 to 12/);
    assert.throws(() => split("2027-01-01", "2027-12-31", 100, 6.5), /1 to 12/);
    assert.throws(() => split("2027-02-29", "2027-12-31", 100), /not a real calendar date/);
  });
});

describe("price_change", () => {
  test("a plain one-year increase", () => {
    const r = priceChange({ previousAnnual: 100000, currentAnnual: 105000 });
    assert.equal(r.years_apart, 1);
    assert.equal(r.change_amount, 5000);
    assert.equal(r.change_percent, 5);
    assert.equal(r.annualized_percent, 5);
    assert.equal(r.direction, "increase");
    assert.equal(r.flag, "ok");
    assert.equal(r.include_in_totals, true);
    assert.equal(r.sources_differ, null);
  });

  test("three and five years apart give a yearly rate", () => {
    const three = priceChange({ previousAnnual: 100000, currentAnnual: 133100, yearsApart: 3 });
    assert.equal(three.change_percent, 33.1);
    assert.equal(three.annualized_percent, 10);
    const five = priceChange({ previousAnnual: 100000, currentAnnual: 80000, yearsApart: 5 });
    assert.equal(five.change_percent, -20);
    assert.equal(five.annualized_percent, -4.36);
    assert.equal(five.direction, "decrease");
  });

  test("only 1, 3 or 5 years are allowed", () => {
    assert.throws(() => priceChange({ previousAnnual: 1, currentAnnual: 2, yearsApart: 2 }), /one of 1, 3, 5/);
  });

  test("different source kinds and over +200 percent: check scope, left out of totals", () => {
    const r = priceChange({
      previousAnnual: 10000,
      currentAnnual: 35000,
      previousSourceKind: "invoice",
      currentSourceKind: "quote",
    });
    assert.equal(r.change_percent, 250);
    assert.equal(r.sources_differ, true);
    assert.equal(r.flag, "check scope");
    assert.equal(r.include_in_totals, false);
    assert.match(r.summary, /seats, modules or term/);
  });

  test("exactly +200 percent is not flagged, one cent more is", () => {
    const kinds = { previousSourceKind: "tracker", currentSourceKind: "contract" };
    assert.equal(priceChange({ previousAnnual: 10000, currentAnnual: 30000, ...kinds }).flag, "ok");
    assert.equal(priceChange({ previousAnnual: 10000, currentAnnual: 30000.01, ...kinds }).flag, "check scope");
  });

  test("different source kinds and a drop of more than two thirds: check scope", () => {
    const kinds = { previousSourceKind: "contract", currentSourceKind: "invoice" };
    assert.equal(priceChange({ previousAnnual: 30000, currentAnnual: 10000, ...kinds }).flag, "ok");
    const r = priceChange({ previousAnnual: 30000, currentAnnual: 9999.99, ...kinds });
    assert.equal(r.flag, "check scope");
    assert.equal(r.include_in_totals, false);
    assert.equal(priceChange({ previousAnnual: 30000, currentAnnual: 0, ...kinds }).flag, "check scope");
  });

  test("the same kind of source is never flagged, however big the change", () => {
    const r = priceChange({
      previousAnnual: 10000,
      currentAnnual: 90000,
      previousSourceKind: "Invoice",
      currentSourceKind: " invoice ",
    });
    assert.equal(r.sources_differ, false);
    assert.equal(r.flag, "ok");
    assert.equal(r.include_in_totals, true);
  });

  test("unknown source kinds are not flagged, but a big change is called out", () => {
    const r = priceChange({ previousAnnual: 10000, currentAnnual: 90000, currentSourceKind: "quote" });
    assert.equal(r.sources_differ, null);
    assert.equal(r.flag, "ok");
    assert.match(r.summary, /source kinds were not given/);
  });

  test("a modest change across different sources is fine", () => {
    const r = priceChange({
      previousAnnual: 50000,
      currentAnnual: 54000,
      previousSourceKind: "invoice",
      currentSourceKind: "quote",
    });
    assert.equal(r.flag, "ok");
    assert.equal(r.change_percent, 8);
  });

  test("a zero previous price has no percent", () => {
    const same = priceChange({ previousAnnual: 0, currentAnnual: 500 });
    assert.equal(same.change_percent, null);
    assert.equal(same.annualized_percent, null);
    assert.equal(same.change_amount, 500);
    assert.equal(same.flag, "ok");
    const mixed = priceChange({
      previousAnnual: 0,
      currentAnnual: 500,
      previousSourceKind: "tracker",
      currentSourceKind: "quote",
    });
    assert.equal(mixed.flag, "check scope");
  });

  test("no change is flat", () => {
    const r = priceChange({ previousAnnual: 42000, currentAnnual: 42000, previousSourceKind: "a", currentSourceKind: "b" });
    assert.equal(r.direction, "flat");
    assert.equal(r.change_percent, 0);
    assert.equal(r.flag, "ok");
  });

  test("rules: the thresholds can be changed", () => {
    const rules: Rules = { ...DEFAULT_RULES, checkScopeIncreaseOverPercent: 50, checkScopeDecreaseOverFraction: 0.25 };
    const kinds = { previousSourceKind: "invoice", currentSourceKind: "quote" };
    assert.equal(priceChange({ previousAnnual: 100, currentAnnual: 151, ...kinds }, rules).flag, "check scope");
    assert.equal(priceChange({ previousAnnual: 100, currentAnnual: 74, ...kinds }, rules).flag, "check scope");
    assert.equal(priceChange({ previousAnnual: 100, currentAnnual: 120, ...kinds }, rules).flag, "ok");
  });

  test("bad inputs are rejected", () => {
    assert.throws(() => priceChange({ previousAnnual: -1, currentAnnual: 2 }), /negative/);
    assert.throws(() => priceChange({ previousAnnual: 1, currentAnnual: Number.NaN }), /must be a number/);
  });
});

describe("deadline_state", () => {
  const base = { deadlineDate: "2027-01-10", today: TODAY } as const;

  test("PO issued: done", () => {
    const r = deadlineState({ ...base, deadlineDate: "2027-03-01", poIssued: true });
    assert.equal(r.state, "done");
    assert.equal(r.reason, "po_issued");
  });

  test("not renewing: done", () => {
    const r = deadlineState({ ...base, deadlineDate: "2027-03-01", notRenewing: true });
    assert.equal(r.state, "done");
    assert.equal(r.reason, "not_renewing");
  });

  test("unsigned quote whose date has passed: done", () => {
    const r = deadlineState({ ...base, sourceKind: "unsigned_quote" });
    assert.equal(r.state, "done");
    assert.equal(r.reason, "unsigned_quote_date_passed");
  });

  test("unsigned quote whose date is still ahead, or is today: open", () => {
    assert.equal(deadlineState({ ...base, deadlineDate: "2027-02-01", sourceKind: "unsigned_quote" }).state, "open");
    assert.equal(deadlineState({ ...base, deadlineDate: TODAY, sourceKind: "unsigned_quote" }).state, "open");
  });

  test("lapsed quote expiry: done", () => {
    const r = deadlineState({ ...base, deadlineType: "quote_expiry", sourceKind: "signed_contract" });
    assert.equal(r.state, "done");
    assert.equal(r.reason, "quote_expiry_lapsed");
  });

  test("quote expiry still ahead: open", () => {
    const r = deadlineState({ ...base, deadlineDate: "2027-01-31", deadlineType: "quote_expiry" });
    assert.equal(r.state, "open");
    assert.equal(r.days_from_today, 16);
  });

  test("current term already runs past a term end deadline: done", () => {
    const r = deadlineState({
      ...base,
      deadlineDate: "2026-12-31",
      deadlineType: "term_end",
      sourceKind: "signed_contract",
      currentTermEnd: "2027-12-31",
    });
    assert.equal(r.state, "done");
    assert.equal(r.reason, "term_runs_past_deadline");
    assert.match(r.summary, /2027-12-31/);
  });

  test("current term ends on the deadline: open", () => {
    const r = deadlineState({ ...base, deadlineDate: "2027-06-30", deadlineType: "term_end", currentTermEnd: "2027-06-30" });
    assert.equal(r.state, "open");
    assert.equal(r.reason, "still_open");
  });

  test("a live notice deadline is not closed just because it sits inside the current term", () => {
    const r = deadlineState({
      ...base,
      deadlineDate: "2027-04-01",
      deadlineType: "notice",
      sourceKind: "signed_contract",
      currentTermEnd: "2027-06-30",
    });
    assert.equal(r.state, "open");
    assert.match(r.caution ?? "", /deadline_term_end was not given/);
  });

  test("a notice deadline from an earlier term is done once the term has moved on", () => {
    const r = deadlineState({
      ...base,
      deadlineDate: "2026-04-01",
      deadlineType: "notice",
      deadlineTermEnd: "2026-06-30",
      currentTermEnd: "2027-06-30",
    });
    assert.equal(r.state, "done");
    assert.equal(r.reason, "term_runs_past_deadline");
    assert.equal(r.caution, null);
  });

  test("a notice deadline for the term in force stays open", () => {
    const r = deadlineState({
      ...base,
      deadlineDate: "2027-04-01",
      deadlineType: "notice",
      deadlineTermEnd: "2027-06-30",
      currentTermEnd: "2027-06-30",
    });
    assert.equal(r.state, "open");
    assert.equal(r.caution, null);
  });

  test("a past deadline that nothing settles stays open and says so", () => {
    const r = deadlineState({ ...base, deadlineType: "notice", sourceKind: "signed_contract" });
    assert.equal(r.state, "open");
    assert.equal(r.is_past, true);
    assert.equal(r.days_from_today, -5);
    assert.match(r.summary, /5 day\(s\) past/);
  });

  test("a decided renewal wins over every other reason", () => {
    const r = deadlineState({ ...base, sourceKind: "unsigned_quote", deadlineType: "quote_expiry", poIssued: true });
    assert.equal(r.reason, "po_issued");
  });

  test("rules: each reason can be switched off", () => {
    const off: Rules = {
      ...DEFAULT_RULES,
      deadlineDoneWhen: { renewalDecided: false, unsignedQuotePassed: false, quoteExpiryLapsed: false, termRunsPast: false },
    };
    const r = deadlineState(
      { ...base, poIssued: true, sourceKind: "unsigned_quote", deadlineType: "quote_expiry", currentTermEnd: "2028-01-01" },
      off,
    );
    assert.equal(r.state, "open");
  });

  test("bad inputs are rejected", () => {
    assert.throws(() => deadlineState({ ...base, deadlineDate: "soon" }), /YYYY-MM-DD/);
    assert.throws(() => deadlineState({ ...base, currentTermEnd: "2027-13-01" }), /not a real calendar date/);
    assert.throws(
      // @ts-expect-error: checking the run-time guard
      () => deadlineState({ ...base, deadlineType: "renewal" }),
      /deadline type must be one of/,
    );
  });
});
