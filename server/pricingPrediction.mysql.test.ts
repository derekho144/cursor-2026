import fs from "node:fs/promises";
import mysql, { type Connection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { quotes, quoteItems, pricingPredictions, pricingPredictionOutcomes } from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { pricingPredictionScopeFingerprint } from "../shared/pricingPredictionScope";

const shared = vi.hoisted(() => ({db: null as any}));
vi.mock("./db", () => ({
  getDb: async () => shared.db,
  getQuoteById: async (id: number) => {
    const [quote] = await shared.db.select().from(quotes).where(eq(quotes.id, id));
    if (!quote) return null;
    const items = await shared.db.select().from(quoteItems).where(eq(quoteItems.quoteId,id));
    return {...quote,items};
  },
}));
import { prepareNewQuotePrediction, savePreparedQuotePrediction, recordQuotePricingOutcome, getPricingPredictionValidation } from "./pricingPrediction";

// Explicit opt-in. All fixture writes use connection-local TEMPORARY tables only.
const enabled = process.env.PRICING_TEMP_MYSQL_TEST === "1";
describe.skipIf(!enabled)("prospective pricing persistence using MySQL temporary tables", () => {
  let connection: Connection;
  const input = {serviceType:"jewelry",shotCount:24,currency:"HKD",items:[{description:"Jewelry Photoshoot",quantity:24,unitPrice:250,amount:6000,category:"photographer_crew"}]};
  beforeAll(async () => {
    connection=await mysql.createConnection(process.env.DATABASE_URL!);
    // Names shadow the live tables ONLY on this one connection. No live schema DDL.
    for(const table of ["quotes","quote_items","quote_costs"]) await connection.query(`CREATE TEMPORARY TABLE \`${table}\` LIKE \`${table}\``);
    const migration=await fs.readFile(new URL("../drizzle/0075_pricing_prediction_evidence.sql", import.meta.url),"utf8");
    for(const stmt of migration.replace(/--> statement-breakpoint/g, "").split(";").map(s=>s.trim()).filter(Boolean)) await connection.query(stmt.replace("CREATE TABLE IF NOT EXISTS","CREATE TEMPORARY TABLE"));
    shared.db=drizzle(connection);
  },30000);
  afterAll(async () => { if(connection) await connection.end(); });
  it("saves BEFORE outcomes, keeps immutable prediction and excludes self",async()=>{
    const prepared=await prepareNewQuotePrediction(input);
    expect(prepared).not.toBeNull();
    expect(prepared!.sampleQuoteIds).toEqual([]);
    expect(prepared!.baselineNet).toBe("6000.00");
    expect(prepared!.predictedNet).toBe("6000.00");
    await shared.db.insert(quotes).values({id:1,quoteNumber:"TEMP-ONLY-1",clientName:"Temporary test",serviceType:"jewelry",shotCount:24,total:"5400",subtotal:"6000",status:"draft"});
    await shared.db.insert(quoteItems).values({quoteId:1,description:input.items[0].description,quantity:"24",unitPrice:"250",amount:"6000",category:"photographer_crew"});
    expect(await savePreparedQuotePrediction(1,prepared)).toBe(true);
    expect(await recordQuotePricingOutcome(1)).toBe(false);
    const before=await getPricingPredictionValidation();
    expect(before.evaluatedCount).toBe(0);
    expect(before.pendingCount).toBe(1);
    await shared.db.update(quotes).set({status:"accepted"}).where(eq(quotes.id,1));
    expect(await recordQuotePricingOutcome(1)).toBe(true);
    const after=await getPricingPredictionValidation();
    expect(after.evaluatedCount).toBe(1);
    expect(after.rows[0].actualNet).toBe(5400);
    expect(after.rows[0].errorPct).toBe(11.1);
    // Re-saving original prediction is refused; later price edits do not rewrite first outcome.
    await expect(savePreparedQuotePrediction(1,{...prepared!,predictedNet:"100"})).rejects.toThrow();
    await shared.db.update(quotes).set({total:"1",status:"rejected"}).where(eq(quotes.id,1));
    await recordQuotePricingOutcome(1);
    const [outcome]=await shared.db.select().from(pricingPredictionOutcomes).where(eq(pricingPredictionOutcomes.quoteId,1));
    expect(outcome.status).toBe("accepted");
    expect(Number(outcome.actualNet)).toBe(5400);
    const [original]=await shared.db.select().from(pricingPredictions).where(eq(pricingPredictions.quoteId,1));
    expect(Number(original.predictedNet)).toBe(6000);
  },30000);
  it("never captures an already terminal historical quote",async()=>{
    expect(await prepareNewQuotePrediction({...input,status:"accepted"})).toBeNull();
    expect(await prepareNewQuotePrediction({...input,status:"rejected"})).toBeNull();
  });
  it("records changed scope without counting it as validation",async()=>{
    const prepared=await prepareNewQuotePrediction(input);
    await shared.db.insert(quotes).values({id:2,quoteNumber:"TEMP-ONLY-2",clientName:"Temporary test",serviceType:"jewelry",shotCount:30,total:"5400",status:"accepted"});
    await shared.db.insert(quoteItems).values({quoteId:2,description:input.items[0].description,quantity:"30",unitPrice:"250",amount:"7500",category:"photographer_crew"});
    await savePreparedQuotePrediction(2,prepared);
    await recordQuotePricingOutcome(2);
    const result=await getPricingPredictionValidation();
    expect(result.scopeMismatchCount).toBe(1);
    expect(result.evaluatedCount).toBe(1);
  },30000);
});
