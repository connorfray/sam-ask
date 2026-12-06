import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  discountVsList,
  noticeDeadline,
  parseDate,
  roundMoney,
  trueUpExposure,
  upliftCheck,
} from "../src/math.ts";
import { DEFAULT_RULES, type Rules } from "../src/rules.ts";

const TODAY = "2027-01-15";

function notice(termEndDate: string, noticePeriodDays: number, today = TODAY, autoRenew = true, rules?: Rules) {
  return noticeDeadline({ termEndDate, noticePeriodDays, autoRenew, today }, rules);
}

describe("notice_deadline", () => {
  test("plain case on a weekday", () => {
    const r = notice("2027-06-30", 90);
    assert.equal(r.raw_deadline, "2027-04-01");
    assert.equal(r.raw_deadline_weekday, "Thursday");
    assert.equal(r.raw_deadline_is_business_day, true);
    assert.equal(r.last_safe_notice_date, "2027-04-01");
    assert.equal(r.days_remaining_raw, 76);
    assert.equal(r.days_remaining_safe, 76);
    assert.equal(r.status, "open");
    assert.equal(r.action_needed, true);
  });

  test("leap year: deadline lands on 29 February", () => {
    const r = notice("2028-03-31", 31);
    assert.equal(r.raw_deadline, "2028-02-29");
    assert.equal(r.raw_deadline_weekday, "Tuesday");
  });

  test("non-leap year: same count lands on 28 February", () => {
    assert.equal(notice("2027-03-31", 31).raw_deadline, "2027-02-28");
  });

  test("one day before 1 March in leap, non-leap and century years", () => {
    assert.equal(notice("2028-03-01", 1).raw_deadline, "2028-02-29");
    assert.equal(notice("2027-03-01", 1).raw_deadline, "2027-02-28");
    assert.equal(notice("2100-03-01", 1).raw_deadline, "2100-02-28");
    assert.equal(notice("2000-03-01", 1, "2000-01-01").raw_deadline, "2000-02-29");
  });

  test("term ending on a leap day", () => {
    assert.equal(notice("2028-02-29", 90).raw_deadline, "2027-12-01");
  });

  test("29 February in a non-leap year is rejected", () => {
    assert.throws(() => notice("2027-02-29", 30), /not a real calendar date/);
  });

  test("Saturday deadline moves back to Friday, across a month end", () => {
    const r = notice("2027-05-31", 30);
    assert.equal(r.raw_deadline, "2027-05-01");
    assert.equal(r.raw_deadline_weekday, "Saturday");
    assert.equal(r.raw_deadline_is_business_day, false);
    assert.equal(r.last_safe_notice_date, "2027-04-30");
    assert.equal(r.last_safe_notice_weekday, "Friday");
    assert.equal(r.days_remaining_raw - r.days_remaining_safe, 1);
  });

  test("Sunday deadline moves back two days to Friday", () => {
    const r = notice("2027-09-30", 60);
    assert.equal(r.raw_deadline, "2027-08-01");
    assert.equal(r.raw_deadline_weekday, "Sunday");
    assert.equal(r.last_safe_notice_date, "2027-07-30");
    assert.equal(r.last_safe_notice_weekday, "Friday");
  });

  test("month end: 30 days before 31 March is 1 March", () => {
    assert.equal(notice("2027-03-31", 30).raw_deadline, "2027-03-01");
  });

  test("deadline in the calendar year before the term end", () => {
    const r = notice("2027-02-28", 60);
    assert.equal(r.raw_deadline, "2026-12-30");
    assert.equal(r.status, "missed");
    assert.equal(r.days_remaining_raw, -16);
    assert.equal(r.action_needed, false);
  });

  test("zero notice days: deadline is the term end date", () => {
    const r = notice("2027-07-31", 0);
    assert.equal(r.raw_deadline, "2027-07-31");
    assert.equal(r.raw_deadline_weekday, "Saturday");
    assert.equal(r.last_safe_notice_date, "2027-07-30");
  });

  test("due today when today is the last safe date", () => {
    const r = notice("2027-04-15", 90, "2027-01-15");
    assert.equal(r.raw_deadline, "2027-01-15");
    assert.equal(r.status, "due_today");
    assert.equal(r.days_remaining_safe, 0);
    assert.equal(r.action_needed, true);
  });

  test("on the weekend between the safe date and the raw deadline", () => {
    const r = notice("2027-09-30", 60, "2027-07-31");
    assert.equal(r.status, "missed");
    assert.equal(r.days_remaining_safe, -1);
    assert.equal(r.days_remaining_raw, 1);
    assert.equal(r.action_needed, true);
    assert.match(r.summary, /raw deadline 2027-08-01/);
  });

  test("no auto-renewal: nothing to stop, so no action is needed", () => {
    const r = notice("2027-12-31", 30, TODAY, false);
    assert.equal(r.raw_deadline, "2027-12-01");
    assert.equal(r.action_needed, false);
    assert.match(r.summary, /does not auto-renew/);
  });

  test("bad inputs are rejected", () => {
    assert.throws(() => notice("2027-6-30", 90), /YYYY-MM-DD/);
    assert.throws(() => notice("2027-04-31", 90), /not a real calendar date/);
    assert.throws(() => notice("2027-06-30", -1), /cannot be negative/);
    assert.throws(() => notice("2027-06-30", 1.5), /whole number/);
    assert.throws(() => notice("2027-06-30", 90, "tomorrow"), /YYYY-MM-DD/);
  });

  test("rules: a holiday on the deadline moves it back past the weekend", () => {
    const rules = { ...DEFAULT_RULES, holidays: ["2027-08-02"] };
    const r = notice("2027-10-31", 90, TODAY, true, rules);
    assert.equal(r.raw_deadline, "2027-08-02");
    assert.equal(r.raw_deadline_weekday, "Monday");
    assert.equal(r.last_safe_notice_date, "2027-07-30");
  });

  test("rules: count back from the day after the term end", () => {
    const rules: Rules = { ...DEFAULT_RULES, noticeCountsFrom: "day_after_term_end" };
    assert.equal(notice("2027-06-30", 90, TODAY, true, rules).raw_deadline, "2027-04-02");
  });

  test("rules: safety buffer days come off the deadline", () => {
    const rules = { ...DEFAULT_RULES, noticeSafetyBufferDays: 5 };
    const r = notice("2027-06-30", 90, TODAY, true, rules);
    assert.equal(r.raw_deadline, "2027-03-27");
    assert.equal(r.last_safe_notice_date, "2027-03-26");
  });
});

