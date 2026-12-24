/**
 * Grocery list reads and writes for the connector. The admin SDK bypasses
 * firestore.rules, so membership and field limits are enforced here — keep
 * them in step with the rules.
 *
 * Writes mirror web/src/lib/items.ts and web/src/lib/catalog.ts, so an item
 * added by Claude behaves like one typed into the app.
 */
import {FieldValue, getFirestore} from "firebase-admin/firestore";
import type {DocumentData, DocumentReference} from "firebase-admin/firestore";
import {
  catalogIdForText,
  GroceryCategory,
  normalizeCategory,
  normalizeCategoryOrder,
  normalizeText,
  tokenize,
} from "./domain";

/** A problem the user can act on; its message is shown to Claude. */
export class ListError extends Error {}

export type NewItem = {
  text: string;
  quantity?: number;
  category?: GroceryCategory;
  stores?: string[];
};

export type ItemPatch = {
  text?: string;
  quantity?: number;
  category?: GroceryCategory;
  stores?: string[];
};

type Household = {
  ref: DocumentReference;
  name: string;
  stores: string[];
  categoryOrder: GroceryCategory[];
};

/**
 * Resolve the user's household. Checked on every call, so leaving or being
 * removed from a household cuts off access straight away.
 *
 * @param {string} uid - The authenticated user.
 * @return {Promise<Household>} the household they belong to.
 */
async function requireHousehold(uid: string): Promise<Household> {
  const db = getFirestore();
  const householdId = (await db.collection("users").doc(uid).get()).get("householdId");
  if (typeof householdId === "string" && householdId) {
    const ref = db.collection("households").doc(householdId);
    const data = (await ref.get()).data();
    if (data && Array.isArray(data.memberIds) && data.memberIds.includes(uid)) {
      return {
        ref,
        name: data.name,
        stores: data.stores ?? [],
        categoryOrder: normalizeCategoryOrder(data.categoryOrder),
      };
    }
  }
  throw new ListError("You're not in a household yet. Open the Grocery app to create or join one.");
}

/**
 * Map store names to the household's own spelling.
 *
 * @param {Household} household - The caller's household.
 * @param {string[]} stores - Requested store names, any case.
 * @return {string[]} deduplicated canonical names.
 */
function canonicalStores(household: Household, stores: string[]): string[] {
  const result = stores.map((store) => {
    const match = household.stores.find((s) => normalizeText(s) === normalizeText(store));
    if (!match) {
      throw new ListError(`Unknown store "${store}". Stores are: ${household.stores.join(", ")}.`);
    }
    return match;
  });
  return [...new Set(result)];
}

const view = (id: string, data: DocumentData) => ({
  id,
  text: data.text as string,
  quantity: data.quantity as number,
  category: normalizeCategory(data.category),
  stores: (data.stores ?? []) as string[],
  checked: data.checked as boolean,
});

/**
 * @param {string} uid - The authenticated user.
 * @param {object} options - Filters.
 * @return {Promise<object>} the list in the household's aisle order.
 */
export async function getList(uid: string, options: {includeChecked?: boolean; store?: string} = {}) {
  const household = await requireHousehold(uid);
  const store = options.store ? canonicalStores(household, [options.store])[0] : undefined;
  const snap = await household.ref.collection("items").orderBy("addedAt", "asc").get();
  const aisle = (c: GroceryCategory) => household.categoryOrder.indexOf(c);
  const items = snap.docs
    .map((d) => view(d.id, d.data()))
    .filter((i) => options.includeChecked || !i.checked)
    // Like the app's store filter, items with no store show under every store.
    .filter((i) => !store || i.stores.length === 0 || i.stores.includes(store))
    .sort((a, b) => aisle(a.category) - aisle(b.category));
  return {
    household: household.name,
    stores: household.stores,
    aisleOrder: household.categoryOrder,
    items,
  };
}

/**
 * Remember the latest aisle, stores and quantity for autocomplete. Failures
 * are logged and ignored: the item itself is the source of truth.
 *
 * @param {Household} household - The caller's household.
 * @param {object} item - The item as written.
 */
