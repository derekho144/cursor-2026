import { isQuoteSectionHeader, isQuoteWaivedPrice } from "./quoteSectionB";

/** Client-only row identity: never used as a training example or persisted snapshot. */
export type SuggestionScopeItem = {
  id: string;
  description: string;
  quantity: number;
  category?: string | null;
};

export type PricingSuggestionScope = {
  serviceType: string;
  hours: number | null;
  crewSize: number | null;
  shotCount: number | null;
  durationPackage: string | null;
  leadSource: string | null;
  excludeQuoteId?: number;
  items: SuggestionScopeItem[];
};

export function pricingSuggestionFingerprint(
  scope: PricingSuggestionScope
): string {
  return JSON.stringify({
    serviceType: scope.serviceType,
    hours: scope.hours,
    crewSize: scope.crewSize,
    shotCount: scope.shotCount,
    durationPackage: scope.durationPackage,
    leadSource: scope.leadSource,
    excludeQuoteId: scope.excludeQuoteId ?? null,
    items: scope.items.map(item => ({
      id: item.id,
      description: item.description,
      quantity: item.quantity,
      category: item.category || null,
    })),
  });
}

/** All three identities must agree, including while the item debounce is pending. */
export function isPricingSuggestionCurrent(input: {
  currentFingerprint: string;
  requestFingerprint: string;
  responseFingerprint?: string;
  isFetching: boolean;
  isPlaceholderData?: boolean;
}): boolean {
  return (
    !input.isFetching &&
    !input.isPlaceholderData &&
    input.currentFingerprint === input.requestFingerprint &&
    input.requestFingerprint === input.responseFingerprint
  );
}

export type SafeSuggestionLine = SuggestionScopeItem & {
  unitPrice: number;
  amount: number;
  isIncluded?: boolean;
};

export type SafeItemSuggestion = {
  itemIndex?: number;
  description: string;
  quantity: number;
  category?: string | null;
  suggestedUnitPrice: number;
  matchedBy: string;
};

/** Fixed operating prices are manual-review references, not trusted learned prices. */
export function isFixedItemSuggestion(suggestion: SafeItemSuggestion): boolean {
  return suggestion.matchedBy === "固定營運規則";
}

export function isLearnedSuggestionAllowed(
  input:
    | {
        showSuggestion?: boolean;
        confidence?: string;
      }
    | undefined
): boolean {
  return (
    input?.showSuggestion === true &&
    !!input.confidence &&
    input.confidence !== "none"
  );
}

/** Do not turn an included, waived, zero-priced or unselected line into a charge. */
export function canApplyItemPriceSuggestion(line: SafeSuggestionLine): boolean {
  return (
    !isQuoteSectionHeader(line.description) &&
    !line.isIncluded &&
    Number.isFinite(line.quantity) &&
    line.quantity > 0 &&
    Number.isFinite(line.unitPrice) &&
    line.unitPrice > 0 &&
    Number.isFinite(line.amount) &&
    line.amount > 0 &&
    !isQuoteWaivedPrice(line.unitPrice, line.amount, line.quantity)
  );
}

function matchesSuggestion(
  line: SuggestionScopeItem,
  suggestion: SafeItemSuggestion
): boolean {
  return (
    line.description.trim() === suggestion.description.trim() &&
    line.quantity === suggestion.quantity &&
    (suggestion.category == null ||
      (line.category || null) === (suggestion.category || null))
  );
}

/** Prefer backend itemIndex, then resolve to a stable client row ID. Ambiguity fails closed. */
export function matchSuggestionRow(
  currentItems: SafeSuggestionLine[],
  requestedItems: SuggestionScopeItem[],
  suggestion: SafeItemSuggestion
): number | null {
  let requested: SuggestionScopeItem | undefined;
  if (suggestion.itemIndex != null) {
    if (!Number.isInteger(suggestion.itemIndex) || suggestion.itemIndex < 0)
      return null;
    requested = requestedItems[suggestion.itemIndex];
    if (!requested || !matchesSuggestion(requested, suggestion)) return null;
  } else {
    const candidates = requestedItems.filter(line =>
      matchesSuggestion(line, suggestion)
    );
    if (candidates.length !== 1) return null;
    requested = candidates[0];
  }
  const index = currentItems.findIndex(line => line.id === requested!.id);
  const current = currentItems[index];
  if (
    !current ||
    !matchesSuggestion(current, suggestion) ||
    current.description !== requested.description ||
    current.quantity !== requested.quantity ||
    (current.category || null) !== (requested.category || null)
  )
    return null;
  return index;
}

export function applySafeItemPriceSuggestion<T extends SafeSuggestionLine>(
  line: T,
  suggestion: SafeItemSuggestion
): T {
  if (
    !canApplyItemPriceSuggestion(line) ||
    !Number.isFinite(suggestion.suggestedUnitPrice) ||
    suggestion.suggestedUnitPrice < 0
  )
    return line;
  return {
    ...line,
    unitPrice: suggestion.suggestedUnitPrice,
    amount: suggestion.suggestedUnitPrice * line.quantity,
  };
}

/** Same fail-closed pipeline for a single row and a batch; no mutation or I/O. */
export function applySafeItemPriceSuggestions<
  T extends SafeSuggestionLine,
>(input: {
  items: T[];
  requestedItems: SuggestionScopeItem[];
  suggestions: SafeItemSuggestion[];
  scopeIsCurrent: boolean;
  learnedAllowed: boolean;
  rowId?: string;
}): T[] {
  if (!input.scopeIsCurrent) return input.items;
  const hits = new Map<string, SafeItemSuggestion>();
  const ambiguous = new Set<string>();
  for (const suggestion of input.suggestions) {
    if (!input.learnedAllowed && !isFixedItemSuggestion(suggestion)) continue;
    const index = matchSuggestionRow(
      input.items,
      input.requestedItems,
      suggestion
    );
    if (index == null) continue;
    const id = input.items[index].id;
    if (hits.has(id)) ambiguous.add(id);
    hits.set(id, suggestion);
  }
  return input.items.map(line => {
    if (
      (input.rowId != null && input.rowId !== line.id) ||
      ambiguous.has(line.id)
    )
      return line;
    const suggestion = hits.get(line.id);
    return suggestion ? applySafeItemPriceSuggestion(line, suggestion) : line;
  });
}