describe("uplift_check", () => {
  test("over the cap", () => {
    const r = upliftCheck({ currentPrice: 120000, proposedPrice: 129600, upliftCapPercent: 5 });
    assert.equal(r.allowed_max_price, 126000);
    assert.equal(r.proposed_increase_amount, 9600);
    assert.equal(r.proposed_uplift_percent, 8);
    assert.equal(r.overage_amount, 3600);
    assert.equal(r.overage_percent, 3);
    assert.equal(r.pass, false);
    assert.equal(r.status, "over_cap");
  });

  test("exactly at the cap passes", () => {
    const r = upliftCheck({ currentPrice: 47250, proposedPrice: 48667.5, upliftCapPercent: 3 });
    assert.equal(r.allowed_max_price, 48667.5);
    assert.equal(r.overage_amount, 0);
    assert.equal(r.pass, true);
    assert.equal(r.status, "at_cap");
  });

  test("one cent over the cap fails", () => {
    const r = upliftCheck({ currentPrice: 47250, proposedPrice: 48667.51, upliftCapPercent: 3 });
    assert.equal(r.overage_amount, 0.01);
    assert.equal(r.pass, false);
  });

  test("within a fractional cap", () => {
    const r = upliftCheck({ currentPrice: 65610, proposedPrice: 67245, upliftCapPercent: 2.5 });
    assert.equal(r.allowed_max_price, 67250.25);
    assert.equal(r.proposed_uplift_percent, 2.49);
    assert.equal(r.pass, true);
    assert.equal(r.status, "within_cap");
  });

  test("zero cap: any increase fails", () => {
    const r = upliftCheck({ currentPrice: 36000, proposedPrice: 36720, upliftCapPercent: 0 });
    assert.equal(r.allowed_max_price, 36000);
    assert.equal(r.overage_amount, 720);
    assert.equal(r.overage_percent, 2);
    assert.equal(r.pass, false);
  });

  test("zero cap: a flat price passes", () => {
    const r = upliftCheck({ currentPrice: 36000, proposedPrice: 36000, upliftCapPercent: 0 });
    assert.equal(r.pass, true);
    assert.equal(r.status, "at_cap");
  });

  test("no cap: passes, with no allowed maximum", () => {
    const r = upliftCheck({ currentPrice: 117000, proposedPrice: 138060, upliftCapPercent: null });
    assert.equal(r.allowed_max_price, null);
    assert.equal(r.uplift_cap_percent, null);
    assert.equal(r.proposed_uplift_percent, 18);
    assert.equal(r.overage_amount, 0);
    assert.equal(r.overage_percent, 0);
    assert.equal(r.pass, true);
    assert.equal(r.status, "no_cap");
  });

  test("a price decrease passes and shows a negative uplift", () => {
    const r = upliftCheck({ currentPrice: 153600, proposedPrice: 144000, upliftCapPercent: 5 });
    assert.equal(r.proposed_increase_amount, -9600);
    assert.equal(r.proposed_uplift_percent, -6.25);
    assert.equal(r.pass, true);
    assert.equal(r.status, "within_cap");
  });

  test("bad inputs are rejected", () => {
    assert.throws(() => upliftCheck({ currentPrice: 0, proposedPrice: 10, upliftCapPercent: 5 }), /greater than zero/);
    assert.throws(() => upliftCheck({ currentPrice: 10, proposedPrice: -1, upliftCapPercent: 5 }), /negative/);
    assert.throws(() => upliftCheck({ currentPrice: 10, proposedPrice: 11, upliftCapPercent: -5 }), /negative/);
    assert.throws(
      () => upliftCheck({ currentPrice: Number.NaN, proposedPrice: 11, upliftCapPercent: 5 }),
      /must be a number/,
    );
  });
});

