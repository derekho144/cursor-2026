import { describe, expect, it } from "vitest";
import { clientNamesCompatibleForMerge } from "./db";

describe("clientNamesCompatibleForMerge", () => {
  it("allows merge when names match ignoring case/space", () => {
    expect(clientNamesCompatibleForMerge("Alice Chan", "alice chan")).toBe(true);
    expect(clientNamesCompatibleForMerge("  Bob  ", "Bob")).toBe(true);
  });

  it("rejects phone/email reuse when names clearly differ", () => {
    expect(clientNamesCompatibleForMerge("Alice Chan", "Bob Wong")).toBe(false);
  });

  it("allows merge when either side lacks a name (blank fill-in)", () => {
    expect(clientNamesCompatibleForMerge("", "Bob")).toBe(true);
    expect(clientNamesCompatibleForMerge("Alice", "")).toBe(true);
    expect(clientNamesCompatibleForMerge(null, "Bob")).toBe(true);
  });
});