async function remember(
  household: Household,
  item: {text: string; category: GroceryCategory; stores: string[]; quantity: number},
): Promise<void> {
  const id = catalogIdForText(item.text);
  if (!id) return;
  try {
    // merge keeps preferredUnit, which only the app sets.
    await household.ref.collection("catalog").doc(id).set({
      text: item.text,
      textLower: item.text.toLowerCase(),
      searchTokens: tokenize(item.text),
      defaultCategory: item.category,
      defaultStores: item.stores,
      defaultQuantity: item.quantity,
      timesUsed: FieldValue.increment(1),
      lastUsedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
  } catch (err) {
    console.warn("catalog upsert failed", err);
  }
}

/**
 * Add items, skipping any already on the list and unchecked. Omitted fields
 * come from the household's catalog.
 *
 * @param {string} uid - The authenticated user.
 * @param {NewItem[]} items - Items to add.
 * @return {Promise<object>} what was added and what was already there.
 */
export async function addItems(uid: string, items: NewItem[]) {
  const household = await requireHousehold(uid);
  const requested = items.map((item) => ({
    ...item,
    text: item.text.trim(),
    stores: item.stores && canonicalStores(household, item.stores),
  }));
  const catalog = household.ref.collection("catalog");
  const remembered = new Map<string, DocumentData>();
  for (const {text} of requested) {
    const id = catalogIdForText(text);
    const data = id ? (await catalog.doc(id).get()).data() : undefined;
    if (data) remembered.set(normalizeText(text), data);
  }

  const col = household.ref.collection("items");
  const result = await getFirestore().runTransaction(async (tx) => {
    const open = await tx.get(col.where("checked", "==", false));
    const onList = new Map(open.docs.map((d) => [normalizeText(d.get("text")), view(d.id, d.data())]));
    const added: ReturnType<typeof view>[] = [];
    const alreadyOnList: ReturnType<typeof view>[] = [];
    for (const item of requested) {
      const key = normalizeText(item.text);
      const existing = onList.get(key);
      if (existing) {
        alreadyOnList.push(existing);
        continue;
      }
      const defaults = remembered.get(key);
      const fields = {
        text: item.text,
        quantity: (item.quantity ?? defaults?.defaultQuantity ?? 1) as number,
        category: item.category ?? normalizeCategory(defaults?.defaultCategory),
        stores: item.stores ?? (defaults?.defaultStores as string[] | undefined) ?? [],
      };
      const ref = col.doc();
      tx.set(ref, {
        ...fields,
        checked: false,
        checkedBy: null,
        checkedAt: null,
        addedBy: uid,
        addedAt: FieldValue.serverTimestamp(),
        source: "manual",
        sourceRef: null,
      });
      const row = view(ref.id, {...fields, checked: false});
      onList.set(key, row);
      added.push(row);
    }
    return {added, alreadyOnList};
  });
  await Promise.all(result.added.map((item) => remember(household, item)));
  return result;
}

/**
 * @param {string} uid - The authenticated user.
 * @param {string} id - Item id.
 * @param {ItemPatch} patch - Fields to change.
 * @return {Promise<object>} the item after the change.
 */
export async function updateItem(uid: string, id: string, patch: ItemPatch) {
  const household = await requireHousehold(uid);
  const next: ItemPatch = {};
  if (patch.text !== undefined) next.text = patch.text.trim();
  if (patch.quantity !== undefined) next.quantity = patch.quantity;
  if (patch.category !== undefined) next.category = patch.category;
  if (patch.stores !== undefined) next.stores = canonicalStores(household, patch.stores);
  if (Object.keys(next).length === 0) throw new ListError("Nothing to change.");

  const [doc] = await findItems(household, [id]);
  if (!doc) throw new ListError("Item not found. Call get_list for current ids.");
  await doc.ref.update(next);
  const item = view(id, {...doc.data(), ...next});
  await remember(household, item);
  return item;
}

/**
 * @param {Household} household - The caller's household.
 * @param {string[]} ids - Item ids.
 * @return {Promise<object[]>} snapshots of the ids that exist.
 */
async function findItems(household: Household, ids: string[]) {
  // A slash would address a different document path.
  const valid = [...new Set(ids)].filter((id) => id && !id.includes("/"));
  if (valid.length === 0) return [];
  const col = household.ref.collection("items");
  const docs = await getFirestore().getAll(...valid.map((id) => col.doc(id)));
  return docs.filter((d) => d.exists);
}

/**
 * @param {string} uid - The authenticated user.
 * @param {string[]} ids - Item ids.
 * @param {boolean} checked - Whether the items are got.
 * @return {Promise<object>} the items changed and the ids not found.
 */
export async function setChecked(uid: string, ids: string[], checked: boolean) {
  const household = await requireHousehold(uid);
  const docs = await findItems(household, ids);
  const batch = getFirestore().batch();
  docs.forEach((d) => batch.update(d.ref, {
    checked,
    checkedBy: checked ? uid : null,
    checkedAt: checked ? FieldValue.serverTimestamp() : null,
  }));
  await batch.commit();
  return {
    updated: docs.map((d) => view(d.id, {...d.data(), checked})),
    notFound: ids.filter((id) => !docs.some((d) => d.id === id)),
  };
}

/**
 * @param {string} uid - The authenticated user.
 * @param {string[]} ids - Item ids.
 * @return {Promise<object>} the items removed and the ids not found.
 */
export async function removeItems(uid: string, ids: string[]) {
  const household = await requireHousehold(uid);
  const docs = await findItems(household, ids);
  const batch = getFirestore().batch();
  docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
  return {
    removed: docs.map((d) => view(d.id, d.data() as DocumentData)),
    notFound: ids.filter((id) => !docs.some((d) => d.id === id)),
  };
}