describe("true_up_exposure", () => {
  test("over-deployed", () => {
    const r = trueUpExposure({ entitledQuantity: 500, deployedQuantity: 540, unitPrice: 240 });
    assert.equal(r.over_deployment_units, 40);
    assert.equal(r.exposure_amount, 9600);
    assert.equal(r.unused_units, 0);
    assert.equal(r.unused_entitlement_value, 0);
    assert.equal(r.utilization_percent, 108);
    assert.equal(r.status, "over_deployed");
  });

  test("under-deployed: shelfware value", () => {
    const r = trueUpExposure({ entitledQuantity: 800, deployedQuantity: 430, unitPrice: 192 });
    assert.equal(r.over_deployment_units, 0);
    assert.equal(r.exposure_amount, 0);
    assert.equal(r.unused_units, 370);
    assert.equal(r.unused_entitlement_value, 71040);
    assert.equal(r.utilization_percent, 53.75);
    assert.equal(r.status, "under_deployed");
  });

  test("matched", () => {
    const r = trueUpExposure({ entitledQuantity: 120, deployedQuantity: 120, unitPrice: 765 });
    assert.equal(r.exposure_amount, 0);
    assert.equal(r.unused_entitlement_value, 0);
    assert.equal(r.utilization_percent, 100);
    assert.equal(r.status, "matched");
  });

  test("nothing entitled: everything deployed is exposure", () => {
    const r = trueUpExposure({ entitledQuantity: 0, deployedQuantity: 25, unitPrice: 180 });
    assert.equal(r.over_deployment_units, 25);
    assert.equal(r.exposure_amount, 4500);
    assert.equal(r.utilization_percent, null);
  });

  test("nothing deployed: everything entitled is shelfware", () => {
    const r = trueUpExposure({ entitledQuantity: 50, deployedQuantity: 0, unitPrice: 10 });
    assert.equal(r.unused_units, 50);
    assert.equal(r.unused_entitlement_value, 500);
    assert.equal(r.utilization_percent, 0);
  });

  test("prices with cents round cleanly", () => {
    const r = trueUpExposure({ entitledQuantity: 45, deployedQuantity: 61, unitPrice: 541.2 });
    assert.equal(r.exposure_amount, 8659.2);
  });

  test("rules: true-ups charged at a premium to the contract price", () => {
    const rules = { ...DEFAULT_RULES, trueUpPriceMultiplier: 1.25 };
    const r = trueUpExposure({ entitledQuantity: 64, deployedQuantity: 80, unitPrice: 840 }, rules);
    assert.equal(r.true_up_unit_price, 1050);
    assert.equal(r.exposure_amount, 16800);
  });

  test("bad inputs are rejected", () => {
    assert.throws(() => trueUpExposure({ entitledQuantity: 1.5, deployedQuantity: 1, unitPrice: 1 }), /whole number/);
    assert.throws(() => trueUpExposure({ entitledQuantity: 1, deployedQuantity: -1, unitPrice: 1 }), /negative/);
    assert.throws(() => trueUpExposure({ entitledQuantity: 1, deployedQuantity: 1, unitPrice: -1 }), /negative/);
  });
});

