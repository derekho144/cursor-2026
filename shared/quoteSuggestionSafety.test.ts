import { describe, expect, it } from "vitest";
import {
  applySafeItemPriceSuggestions,
  canApplyItemPriceSuggestion,
  isLearnedSuggestionAllowed,
  isPricingSuggestionCurrent,
  matchSuggestionRow,
  pricingSuggestionFingerprint,
  type PricingSuggestionScope,
  type SafeItemSuggestion,
  type SafeSuggestionLine,
} from "./quoteSuggestionSafety";

const line = (
  id: string,
  overrides: Partial<SafeSuggestionLine> = {}
): SafeSuggestionLine => ({
  id,
  description: "Product Photography",
  quantity: 20,
  category: "photography",
  unitPrice: 100,
  amount: 2000,
  ...overrides,
});
const suggestion = (
  overrides: Partial<SafeItemSuggestion> = {}
): SafeItemSuggestion => ({
  itemIndex: 0,
  description: "Product Photography",
  quantity: 20,
  category: "photography",
  suggestedUnitPrice: 130,
  matchedBy: "同名同分類同數量成交",
  ...overrides,
});
const scope = (
  overrides: Partial<PricingSuggestionScope> = {}
): PricingSuggestionScope => ({
  serviceType: "product",
  hours: null,
  crewSize: 1,
  shotCount: 20,
  durationPackage: null,
  leadSource: "Google",
  excludeQuoteId: 99,
  items: [line("a")],
  ...overrides,
});
const fingerprint = pricingSuggestionFingerprint(scope());

describe("QuoteForm suggestion request scope guard", () => {
  it("allows only a completed matching request and response", () => {
    expect(
      isPricingSuggestionCurrent({
        currentFingerprint: fingerprint,
        requestFingerprint: fingerprint,
        responseFingerprint: fingerprint,
        isFetching: false,
      })
    ).toBe(true);
  });
  it.each([
    [
      "debouncing",
      {
        currentFingerprint: "changed",
        requestFingerprint: fingerprint,
        responseFingerprint: fingerprint,
        isFetching: false,
      },
    ],
    [
      "old response",
      {
        currentFingerprint: fingerprint,
        requestFingerprint: fingerprint,
        responseFingerprint: "old",
        isFetching: false,
      },
    ],
    [
      "fetching",
      {
        currentFingerprint: fingerprint,
        requestFingerprint: fingerprint,
        responseFingerprint: fingerprint,
        isFetching: true,
      },
    ],
    [
      "placeholder",
      {
        currentFingerprint: fingerprint,
        requestFingerprint: fingerprint,
        responseFingerprint: fingerprint,
        isFetching: false,
        isPlaceholderData: true,
      },
    ],
    [
      "missing response",
      {
        currentFingerprint: fingerprint,
        requestFingerprint: fingerprint,
        isFetching: false,
      },
    ],
  ])("blocks %s suggestions", (_name, input) => {
    expect(isPricingSuggestionCurrent(input)).toBe(false);
  });
  it.each([
    ["service", { serviceType: "jewelry" }],
    ["hours", { hours: 4 }],
    ["crew", { crewSize: 2 }],
    ["shot count", { shotCount: 30 }],
    ["duration", { durationPackage: "half_day" }],
    ["source", { leadSource: "PRO360" }],
    ["editing ID", { excludeQuoteId: 100 }],
    ["row quantity", { items: [line("a", { quantity: 30 })] }],
    [
      "row description",
      { items: [line("a", { description: "Other Product" })] },
    ],
    ["row category", { items: [line("a", { category: "video" })] }],
    ["stable row identity", { items: [line("new")] }],
  ] satisfies Array<[string, Partial<PricingSuggestionScope>]>)(
    "fingerprints %s changes",
    (_name, change) => {
      expect(pricingSuggestionFingerprint(scope(change))).not.toBe(fingerprint);
    }
  );
  it("fingerprints reordered identical rows distinctly", () => {
    expect(
      pricingSuggestionFingerprint(scope({ items: [line("a"), line("b")] }))
    ).not.toBe(
      pricingSuggestionFingerprint(scope({ items: [line("b"), line("a")] }))
    );
  });
});

describe("QuoteForm stable row matching", () => {
  it("uses itemIndex for duplicate description rows, even when otherwise identical", () => {
    const rows = [line("a"), line("b")];
    expect(matchSuggestionRow(rows, rows, suggestion({ itemIndex: 1 }))).toBe(
      1
    );
  });
  it("does not count blank rows differently from the backend itemIndex", () => {
    const rows = [line("blank", { description: "" }), line("b")];
    expect(matchSuggestionRow(rows, rows, suggestion({ itemIndex: 1 }))).toBe(
      1
    );
  });
  it("locates a stable ID rather than applying to the first same description", () => {
    const requested = [line("a"), line("b")];
    expect(
      matchSuggestionRow(
        [requested[1], requested[0]],
        requested,
        suggestion({ itemIndex: 1 })
      )
    ).toBe(0);
  });
  it("fails closed for unindexed identical duplicate rows", () => {
    const rows = [line("a"), line("b")];
    expect(
      matchSuggestionRow(rows, rows, suggestion({ itemIndex: undefined }))
    ).toBeNull();
  });
  it("can safely match an older unindexed response by unique description, quantity and category", () => {
    const rows = [line("a", { quantity: 10 }), line("b")];
    expect(
      matchSuggestionRow(rows, rows, suggestion({ itemIndex: undefined }))
    ).toBe(1);
  });
  it.each([
    suggestion({ itemIndex: -1 }),
    suggestion({ itemIndex: 5 }),
    suggestion({ itemIndex: 0.5 }),
    suggestion({ quantity: 10 }),
    suggestion({ category: "video" }),
  ])("rejects invalid or changed row matching %j", item => {
    expect(matchSuggestionRow([line("a")], [line("a")], item)).toBeNull();
  });
  it("rejects a response for a deleted/replaced stable row", () => {
    expect(
      matchSuggestionRow([line("new")], [line("a")], suggestion())
    ).toBeNull();
  });
});

