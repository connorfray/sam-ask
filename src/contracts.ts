/**
 * Contract records: the shape of one record and how the JSON file is loaded.
 * All records in data/contracts.json are synthetic. They belong to the
 * fictional Larkfield Group described in data/company.json.
 *
 * None of them is a title on the shared demo tracker (data/portfolio.json,
 * copied from SAM Runway), and none is a title SAM Runway knows from any other
 * source. Each is a department's own contract for a product, named the way the
 * tracker names such contracts: "Product (Department)". So SAM Ask never
 * states a second set of facts for a title. Ask SAM Runway about those.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as z from "zod";

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be written as YYYY-MM-DD");

export const contractSchema = z.object({
  id: z.string().min(1).describe("Contract id, for example LF-001"),
  customer: z.string().describe("The company that holds the contract (invented)"),
  title: z
    .string()
    .min(1)
    .describe(
      "The contract's name. A department's own contract carries the department in parentheses, " +
        "for example Kestrel Archive (Legal)",
    ),
  vendor: z.string().describe("Vendor name (invented)"),
  product: z.string().describe("Product name (invented)"),
  category: z.string().describe("Software category, for example Security or Finance"),
  department: z.string().describe("Department that owns the software"),
  reseller: z.string().nullable().describe("Reseller the contract is bought through. null means bought direct"),
  metric: z.string().describe("What one unit is, for example named user, device or core"),
  term_start_date: dateString.describe("First day of the current term"),
  term_end_date: dateString.describe("Last day of the current term"),
  auto_renew: z.boolean().describe("True if the contract renews by itself unless notice is given"),
  notice_period_days: z.number().int().min(0).describe("Days of notice needed to stop a renewal"),
  entitled_quantity: z.number().int().min(0).describe("Units the contract gives the right to use"),
  deployed_quantity: z.number().int().min(0).describe("Units actually in use"),
  list_unit_price: z.number().positive().describe("List price for one unit for one year"),
  contracted_discount_percent: z
    .number()
    .min(0)
    .max(100)
    .describe("Discount off list the contract promises, in percent"),
  unit_price: z.number().min(0).describe("Contract price for one unit for one year"),
  annual_price: z.number().min(0).describe("What is paid today for one year"),
  uplift_cap_percent: z
    .number()
    .min(0)
    .nullable()
    .describe("Cap on the renewal price increase, in percent. null means no cap"),
  quoted_unit_price: z
    .number()
    .min(0)
    .nullable()
    .describe("Unit price on the renewal quote. null means no quote yet"),
  proposed_renewal_price: z
    .number()
    .min(0)
    .nullable()
    .describe("Annual price on the renewal quote. null means no quote yet"),
  notes: z.string().describe("Plain-language note on what this record shows"),
});

export type Contract = z.infer<typeof contractSchema>;

/** data/contracts.json sits one folder above both src/ and dist/. */
export const DEFAULT_DATA_PATH = fileURLToPath(new URL("../data/contracts.json", import.meta.url));

/**
 * Read and check the contract file. Throws a clear error if a record is
 * malformed or an id is used twice.
 */
export function loadContracts(path: string = DEFAULT_DATA_PATH): Contract[] {
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  const contracts = z.array(contractSchema).parse(raw);
  const seen = new Set<string>();
  for (const contract of contracts) {
    if (seen.has(contract.id)) throw new Error(`Duplicate contract id "${contract.id}" in ${path}`);
    seen.add(contract.id);
  }
  return contracts;
}

export function findContract(contracts: readonly Contract[], id: string): Contract {
  const wanted = id.trim().toLowerCase();
  const found = contracts.find((contract) => contract.id.toLowerCase() === wanted);
  if (!found) {
    const known = contracts.map((contract) => contract.id).join(", ");
    throw new Error(`No contract with id "${id}". Known ids: ${known}`);
  }
  return found;
}
