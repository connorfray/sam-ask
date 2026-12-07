import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readFileSync } from "node:fs";
import { loadContracts } from "../src/contracts.ts";
import { roundMoney } from "../src/math.ts";
import {
  getContract,
  listContracts,
  makeContext,
  runDateStatus,
  runDeadlineState,
  runDiscountVsList,
  runFiscalYearSplit,
  runNoticeDeadline,
  runPriceChange,
  runTrueUpExposure,
  runUpliftCheck,
} from "../src/tools.ts";

const contracts = loadContracts();
const ctx = makeContext(contracts, { today: () => "2027-01-15" });

describe("contract data", () => {
  test("has 15 records with unique ids", () => {
    assert.equal(contracts.length, 15);
    assert.equal(new Set(contracts.map((c) => c.id)).size, 15);
  });

  test("every vendor, product and reseller comes from the shared fictional company", () => {
    const company = JSON.parse(readFileSync(new URL("../data/company.json", import.meta.url), "utf8")) as {
      company: { name: string; departments: string[]; fiscal_year_start_month: number };
      resellers: string[];
      vendors: Array<{ vendor: string; products: string[]; category: string }>;
    };
    assert.equal(company.company.fiscal_year_start_month, ctx.rules.fiscalYearStartMonth);
    for (const c of contracts) {
      assert.equal(c.customer, company.company.name);
      const vendor = company.vendors.find((v) => v.vendor === c.vendor);
      assert.ok(vendor, `${c.id}: vendor ${c.vendor} is in company.json`);
      assert.ok(vendor.products.includes(c.product), `${c.id}: product ${c.product} belongs to ${c.vendor}`);
      assert.equal(c.category, vendor.category, `${c.id}: category`);
      assert.ok(company.company.departments.includes(c.department), `${c.id}: department ${c.department}`);
      if (c.reseller !== null) assert.ok(company.resellers.includes(c.reseller), `${c.id}: reseller`);
    }
  });

  test("no contract is a title on the shared demo tracker, so SAM Ask never gives a second set of facts", () => {
    const portfolio = JSON.parse(readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8")) as {
      company: string;
      titles: Array<{ title: string; product: string; department: string | null }>;
    };
    assert.equal(portfolio.company, "Larkfield Group");
    const trackerTitles = new Set(portfolio.titles.map((t) => t.title.toLowerCase()));
    for (const c of contracts) {
      assert.ok(!trackerTitles.has(c.title.toLowerCase()), `${c.id}: "${c.title}" is a tracker title`);
      // Every SAM Ask contract is a department's own contract. A plain product
      // name could be a title SAM Runway knows from another source (ServiceNow,
      // untracked spend), even when the tracker does not carry it.
      assert.equal(c.title, `${c.product} (${c.department})`, `${c.id}: title is the product with the owning department`);
    }
    assert.equal(new Set(contracts.map((c) => c.title)).size, contracts.length, "titles are unique");
  });

  test("every record is internally consistent", () => {
    for (const c of contracts) {
      assert.equal(
        c.unit_price,
        roundMoney(c.list_unit_price * (1 - c.contracted_discount_percent / 100)),
        `${c.id}: unit price should be list price less the contracted discount`,
      );
      assert.equal(
        c.annual_price,
        roundMoney(c.unit_price * c.entitled_quantity),
        `${c.id}: annual price should be unit price times entitled quantity`,
      );
      if (c.quoted_unit_price !== null) {
        assert.equal(
          c.proposed_renewal_price,
          roundMoney(c.quoted_unit_price * c.entitled_quantity),
          `${c.id}: proposed renewal price should be quoted unit price times entitled quantity`,
        );
      } else {
        assert.equal(c.proposed_renewal_price, null, `${c.id}: no quote means no proposed price`);
      }
      assert.ok(c.term_start_date < c.term_end_date, `${c.id}: term start must be before term end`);
    }
  });

  test("covers the edge cases the tools are meant to handle", () => {
    const results = contracts.map((c) => runNoticeDeadline(ctx, { contract_id: c.id }));
    const weekdays = new Set(results.map((r) => r.raw_deadline_weekday));
    assert.ok(weekdays.has("Saturday"), "a Saturday deadline");
    assert.ok(weekdays.has("Sunday"), "a Sunday deadline");
    assert.ok(results.some((r) => r.raw_deadline === "2028-02-29"), "a leap day deadline");
    assert.ok(results.some((r) => r.status === "missed"), "a missed deadline");
    assert.ok(results.some((r) => r.status === "due_today"), "a deadline due today");
    assert.ok(contracts.some((c) => !c.auto_renew), "a contract with no auto-renewal");
    assert.ok(contracts.some((c) => c.notice_period_days === 0), "a zero notice period");
    assert.ok(contracts.some((c) => c.uplift_cap_percent === 0), "a zero cap");
    assert.ok(contracts.some((c) => c.uplift_cap_percent === null), "no cap");
    assert.ok(contracts.some((c) => c.deployed_quantity > c.entitled_quantity), "over-deployed");
    assert.ok(contracts.some((c) => c.deployed_quantity < c.entitled_quantity), "under-deployed");
    assert.ok(contracts.some((c) => c.deployed_quantity === c.entitled_quantity), "matched");
    assert.ok(contracts.some((c) => c.entitled_quantity === 0), "nothing entitled");
    const flags = new Set(
      contracts.filter((c) => c.quoted_unit_price !== null).map((c) => runDiscountVsList(ctx, { contract_id: c.id }).flag),
    );
    assert.deepEqual([...flags].sort(), ["above_list", "below_contract", "better_than_contract", "meets_contract"]);
    const statuses = new Set(
      contracts
        .filter((c) => c.proposed_renewal_price !== null)
        .map((c) => runUpliftCheck(ctx, { contract_id: c.id }).status),
    );
    assert.deepEqual([...statuses].sort(), ["at_cap", "no_cap", "over_cap", "within_cap"]);
  });
});