describe("QuoteForm waive-safe single and batch integration", () => {
  const transport = suggestion({
    description: "Transportation",
    quantity: 1,
    category: "transport",
    suggestedUnitPrice: 320,
    matchedBy: "固定營運規則",
  });
  const transportLine = (overrides: Partial<SafeSuggestionLine> = {}) =>
    line("t", {
      description: "Transportation",
      quantity: 1,
      category: "transport",
      unitPrice: 300,
      amount: 300,
      ...overrides,
    });
  it.each([
    ["zero price", { unitPrice: 0, amount: 0 }],
    ["human waiver", { unitPrice: 300, amount: 0 }],
    ["included", { isIncluded: true }],
    ["unselected option", { quantity: 0, amount: 0 }],
  ] satisfies Array<[string, Partial<SafeSuggestionLine>]>)(
    "never overwrites %s transport with fixed 320",
    (_name, overrides) => {
      const rows = [transportLine(overrides)];
      expect(canApplyItemPriceSuggestion(rows[0])).toBe(false);
      expect(
        applySafeItemPriceSuggestions({
          items: rows,
          requestedItems: rows,
          suggestions: [transport],
          scopeIsCurrent: true,
          learnedAllowed: false,
        })
      ).toEqual(rows);
    }
  );
  it("keeps zero/waived/included/option rows unchanged in mixed learned-price batch", () => {
    const rows = [
      line("paid"),
      line("waived", { amount: 0 }),
      line("zero", { unitPrice: 0, amount: 0 }),
      line("included", { isIncluded: true }),
      line("option", { quantity: 0, amount: 0 }),
    ];
    const suggestions = rows.map((row, itemIndex) =>
      suggestion({ itemIndex, quantity: row.quantity })
    );
    const next = applySafeItemPriceSuggestions({
      items: rows,
      requestedItems: rows,
      suggestions,
      scopeIsCurrent: true,
      learnedAllowed: true,
    });
    expect(next[0]).toMatchObject({ unitPrice: 130, amount: 2600 });
    expect(next.slice(1)).toEqual(rows.slice(1));
  });
  it("single-row and batch apply identical safe price to the selected stable row", () => {
    const rows = [line("a", { quantity: 10, amount: 1000 }), line("b")];
    const common = {
      items: rows,
      requestedItems: rows,
      suggestions: [suggestion({ itemIndex: 1 })],
      scopeIsCurrent: true,
      learnedAllowed: true,
    };
    expect(applySafeItemPriceSuggestions({ ...common, rowId: "b" })).toEqual(
      applySafeItemPriceSuggestions(common)
    );
    expect(applySafeItemPriceSuggestions(common)[0]).toEqual(rows[0]);
  });
  it("does not apply any suggestion while scope is stale", () => {
    const rows = [line("a")];
    expect(
      applySafeItemPriceSuggestions({
        items: rows,
        requestedItems: rows,
        suggestions: [suggestion()],
        scopeIsCurrent: false,
        learnedAllowed: true,
      })
    ).toBe(rows);
  });
  it("cannot bypass learned gate merely because price is finite", () => {
    const rows = [line("a")];
    expect(
      applySafeItemPriceSuggestions({
        items: rows,
        requestedItems: rows,
        suggestions: [suggestion()],
        scopeIsCurrent: true,
        learnedAllowed: false,
      })
    ).toEqual(rows);
  });
  it("explicit fixed operating-rule branch is manual reference even when learned gate is closed", () => {
    const rows = [transportLine()];
    expect(
      applySafeItemPriceSuggestions({
        items: rows,
        requestedItems: rows,
        suggestions: [transport],
        scopeIsCurrent: true,
        learnedAllowed: false,
      })[0]
    ).toMatchObject({ unitPrice: 320, amount: 320 });
  });
  it.each([NaN, Infinity, -1])("does not apply invalid price %s", price => {
    const rows = [line("a")];
    expect(
      applySafeItemPriceSuggestions({
        items: rows,
        requestedItems: rows,
        suggestions: [suggestion({ suggestedUnitPrice: price })],
        scopeIsCurrent: true,
        learnedAllowed: true,
      })
    ).toEqual(rows);
  });
  it("does not guess between conflicting suggestions for the same row", () => {
    const rows = [line("a")];
    expect(
      applySafeItemPriceSuggestions({
        items: rows,
        requestedItems: rows,
        suggestions: [suggestion(), suggestion({ suggestedUnitPrice: 200 })],
        scopeIsCurrent: true,
        learnedAllowed: true,
      })
    ).toEqual(rows);
  });
  it.each([
    { showSuggestion: false, confidence: "trusted" },
    { showSuggestion: true, confidence: "none" },
    { showSuggestion: true },
    undefined,
  ])("rejects insufficient overall learning confidence %j", value => {
    expect(isLearnedSuggestionAllowed(value)).toBe(false);
  });
  it.each(["advisory", "usable", "trusted"])(
    "permits explicitly shown learned %s reference",
    confidence => {
      expect(
        isLearnedSuggestionAllowed({ showSuggestion: true, confidence })
      ).toBe(true);
    }
  );
});
