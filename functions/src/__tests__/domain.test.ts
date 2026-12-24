// The connector copies pure helpers from shared/src; keep them identical.
import { describe, expect, it } from "vitest";
import * as copy from "../mcp/domain";
import * as groceryList from "../../../shared/src/groceryList";
import * as searchTokens from "../../../shared/src/searchTokens";
import * as catalogCore from "../../../shared/src/catalogCore";

describe("copied shared helpers", () => {
  it("has the same categories", () => {
    expect(copy.GROCERY_CATEGORIES).toEqual(groceryList.GROCERY_CATEGORIES);
    expect(copy.LEGACY_CATEGORY_ALIASES).toEqual(groceryList.LEGACY_CATEGORY_ALIASES);
    for (const order of [null, ["misc", "fruits", "bogus"]]) {
      expect(copy.normalizeCategoryOrder(order)).toEqual(groceryList.normalizeCategoryOrder(order));
    }
  });

  it("slugs and tokenizes the same way", () => {
    for (const text of ["Lemons", "  Trader Joe's  Cocoa & Puffs ", "½ lb. jalapeños", "!!"]) {
      expect(copy.normalizeText(text)).toBe(searchTokens.normalizeText(text));
      expect(copy.tokenize(text)).toEqual(searchTokens.tokenize(text));
      expect(copy.catalogIdForText(text)).toBe(catalogCore.catalogIdForText(text));
    }
  });
});
