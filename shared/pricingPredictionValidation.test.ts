import { describe, expect, it } from "vitest";
import { pricingPredictionScopeFingerprint, pricingScopeCrewSize } from "./pricingPredictionScope";
import { summarizePredictionValidation, type PredictionValidationInput } from "./pricingPredictionValidation";
const version = "test-v1";
const row = (patch: Partial<PredictionValidationInput> = {}): PredictionValidationInput => ({quoteId:1,quoteNumber:"TEST",capturedAt:"2026-12-13T00:00:00Z",ruleVersion:version,status:"accepted",predictedNet:900,baselineNet:800,actualNet:1000,actualTotal:1320,scopeMatches:true,outcomeRecorded:true,cost:null,...patch});
describe("prospective validation (synthetic regression cases, not business evidence)", () => {
  it("does not invent validation results without new evidence", () => {
    const result = summarizePredictionValidation([], version);
    expect(result.totalSnapshots).toBe(0);
    expect(result.meanAbsoluteErrorPct).toBeNull();
    expect(result.acceptanceRate).toBeNull();
    expect(result.grossMarginPct).toBeNull();
    expect(result.improvementStatus).toContain("尚未證明");
  });
  it("evaluates accepted prices only and counts rejection separately", () => {
    const result = summarizePredictionValidation([row(),row({quoteId:2,status:"rejected"})],version);
    expect(result.evaluatedCount).toBe(1);
    expect(result.meanAbsoluteErrorPct).toBe(10);
    expect(result.baselineMeanAbsoluteErrorPct).toBe(20);
    expect(result.acceptanceRate).toBe(50);
    expect(result.rows[1].errorPct).toBeNull();
  });
  it("does not use changed scope, missing outcome, or a previous rules version", () => {
    const result=summarizePredictionValidation([row({scopeMatches:false}),row({quoteId:2,outcomeRecorded:false}),row({quoteId:3,ruleVersion:"old"})],version);
    expect(result.evaluatedCount).toBe(0);
    expect(result.scopeMismatchCount).toBe(1);
    expect(result.pendingCount).toBe(1);
    expect(result.previousVersionSnapshots).toBe(1);
  });
  it("compares baseline and model on exactly the same paired accepted samples", () => {
    const result=summarizePredictionValidation([row(),row({quoteId:2,baselineNet:null,predictedNet:100})],version);
    expect(result.pairedComparisonCount).toBe(1);
    expect(result.meanAbsoluteErrorPct).toBe(10);
    expect(result.baselineMeanAbsoluteErrorPct).toBe(20);
  });
  it("requires at least eight paired outcomes and observed improvement", () => {
    const input=Array.from({length:8},(_,i)=>row({quoteId:i+1}));
    expect(summarizePredictionValidation(input.slice(0,7),version).improvementStatus).toContain("不足");
    expect(summarizePredictionValidation(input,version).improvementStatus).toContain("較基準低");
  });
  it("does not assume missing cost is zero and labels partial recorded costs", () => {
    expect(summarizePredictionValidation([row()],version).costCoverageCount).toBe(0);
    const result=summarizePredictionValidation([row({cost:660})],version);
    expect(result.grossMarginPct).toBe(50);
    expect(result.costNote).toContain("不是完整毛利");
  });
});
describe("scope fingerprint",()=>{
  const base={serviceType:"product",shotCount:20,crewPhotographers:1,items:[{description:"White Background Product Photoshoot",quantity:20,category:"photographer_crew",unitPrice:110,amount:2200}]};
  it("allows a monetary outcome without rewriting scope",()=>{
    expect(pricingPredictionScopeFingerprint(base)).toBe(pricingPredictionScopeFingerprint({...base,items:[{...base.items[0],unitPrice:150,amount:3000}]}));
  });
  it("detects service, quantity, platform, currency and all crew-role changes",()=>{
    for(const patch of [{serviceType:"jewelry"},{shotCount:21},{leadSource:"Google"},{currency:"USD"},{crewSetAssistants:1}]) expect(pricingPredictionScopeFingerprint({...base,...patch})).not.toBe(pricingPredictionScopeFingerprint(base));
    expect(pricingScopeCrewSize({...base,crewLightingTechnicians:1,crewSoundAssistants:2})).toBe(4);
  });
  it("detects duplicate lines and ignores harmless ordering",()=>{
    const extra={description:"Transportation Fee",quantity:1,category:"transport"};
    expect(pricingPredictionScopeFingerprint({...base,items:[...base.items,extra]})).toBe(pricingPredictionScopeFingerprint({...base,items:[extra,...base.items]}));
    expect(pricingPredictionScopeFingerprint({...base,items:[...base.items,...base.items]})).not.toBe(pricingPredictionScopeFingerprint(base));
  });
});
