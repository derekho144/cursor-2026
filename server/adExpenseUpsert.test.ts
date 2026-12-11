import { describe, expect, it } from "vitest";
import { adExpenseDuplicateIdsToDelete } from "./adExpenseUpsert";

describe("adExpenseDuplicateIdsToDelete", () => {
  it("returns empty when each platform/month appears once", () => {
    expect(
      adExpenseDuplicateIdsToDelete([
        { id: 1, platform: "google_ads", year: 2026, month: 11 },
        { id: 2, platform: "hellotoby", year: 2026, month: 11 },
        { id: 3, platform: "google_ads", year: 2026, month: 12 },
      ])
    ).toEqual([]);
  });

  it("keeps the highest id when concurrent sync created siblings", () => {
    // Concrete race: UI sync + scheduler both insert google_ads/2026/12
    expect(
      adExpenseDuplicateIdsToDelete([
        { id: 10, platform: "google_ads", year: 2026, month: 12 },
        { id: 11, platform: "google_ads", year: 2026, month: 12 },
        { id: 12, platform: "google_ads", year: 2026, month: 11 },
      ]).sort((a, b) => a - b)
    ).toEqual([10]);
  });

  it("deletes all but the newest across multiple duplicate groups", () => {
    expect(
      adExpenseDuplicateIdsToDelete([
        { id: 1, platform: "360pro", year: 2026, month: 1 },
        { id: 2, platform: "360pro", year: 2026, month: 1 },
        { id: 3, platform: "360pro", year: 2026, month: 1 },
        { id: 4, platform: "hellotoby", year: 2026, month: 1 },
        { id: 5, platform: "hellotoby", year: 2026, month: 1 },
      ]).sort((a, b) => a - b)
    ).toEqual([1, 2, 4]);
  });
});