describe("list_contracts and get_contract", () => {
  test("lists every contract by default", () => {
    const r = listContracts(ctx);
    assert.equal(r.count, 15);
    assert.equal(r.contracts[0]?.id, "LF-001");
  });

  test("filters by text and by auto-renew flag", () => {
    assert.deepEqual(
      listContracts(ctx, { search: "marrowstone" }).contracts.map((c) => c.id),
      ["LF-005"],
    );
    assert.deepEqual(
      listContracts(ctx, { auto_renew: false }).contracts.map((c) => c.id),
      ["LF-006", "LF-011"],
    );
    assert.equal(listContracts(ctx, { search: "no such vendor" }).count, 0);
  });

  test("search matches the title too", () => {
    assert.deepEqual(
      listContracts(ctx, { search: "(legal)" }).contracts.map((c) => c.id),
      ["LF-004", "LF-012"],
    );
  });

  test("gets one contract, ignoring case and spaces in the id", () => {
    assert.equal(getContract(ctx, { contract_id: " lf-007 " }).vendor, "Ironbark Security");
  });

  test("unknown id gives an error that lists the known ids", () => {
    assert.throws(() => getContract(ctx, { contract_id: "LF-999" }), /No contract with id "LF-999".*LF-001/);
  });
});

describe("tools read from a contract record", () => {
  test("notice_deadline by contract id, using the context date", () => {
    const r = runNoticeDeadline(ctx, { contract_id: "LF-003" });
    assert.equal(r.contract_id, "LF-003");
    assert.equal(r.today, "2027-01-15");
    assert.equal(r.raw_deadline, "2027-05-01");
    assert.equal(r.last_safe_notice_date, "2027-04-30");
  });

  test("notice_deadline: a direct value overrides the record", () => {
    const r = runNoticeDeadline(ctx, { contract_id: "LF-001", notice_period_days: 30, today: "2027-05-01" });
    assert.equal(r.raw_deadline, "2027-05-31");
    assert.equal(r.days_remaining_raw, 30);
  });

  test("notice_deadline with raw values and no contract", () => {
    const r = runNoticeDeadline(ctx, { term_end_date: "2028-03-31", notice_period_days: 31, auto_renew: true });
    assert.equal(r.contract_id, null);
    assert.equal(r.raw_deadline, "2028-02-29");
  });

  test("uplift_check by contract id", () => {
    const r = runUpliftCheck(ctx, { contract_id: "LF-015" });
    assert.equal(r.allowed_max_price, 148320);
    assert.equal(r.overage_amount, 10080);
    assert.equal(r.pass, false);
  });

  test("uplift_check: zero cap and no cap come through from the record", () => {
    assert.equal(runUpliftCheck(ctx, { contract_id: "LF-007" }).status, "over_cap");
    assert.equal(runUpliftCheck(ctx, { contract_id: "LF-008" }).status, "no_cap");
  });

  test("uplift_check: an explicit null cap overrides the record's cap", () => {
    const r = runUpliftCheck(ctx, { contract_id: "LF-001", uplift_cap_percent: null });
    assert.equal(r.status, "no_cap");
  });

  test("uplift_check: what-if with a different proposed price", () => {
    const r = runUpliftCheck(ctx, { contract_id: "LF-001", proposed_price: 126000 });
    assert.equal(r.status, "at_cap");
  });

  test("true_up_exposure by contract id", () => {
    const r = runTrueUpExposure(ctx, { contract_id: "LF-005" });
    assert.equal(r.over_deployment_units, 16);
    assert.equal(r.exposure_amount, 13440);
  });

  test("discount_vs_list by contract id uses the entitled quantity", () => {
    const r = runDiscountVsList(ctx, { contract_id: "LF-001" });
    assert.equal(r.quantity, 500);
    assert.equal(r.shortfall_total, 9600);
  });

  test("a contract with no renewal quote gives a clear error", () => {
    assert.throws(() => runUpliftCheck(ctx, { contract_id: "LF-011" }), /no renewal quote on record/);
    assert.throws(() => runDiscountVsList(ctx, { contract_id: "LF-011" }), /no renewal quote on record/);
  });

  test("missing inputs with no contract give a clear error", () => {
    assert.throws(() => runNoticeDeadline(ctx, { notice_period_days: 30 }), /Missing input: give term_end_date/);
    assert.throws(() => runUpliftCheck(ctx, { current_price: 100, proposed_price: 105 }), /uplift_cap_percent/);
    assert.throws(() => runTrueUpExposure(ctx, { entitled_quantity: 5 }), /deployed_quantity/);
    assert.throws(() => runDiscountVsList(ctx, { list_price: 100 }), /quoted_price/);
  });

  test("unknown contract id is an error in every tool", () => {
    for (const run of [runNoticeDeadline, runUpliftCheck, runTrueUpExposure, runDiscountVsList]) {
      assert.throws(() => run(ctx, { contract_id: "NOPE" }), /No contract with id/);
    }
  });
});