describe("discount_vs_list", () => {
  test("quote falls short of the contracted discount", () => {
    const r = discountVsList({ listPrice: 300, quotedPrice: 259.2, contractedDiscountPercent: 20, quantity: 500 });
    assert.equal(r.contracted_net_price, 240);
    assert.equal(r.effective_discount_percent, 13.6);
    assert.equal(r.shortfall_percent, 6.4);
    assert.equal(r.shortfall_per_unit, 19.2);
    assert.equal(r.shortfall_total, 9600);
    assert.equal(r.pass, false);
    assert.equal(r.flag, "below_contract");
  });

  test("quote matches the contracted discount", () => {
    const r = discountVsList({ listPrice: 180, quotedPrice: 162, contractedDiscountPercent: 10 });
    assert.equal(r.effective_discount_percent, 10);
    assert.equal(r.shortfall_percent, 0);
    assert.equal(r.shortfall_total, 0);
    assert.equal(r.quantity, 1);
    assert.equal(r.pass, true);
    assert.equal(r.flag, "meets_contract");
  });

  test("quote is better than the contracted discount", () => {
    const r = discountVsList({ listPrice: 240, quotedPrice: 180, contractedDiscountPercent: 20 });
    assert.equal(r.effective_discount_percent, 25);
    assert.equal(r.shortfall_percent, 0);
    assert.equal(r.pass, true);
    assert.equal(r.flag, "better_than_contract");
  });

  test("quote above list price gives a negative effective discount", () => {
    const r = discountVsList({ listPrice: 60, quotedPrice: 66, contractedDiscountPercent: 0, quantity: 1000 });
    assert.equal(r.effective_discount_percent, -10);
    assert.equal(r.shortfall_percent, 10);
    assert.equal(r.shortfall_per_unit, 6);
    assert.equal(r.shortfall_total, 6000);
    assert.equal(r.pass, false);
    assert.equal(r.flag, "above_list");
  });

  test("zero contracted discount: paying list price passes", () => {
    const r = discountVsList({ listPrice: 60, quotedPrice: 60, contractedDiscountPercent: 0 });
    assert.equal(r.pass, true);
    assert.equal(r.flag, "meets_contract");
  });

  test("full discount: a free unit passes", () => {
    const r = discountVsList({ listPrice: 100, quotedPrice: 0, contractedDiscountPercent: 100 });
    assert.equal(r.contracted_net_price, 0);
    assert.equal(r.effective_discount_percent, 100);
    assert.equal(r.pass, true);
  });

  test("net price is rounded to cents before comparing", () => {
    // 49.99 less 12.5% is 43.74125, which is 43.74 in cents.
    const r = discountVsList({ listPrice: 49.99, quotedPrice: 43.74, contractedDiscountPercent: 12.5 });
    assert.equal(r.contracted_net_price, 43.74);
    assert.equal(r.pass, true);
    assert.equal(r.flag, "meets_contract");
    const over = discountVsList({ listPrice: 49.99, quotedPrice: 43.75, contractedDiscountPercent: 12.5 });
    assert.equal(over.shortfall_per_unit, 0.01);
    assert.equal(over.pass, false);
  });

  test("bad inputs are rejected", () => {
    assert.throws(
      () => discountVsList({ listPrice: 0, quotedPrice: 1, contractedDiscountPercent: 10 }),
      /greater than zero/,
    );
    assert.throws(
      () => discountVsList({ listPrice: 10, quotedPrice: 1, contractedDiscountPercent: 101 }),
      /more than 100/,
    );
    assert.throws(
      () => discountVsList({ listPrice: 10, quotedPrice: -1, contractedDiscountPercent: 10 }),
      /negative/,
    );
    assert.throws(
      () => discountVsList({ listPrice: 10, quotedPrice: 1, contractedDiscountPercent: 10, quantity: 2.5 }),
      /whole number/,
    );
  });
});

describe("helpers", () => {
  test("roundMoney rounds halves away from zero and avoids float drift", () => {
    assert.equal(roundMoney(1.005), 1.01);
    assert.equal(roundMoney(0.1 + 0.2), 0.3);
    assert.equal(roundMoney(-2.345), -2.35);
    assert.equal(Object.is(roundMoney(-0.001), 0), true);
  });

  test("parseDate accepts real dates only", () => {
    assert.equal(parseDate("2028-02-29").toISOString().slice(0, 10), "2028-02-29");
    assert.throws(() => parseDate("2027-13-01"), /not a real calendar date/);
    assert.throws(() => parseDate("27-01-01"), /YYYY-MM-DD/);
  });
});
