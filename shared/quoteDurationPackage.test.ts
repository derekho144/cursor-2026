import { describe, expect, it } from "vitest";
import { getDurationPackageWarning } from "./quoteDurationPackage";

describe("getDurationPackageWarning", () => {
  it("does not infer a package from one hour", () => {
    expect(getDurationPackageWarning(undefined, 1)).toBeNull();
  });

  it("warns when one hour is labelled as a full day", () => {
    expect(getDurationPackageWarning("full_day", 1)).toContain("誤把一日當成一小時");
  });

  it("accepts a normal full-day total", () => {
    expect(getDurationPackageWarning("full_day", 8)).toBeNull();
  });

  it("warns when hourly pricing is used for a long shoot", () => {
    expect(getDurationPackageWarning("hours", 6)).toContain("按小時");
  });

  it("does not reject multi-day totals based on total hours alone", () => {
    expect(getDurationPackageWarning("multi_day", 8)).toBeNull();
  });
});