describe("judgement tools through the tool layer", () => {
  test("date_status and deadline_state use the context date when no today is given", () => {
    assert.equal(runDateStatus(ctx, { date: "2027-02-01" }).today, "2027-01-15");
    assert.equal(runDateStatus(ctx, { date: "2027-02-01" }).status, "soon");
    assert.equal(runDeadlineState(ctx, { deadline_date: "2027-01-10", source_kind: "unsigned_quote" }).state, "done");
  });

  test("fiscal_year_split by contract id covers the current term at the annual price", () => {
    const one = runFiscalYearSplit(ctx, { contract_id: "LF-001" });
    assert.equal(one.contract_id, "LF-001");
    assert.equal(one.total_cost, 120000);
    assert.deepEqual(one.portions.map((p) => [p.label, p.amount]), [["FY27", 120000]]);
  });

  test("fiscal_year_split by contract id: a three-year term costs three annual prices", () => {
    const r = runFiscalYearSplit(ctx, { contract_id: "LF-002" });
    assert.equal(r.total_days, 1096);
    assert.equal(r.total_cost, 275400);
    assert.deepEqual(r.portions.map((p) => [p.label, p.days]), [
      ["FY25", 91],
      ["FY26", 365],
      ["FY27", 365],
      ["FY28", 275],
    ]);
  });

  test("fiscal_year_split: direct values override the record, and raw values work alone", () => {
    const what = runFiscalYearSplit(ctx, { contract_id: "LF-001", total_cost: 129600, fiscal_year_start_month: 1 });
    assert.deepEqual(what.portions.map((p) => p.label), ["FY26", "FY27"]);
    assert.equal(what.total_cost, 129600);
    const raw = runFiscalYearSplit(ctx, { start_date: "2027-01-01", end_date: "2027-12-31", total_cost: 36500 });
    assert.equal(raw.contract_id, null);
    assert.throws(() => runFiscalYearSplit(ctx, { start_date: "2027-01-01", end_date: "2027-12-31" }), /total_cost/);
  });

  test("price_change passes its inputs through", () => {
    const r = runPriceChange(ctx, { previous_annual: 100000, current_annual: 133100, years_apart: 3 });
    assert.equal(r.annualized_percent, 10);
  });
});
