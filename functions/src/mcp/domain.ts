/**
 * Copy of the pure helpers in shared/src (groceryList.ts, searchTokens.ts,
 * catalogCore.ts). Functions deploys on its own with npm, so it can't import
 * the pnpm workspace package. __tests__/domain.test.ts fails if they drift.
 */
/**
 * The eleven aisle categories.
 *
 * Grocery started with RecipeTracker's ten categories + `freezer`, then
 * diverged: `fruits` + `vegetables` merged into `produce`, and
 * `canned-goods` was added.
 * Documents written before that change still carry the old slugs —
 * run every stored / imported category through `normalizeCategory`
 * (and household orders through `normalizeCategoryOrder`) on read.
 *
 * Order here is the **canonical store-walk order** — perishables
 * first, pantry + paper + freezer + misc last. This array doubles as
 * the seeded default for `households/{id}.categoryOrder` on creation.
 *
 * Aligned with the design system's `CATEGORIES` array in
 * `design-system/project/components/grocery/categories.js`.
 */
export const GROCERY_CATEGORIES = [
  "produce",
  "meats",
  "dairy",
  "cheeses",
  "baking-and-dry-goods",
  "canned-goods",
  "bread-and-crackers",
  "beverages",
  "paper-goods",
  "freezer",
  "misc",
] as const;

export type GroceryCategory = (typeof GROCERY_CATEGORIES)[number];

/**
 * Retired slugs → their replacement. Existing Firestore docs and
 * RecipeTracker meal-plan payloads (which still emit its original ten
 * categories) use these.
 */
export const LEGACY_CATEGORY_ALIASES = {
  "fruits": "produce",
  "vegetables": "produce",
} as const satisfies Record<string, GroceryCategory>;

export type LegacyGroceryCategory = keyof typeof LEGACY_CATEGORY_ALIASES;

const CATEGORY_SET: ReadonlySet<string> = new Set(GROCERY_CATEGORIES);

export function isGroceryCategory(value: unknown): value is GroceryCategory {
  return typeof value === "string" && CATEGORY_SET.has(value);
}

/**
 * Map any stored / imported category to a current slug. Legacy slugs
 * resolve via `LEGACY_CATEGORY_ALIASES`; anything unrecognized falls
 * back to `misc`.
 */
export function normalizeCategory(value: unknown): GroceryCategory {
  if (isGroceryCategory(value)) return value;
  if (typeof value === "string" && Object.hasOwn(LEGACY_CATEGORY_ALIASES, value)) {
    return LEGACY_CATEGORY_ALIASES[value as LegacyGroceryCategory];
  }
  return "misc";
}

/**
 * Normalize a household's saved `categoryOrder`: legacy slugs are
 * mapped (merged categories collapse to the first occurrence), unknown
 * entries are dropped, and any current category missing from the saved
 * order is inserted right after its nearest canonical predecessor —
 * so a new aisle lands where the default order would put it without
 * disturbing the user's customizations.
 */
export function normalizeCategoryOrder(
  order: readonly unknown[] | null | undefined,
): GroceryCategory[] {
  const result: GroceryCategory[] = [];
  for (const raw of order ?? []) {
    if (!isGroceryCategory(raw)
      && !(typeof raw === "string" && Object.hasOwn(LEGACY_CATEGORY_ALIASES, raw))) {
      continue;
    }
    const c = normalizeCategory(raw);
    if (!result.includes(c)) result.push(c);
  }
  GROCERY_CATEGORIES.forEach((c, canonicalIdx) => {
    if (result.includes(c)) return;
    let insertAt = 0;
    for (let i = canonicalIdx - 1; i >= 0; i--) {
      const at = result.indexOf(GROCERY_CATEGORIES[i]!);
      if (at !== -1) {
        insertAt = at + 1;
        break;
      }
    }
    result.splice(insertAt, 0, c);
  });
  return result;
}

const STOPWORDS = new Set(["the", "a", "an", "and", "&", "of"]);

/**
 * Produce prefix-tokens for a single text string.
 *
 * - Lowercased
 * - Apostrophes stripped, then non-alnum runs replaced with spaces
 * - Tokens of length < 2 dropped
 * - Common stopwords ("the", "a", "and") dropped
 * - For each remaining word, emit every prefix of length 2..min(word, 12)
 *
 * Returns a deduped array, sorted for stable Firestore writes.
 */
export function tokenize(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/['']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned) return [];
  const words = cleaned.split(/\s+/).filter((w) => w.length >= 2 && !STOPWORDS.has(w));
  const tokens = new Set<string>();
  for (const w of words) {
    const cap = Math.min(w.length, 12);
    for (let i = 2; i <= cap; i++) tokens.add(w.slice(0, i));
  }
  return [...tokens].sort();
}

/**
 * Normalize free-text into the catalog's `textLower` key. Used both
 * as a stable id (after slug-ifying) and as the prefix-match anchor
 * when no token search is needed.
 */
export function normalizeText(text: string): string {
  return text.toLowerCase().trim().replace(/\s+/g, " ");
}

/**
 * Deterministic doc id for a catalog entry. Lowercase, dashed slug
 * of the item text. Two writes for the same conceptual item ("Lemons"
 * and "lemons") land on the same doc so timesUsed / defaults merge.
 */
export function catalogIdForText(text: string): string {
  const normalized = normalizeText(text);
  const slug = normalized
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 200);
  return slug;
}
