/**
 * Deal math. The golden cases use invented Larkfield figures, worked by hand first and then
 * reproduced here to the cent. Edge cases follow each golden case.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  compareOptions,
  escalationSchedule,
  formatDelta,
  formatMoney,
  nteSizing,
  prorationCheck,
  savingsSummary,
  stayTest,
} from "../src/deals.ts";
import { DEFAULT_RULES, type Rules } from "../src/rules.ts";

const option = (r: ReturnType<typeof compareOptions>, label: string) => {
  const found = r.options.find((o) => o.label === label);
  assert.ok(found, `option ${label} is in the result`);
  return found;
};

describe("compare_options", () => {
  // Golden case A: three-option renewal for 400 seats paid at $84,000 a year.
  const a = compareOptions({
    asOf: "2027-01-15",
    baseline: { label: "FY27 paid", annual: 84000, quantity: 400, source: "[Order Form 2026 p.1]" },
    options: [
      { label: "1-year", annual: 88200, termYears: 1, quantity: 400, source: "[Quote LQ-1101 p.1]" },
      { label: "3-year", annual: 86520, termYears: 3, quantity: 400, printedTotal: 259560, source: "[Quote LQ-1102 p.1]" },
      { label: "5-year", annual: 85680, termYears: 5, quantity: 400, source: "[Quote LQ-1103 p.1]" },
    ],
  });

  test("golden A: year-one deltas, totals and unit prices", () => {
    assert.equal(a.baseline.unit_price, 210);
    const one = option(a, "1-year");
    const three = option(a, "3-year");
    const five = option(a, "5-year");
    assert.deepEqual([one.delta_vs_baseline, one.delta_vs_baseline_percent], [4200, 5]);
    assert.deepEqual([three.delta_vs_baseline, three.delta_vs_baseline_percent], [2520, 3]);
    assert.deepEqual([five.delta_vs_baseline, five.delta_vs_baseline_percent], [1680, 2]);
    assert.equal(three.term_total, 259560);
    assert.equal(five.term_total, 428400);
    assert.deepEqual([one.unit_price, three.unit_price, five.unit_price], [220.5, 216.3, 214.2]);
    assert.equal(three.unit_change_percent, 3);
    assert.equal(three.reduction_penalty, false);
  });

  test("golden A: the printed 3-year total recomputes; no printed total gives null", () => {
    assert.equal(option(a, "3-year").printed_total_recomputes, true);
    assert.equal(option(a, "3-year").printed_total_difference, 0);
    assert.equal(option(a, "1-year").printed_total_recomputes, null);
  });

  test("golden A: serial totals at 2, 3 and 5 percent, rounded each year before summing", () => {
    assert.deepEqual(option(a, "3-year").versus_serial, [
      { escalation_percent: 2, serial_total: 262215.07, lock_saves: 2655.07 },
      { escalation_percent: 3, serial_total: 267424.67, lock_saves: 7864.67 },
      { escalation_percent: 5, serial_total: 278050.5, lock_saves: 18490.5 },
    ]);
    assert.equal(option(a, "5-year").versus_serial[0]?.serial_total, 445882.16);
  });

  test("golden A: break-even escalation, none for a one-year option", () => {
    assert.equal(option(a, "3-year").break_even_escalation_percent, 1.49);
    assert.equal(option(a, "5-year").break_even_escalation_percent, 0.66);
    assert.equal(option(a, "1-year").break_even_escalation_percent, null);
  });

  test("golden A: the 5-year rate anchors both shorter options", () => {
    assert.deepEqual(a.anchors, [
      {
        option: "1-year",
        anchor_option: "5-year",
        anchor_avg_per_year: 85680,
        ask_total: 85680,
        saving: 2520,
        option_source: "[Quote LQ-1101 p.1]",
        anchor_source: "[Quote LQ-1103 p.1]",
      },
      {
        option: "3-year",
        anchor_option: "5-year",
        anchor_avg_per_year: 85680,
        ask_total: 257040,
        saving: 2520,
        option_source: "[Quote LQ-1102 p.1]",
        anchor_source: "[Quote LQ-1103 p.1]",
      },
    ]);
    assert.match(a.summary, /3-year: \$86,520\/yr year one, \+\$2,520 \(\+3\.00%\)/);
  });

  // Golden case B: a cut from 240 to 180 seats, one stale quote, one printed total that is off.
  const b = compareOptions({
    asOf: "2027-03-01",
    baseline: { annual: 52800, quantity: 240 },
    options: [
      { label: "Q-2207", annual: 48600, quantity: 180, expires: "2027-02-15" },
      { label: "Q-2231", years: [46800, 48204], quantity: 180, printedTotal: 95040, expires: "2027-04-30" },
    ],
  });

  test("golden B: reduction penalty on both, with the unit rise", () => {
    const stale = option(b, "Q-2207");
    const live = option(b, "Q-2231");
    assert.deepEqual([stale.unit_price, stale.unit_change_percent, stale.reduction_penalty], [270, 22.73, true]);
    assert.deepEqual([live.unit_price, live.unit_change_percent, live.reduction_penalty], [260, 18.18, true]);
    assert.equal(live.quantity_change, -60);
    assert.deepEqual([stale.delta_vs_baseline, stale.delta_vs_baseline_percent], [-4200, -7.95]);
    assert.deepEqual([live.delta_vs_baseline, live.delta_vs_baseline_percent], [-6000, -11.36]);
  });

  test("golden B: a stale quote, and a printed total that does not recompute", () => {
    assert.equal(option(b, "Q-2207").stale, true);
    assert.equal(option(b, "Q-2231").stale, false);
    assert.equal(option(b, "Q-2231").term_total, 95004);
    assert.equal(option(b, "Q-2231").printed_total_recomputes, false);
    assert.equal(option(b, "Q-2231").printed_total_difference, 36);
    assert.equal(b.anchors.length, 0);
    assert.ok(option(b, "Q-2207").notes.some((n) => n.startsWith("Stale")));
  });

  test("a quote valid through the as-of date itself is not stale", () => {
    const r = compareOptions({ asOf: "2027-02-15", baseline: { annual: 100 }, options: [{ label: "x", annual: 100, expires: "2027-02-15" }] });
    assert.equal(r.options[0]?.stale, false);
  });

  test("printed totals: 50 cents off still recomputes, 51 cents does not", () => {
    const r = compareOptions({
      asOf: "2027-01-01",
      baseline: { annual: 1000 },
      options: [
        { label: "in", annual: 1000, termYears: 2, printedTotal: 2000.5 },
        { label: "out", annual: 1000, termYears: 2, printedTotal: 1999.49 },
      ],
    });
    assert.equal(option(r, "in").printed_total_recomputes, true);
    assert.equal(option(r, "out").printed_total_recomputes, false);
  });

  test("anchors skip stale options, other quantities and equal rates", () => {
    const r = compareOptions({
      asOf: "2027-01-01",
      baseline: { annual: 10000, quantity: 100 },
      options: [
        { label: "1y", annual: 10500, quantity: 100 },
        { label: "3y stale", annual: 9000, termYears: 3, quantity: 100, expires: "2026-12-31" },
        { label: "3y more seats", annual: 9500, termYears: 3, quantity: 120 },
        { label: "2y same rate", annual: 10500, termYears: 2, quantity: 100 },
      ],
    });
    assert.deepEqual(r.anchors, []);
  });

  test("a stale option gets no anchor either", () => {
    const r = compareOptions({
      asOf: "2027-01-01",
      baseline: { annual: 10000 },
      options: [
        { label: "1y stale", annual: 10500, expires: "2026-06-30" },
        { label: "3y", annual: 10000, termYears: 3 },
      ],
    });
    assert.deepEqual(r.anchors, []);
  });

  test("explicit years: delta from year one, average over the term", () => {
    const r = compareOptions({ asOf: "2027-01-01", baseline: { annual: 1000 }, options: [{ label: "ramp", years: [900, 1000, 1100] }] });
    const o = option(r, "ramp");
    assert.equal(o.delta_vs_baseline, -100);
    assert.equal(o.avg_per_year, 1000);
    assert.equal(o.term_total, 3000);
  });

  test("a printed unit price wins over year one divided by quantity", () => {
    const r = compareOptions({
      asOf: "2027-01-01",
      baseline: { annual: 1000, quantity: 10 },
      options: [{ label: "x", annual: 1000, quantity: 10, unitPrice: 95 }],
    });
    assert.equal(option(r, "x").unit_price, 95);
    assert.equal(option(r, "x").unit_change_percent, -5);
  });

  test("no quantities: unit checks are null, never a guess", () => {
    const o = option(a, "1-year");
    const r = compareOptions({ asOf: "2027-01-01", baseline: { annual: 1000 }, options: [{ label: "x", annual: 1100 }] });
    assert.ok(o.unit_price !== null);
    assert.deepEqual([option(r, "x").unit_price, option(r, "x").unit_change_percent, option(r, "x").reduction_penalty], [null, null, false]);
  });

  test("a zero baseline: percentages and break-even are null", () => {
    const r = compareOptions({ asOf: "2027-01-01", baseline: { annual: 0 }, options: [{ label: "x", annual: 500, termYears: 2 }] });
    assert.equal(option(r, "x").delta_vs_baseline_percent, null);
    assert.equal(option(r, "x").break_even_escalation_percent, null);
  });

  test("break-even outside the search band is null", () => {
    const r = compareOptions({ asOf: "2027-01-01", baseline: { annual: 100 }, options: [{ label: "huge", annual: 10000, termYears: 2 }] });
    assert.equal(option(r, "huge").break_even_escalation_percent, null);
  });

  test("a lock cheaper than flat has a negative break-even", () => {
    const r = compareOptions({ asOf: "2027-01-01", baseline: { annual: 1000 }, options: [{ label: "cut", annual: 900, termYears: 2 }] });
    const be = option(r, "cut").break_even_escalation_percent;
    assert.ok(be !== null && be < 0, `break-even ${be} is below zero`);
  });

  test("custom escalation rates and custom rules", () => {
    const r = compareOptions({ asOf: "2027-01-01", baseline: { annual: 1000 }, options: [{ label: "x", annual: 1000, termYears: 2 }], escalations: [10] });
    assert.deepEqual(option(r, "x").versus_serial, [{ escalation_percent: 10, serial_total: 2310, lock_saves: 310 }]);
    const rules: Rules = { ...DEFAULT_RULES, escalationRates: [4], printedTotalToleranceDollars: 5 };
    const r2 = compareOptions({ asOf: "2027-01-01", baseline: { annual: 1000 }, options: [{ label: "x", annual: 1000, termYears: 2, printedTotal: 2004 }] }, rules);
    assert.equal(r2.escalations[0], 4);
    assert.equal(option(r2, "x").printed_total_recomputes, true);
  });

  test("bad input is refused with a readable message", () => {
    const base = { asOf: "2027-01-01", baseline: { annual: 1000 } };
    assert.throws(() => compareOptions({ ...base, options: [] }), /at least one option/);
    assert.throws(() => compareOptions({ ...base, options: [{ label: "x", annual: 1 }, { label: "x", annual: 2 }] }), /used twice/);
    assert.throws(() => compareOptions({ ...base, options: [{ label: "x", years: [1], annual: 1 }] }), /not both/);
    assert.throws(() => compareOptions({ ...base, options: [{ label: "x" }] }), /give years/);
    assert.throws(() => compareOptions({ ...base, options: [{ label: "x", years: [] }] }), /cannot be empty/);
    assert.throws(() => compareOptions({ ...base, options: [{ label: "x", annual: -5 }] }), /cannot be negative/);
    assert.throws(() => compareOptions({ ...base, options: [{ label: "x", annual: 5, termYears: 1.5 }] }), /whole number/);
    assert.throws(() => compareOptions({ ...base, options: [{ label: "x", annual: 5, expires: "2027-02-30" }] }), /not a real calendar date/);
    assert.throws(() => compareOptions({ asOf: "2027-01-01", baseline: { annual: Number.NaN }, options: [{ label: "x", annual: 1 }] }), /must be a number/);
  });
});

describe("stay_test", () => {
  test("golden C: the 240 to 180 cut fails by $9,000", () => {
    const r = stayTest({ fullPrice: 52800, reducedPrice: 48600, cutQuantity: 60, fullQuantity: 240 });
    assert.equal(r.unit_price, 220);
    assert.equal(r.max_reduced_price, 39600);
    assert.equal(r.pass, false);
    assert.equal(r.overcharge, 9000);
    assert.equal(r.remaining_quantity, 180);
    assert.equal(r.implied_unit_after_cut, 270);
    assert.equal(r.implied_unit_change_percent, 22.73);
    assert.match(r.summary, /^Fail by \$9,000\./);
  });

  test("exactly at the ceiling passes; a cent over fails", () => {
    assert.equal(stayTest({ fullPrice: 52800, reducedPrice: 39600, cutQuantity: 60, fullQuantity: 240 }).pass, true);
    const over = stayTest({ fullPrice: 52800, reducedPrice: 39600.01, cutQuantity: 60, fullQuantity: 240 });
    assert.equal(over.pass, false);
    assert.equal(over.overcharge, 0.01);
  });

  test("a given unit rate, with no full quantity, leaves the per-unit figures null", () => {
    const r = stayTest({ fullPrice: 10000, reducedPrice: 7000, cutQuantity: 10, unitPrice: 250 });
    assert.equal(r.unit_price_basis, "given");
    assert.equal(r.max_reduced_price, 7500);
    assert.equal(r.pass, true);
    assert.equal(r.implied_unit_after_cut, null);
  });

  test("bad input", () => {
    assert.throws(() => stayTest({ fullPrice: 100, reducedPrice: 50, cutQuantity: 5 }), /unit_price or full_quantity/);
    assert.throws(() => stayTest({ fullPrice: 100, reducedPrice: 50, cutQuantity: 10, fullQuantity: 10 }), /less than the full quantity/);
    assert.throws(() => stayTest({ fullPrice: 100, reducedPrice: 50, cutQuantity: 0, fullQuantity: 10 }), /above 0/);
  });
});

describe("nte_sizing", () => {
  test("golden D: one scenario fits, the full rollout breaks the ceiling", () => {
    const r = nteSizing({
      nte: 420000,
      baseline: 310000,
      allowance: 15000,
      scenarios: [
        {
          name: "Planned growth",
          blocks: [
            { label: "Extra seats", quantity: 120, unitPrice: 30, periods: 12 },
            { label: "Premium add-on", quantity: 40, unitPrice: 45, periods: 12 },
          ],
        },
        {
          name: "Full rollout",
          blocks: [
            { label: "Extra seats", quantity: 300, unitPrice: 30, periods: 12 },
            { label: "Premium add-on", quantity: 40, unitPrice: 45, periods: 12 },
          ],
        },
      ],
    });
    assert.equal(r.fixed, 325000);
    assert.equal(r.fixed_headroom, 95000);
    assert.deepEqual(r.scenarios.map((s) => [s.name, s.blocks_total, s.total, s.headroom, s.over_ceiling]), [
      ["Planned growth", 64800, 389800, 30200, false],
      ["Full rollout", 129600, 454600, -34600, true],
    ]);
    assert.deepEqual(r.over_ceiling, ["Full rollout"]);
    assert.equal(r.largest_total, 454600);
    assert.match(r.summary, /change order: Full rollout/);
  });

  test("periods default to 1, the allowance to 0; no scenarios is fixed spend only", () => {
    const r = nteSizing({ nte: 1000, baseline: 600, scenarios: [{ name: "s", blocks: [{ label: "b", quantity: 2, unitPrice: 100 }] }] });
    assert.equal(r.scenarios[0]?.total, 800);
    const none = nteSizing({ nte: 1000, baseline: 600, scenarios: [] });
    assert.equal(none.largest_scenario, null);
    assert.equal(none.largest_total, 600);
  });

  test("a scenario landing exactly on the ceiling is not over it", () => {
    const r = nteSizing({ nte: 800, baseline: 600, scenarios: [{ name: "s", blocks: [{ label: "b", quantity: 2, unitPrice: 100 }] }] });
    assert.equal(r.scenarios[0]?.over_ceiling, false);
    assert.throws(() => nteSizing({ nte: 1, baseline: 1, scenarios: [{ name: "s", blocks: [] }, { name: "s", blocks: [] }] }), /used twice/);
  });
});

describe("proration_check", () => {
  test("golden E: no convention matches the invoice; the back-solve finds an earlier start", () => {
    const r = prorationCheck({ annual: 27600, startDate: "2027-02-10", endDate: "2027-12-31", checkAmount: 25180.27 });
    assert.equal(r.days, 325);
    assert.equal(r.year_length_days, 365);
    assert.deepEqual([r.whole_months, r.remainder_days, r.remainder_month_length], [10, 22, 31]);
    assert.deepEqual(
      r.conventions.map((c) => [c.convention, c.amount]),
      [
        ["daily_365", 24575.34],
        ["daily_actual_year", 24575.34],
        ["months_plus_days", 24632.26],
        ["whole_months_up", 25300],
        ["whole_months_down", 23000],
      ],
    );
    assert.deepEqual(r.matches, []);
    assert.deepEqual(r.back_solve, { implied_days: 333, implied_start_date: "2027-02-02", implied_months: 10.95 });
  });

  test("twelve months that hold 29 February make the actual year 366 days", () => {
    const r = prorationCheck({ annual: 36600, startDate: "2027-06-01", endDate: "2027-11-30", checkAmount: 18300 });
    assert.equal(r.days, 183);
    assert.equal(r.year_length_days, 366);
    const amount = (c: string) => r.conventions.find((x) => x.convention === c)?.amount;
    assert.equal(amount("daily_365"), 18350.14);
    assert.equal(amount("daily_actual_year"), 18300);
    assert.deepEqual(r.matches, ["daily_actual_year", "months_plus_days", "whole_months_up", "whole_months_down"]);
    assert.equal(r.back_solve, null);
  });

  test("a start on the 31st is held to shorter month ends", () => {
    const r = prorationCheck({ annual: 1200, startDate: "2027-01-31", endDate: "2027-03-30" });
    assert.deepEqual([r.whole_months, r.remainder_days], [2, 0]);
    assert.equal(r.check_amount, null);
    assert.deepEqual(r.matches, []);
    assert.equal(r.back_solve, null);
  });

  test("a single day, and five cents counts as a match", () => {
    const r = prorationCheck({ annual: 36500, startDate: "2027-03-01", endDate: "2027-03-01", checkAmount: 100.05 });
    assert.equal(r.days, 1);
    assert.ok(r.matches.includes("daily_365"));
    assert.throws(() => prorationCheck({ annual: 100, startDate: "2027-03-02", endDate: "2027-03-01" }), /before start/);
  });
});

describe("escalation_schedule", () => {
  test("golden F: a rate for each later year", () => {
    const r = escalationSchedule({ base: 64000, rates: [3, 4, 5] });
    assert.deepEqual(r.years.map((y) => y.amount), [64000, 65920, 68556.8, 71984.64]);
    assert.deepEqual(r.years.map((y) => y.step_percent), [null, 3, 4, 5]);
    assert.equal(r.term_total, 270461.44);
  });

  test("one rate over a number of years; one year; a decrease", () => {
    assert.equal(escalationSchedule({ base: 50000, rate: 3, years: 3 }).term_total, 154545);
    assert.equal(escalationSchedule({ base: 50000, rate: 3, years: 1 }).years.length, 1);
    assert.equal(escalationSchedule({ base: 1000, rates: [-10] }).years[1]?.amount, 900);
  });

  test("bad input", () => {
    assert.throws(() => escalationSchedule({ base: 1, rate: 2, years: 2, rates: [2] }), /not both/);
    assert.throws(() => escalationSchedule({ base: 1, rate: 2 }), /rate with years/);
    assert.throws(() => escalationSchedule({ base: 1, rates: [-100] }), /above -100/);
  });
});

describe("savings_summary", () => {
  test("golden G: a decrease from an inflated ask, effective in fiscal Q1", () => {
    const r = savingsSummary({ baseline: 126000, quoted: 139860, final: 121500, termYears: 3, effectiveDate: "2026-08-01" });
    assert.deepEqual([r.hard_savings_annual, r.cost_avoidance_annual, r.total_annual], [4500, 13860, 18360]);
    assert.equal(r.total_annual, 139860 - 121500, "hard plus avoidance equals ask minus final");
    assert.deepEqual([r.hard_savings_lifetime, r.cost_avoidance_lifetime, r.total_lifetime], [13500, 41580, 55080]);
    assert.deepEqual([r.change_vs_baseline, r.change_vs_baseline_percent, r.direction], [-4500, -3.57, "decrease"]);
    assert.equal(r.fiscal_quarter, 1);
    assert.deepEqual(r.fiscal_year_split, [
      { fiscal_year: 2027, label: "FY27", amount: 18360 },
      { fiscal_year: 2028, label: "FY28", amount: 0 },
    ]);
  });

  test("golden H: an increase is reported as one, with avoidance only above the baseline; Q2 splits 75/25", () => {
    const r = savingsSummary({ baseline: 72400, quoted: 78192, final: 74572, termYears: 2, effectiveDate: "2026-11-15" });
    assert.equal(r.hard_savings_annual, 0);
    assert.equal(r.cost_avoidance_annual, 3620);
    assert.equal(r.total_lifetime, 7240);
    assert.deepEqual([r.change_vs_baseline, r.change_vs_baseline_percent, r.direction], [2172, 3, "increase"]);
    assert.match(r.summary, /\+\$2,172 \(\+3\.00%\), an increase/);
    assert.deepEqual(r.fiscal_year_split?.map((s) => [s.label, s.amount]), [["FY27", 2715], ["FY28", 905]]);
  });

  test("Q3 and Q4 shares, and odd cents still add up", () => {
    const q3 = savingsSummary({ baseline: 1000, final: 0, effectiveDate: "2027-02-01" });
    assert.deepEqual([q3.fiscal_quarter, q3.share_in_effective_year], [3, 0.5]);
    const q4 = savingsSummary({ baseline: 1000.01, final: 0, effectiveDate: "2027-06-30" });
    assert.deepEqual([q4.fiscal_quarter, q4.share_in_effective_year], [4, 0.25]);
    const parts = q4.fiscal_year_split?.map((s) => s.amount) ?? [];
    assert.equal(Math.round((parts[0]! + parts[1]!) * 100), 100001);
  });

  test("a calendar fiscal year names the year itself", () => {
    const r = savingsSummary({ baseline: 1000, final: 800, effectiveDate: "2027-05-10", fiscalYearStartMonth: 1 });
    assert.equal(r.fiscal_quarter, 2);
    assert.deepEqual(r.fiscal_year_split?.map((s) => s.label), ["FY27", "FY28"]);
  });

  test("no ask, no effective date, a flat price", () => {
    const r = savingsSummary({ baseline: 5000, final: 5000 });
    assert.deepEqual([r.cost_avoidance_annual, r.quoted, r.direction, r.fiscal_year_split], [0, null, "flat", null]);
    assert.match(r.summary, /equals the baseline/);
  });

  test("an ask below the final price avoids nothing", () => {
    assert.equal(savingsSummary({ baseline: 100, final: 120, quoted: 110 }).cost_avoidance_annual, 0);
    assert.throws(() => savingsSummary({ baseline: 1, final: 1, termYears: 0 }), /whole number/);
    assert.throws(() => savingsSummary({ baseline: 1, final: 1, fiscalYearStartMonth: 13 }), /1 to 12/);
  });
});

describe("formatting", () => {
  test("money shows cents only when there are cents; deltas carry a sign", () => {
    assert.equal(formatMoney(84000), "$84,000");
    assert.equal(formatMoney(87393.6), "$87,393.60");
    assert.equal(formatMoney(-4500), "-$4,500");
    assert.equal(formatDelta(4200, 5), "+$4,200 (+5.00%)");
    assert.equal(formatDelta(-4500, -3.57), "-$4,500 (-3.57%)");
    assert.equal(formatDelta(0, 0), "$0 (0.00%)");
    assert.equal(formatDelta(10, null), "+$10");
  });
});
