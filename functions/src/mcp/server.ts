import {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js";
import {z} from "zod";
import {GROCERY_CATEGORIES} from "./domain";
import {addItems, getList, ListError, removeItems, setChecked, updateItem} from "./list";

const json = (value: unknown) => ({
  content: [{type: "text" as const, text: JSON.stringify(value)}],
});

/**
 * Turn actionable errors into tool errors Claude can read and recover from.
 *
 * @param {Promise<unknown>} work - The operation.
 * @return {Promise<object>} the tool result.
 */
async function result(work: Promise<unknown>) {
  try {
    return json(await work);
  } catch (err) {
    if (err instanceof ListError) return {...json({error: err.message}), isError: true};
    throw err;
  }
}

const text = z.string().trim().min(1).max(280).describe("Item name, e.g. \"Lemons\"");
const quantity = z.number().int().min(1).max(999);
const category = z.enum(GROCERY_CATEGORIES).describe("Aisle");
const stores = z.array(z.string().max(120)).max(20).describe("Stores that carry it, from get_list");
const ids = z.array(z.string().max(128)).min(1).max(200).describe("Item ids from get_list");

/**
 * @param {string} uid - The authenticated user every tool is scoped to.
 * @return {McpServer} a server exposing the household grocery list.
 */
export function buildServer(uid: string): McpServer {
  const server = new McpServer({name: "Grocery", version: "1.0.0"});

  server.registerTool("get_list", {
    title: "Get the grocery list",
    description: "The household's shared grocery list in aisle order, plus its stores. " +
      "Checked (already bought) items are left out unless includeChecked is true.",
    inputSchema: {
      store: z.string().max(120).optional().describe("Only items to get at this store"),
      includeChecked: z.boolean().optional(),
    },
    annotations: {readOnlyHint: true, openWorldHint: false},
  }, (args) => result(getList(uid, args)));

  server.registerTool("add_items", {
    title: "Add to the grocery list",
    description: "Add items to the shared list. Set category on new items; omit quantity and " +
      "stores unless the user gave them, so the household's remembered defaults apply. " +
      "Items already on the list are returned as alreadyOnList and left unchanged.",
    inputSchema: {
      items: z.array(z.object({
        text,
        quantity: quantity.optional(),
        category: category.optional(),
        stores: stores.optional(),
      })).min(1).max(100),
    },
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false},
  }, ({items}) => result(addItems(uid, items)));

  server.registerTool("update_item", {
    title: "Edit a grocery item",
    description: "Change the name, quantity, aisle or stores of one item.",
    inputSchema: {
      id: z.string().max(128).describe("Item id from get_list"),
      text: text.optional(),
      quantity: quantity.optional(),
      category: category.optional(),
      stores: stores.optional(),
    },
    annotations: {readOnlyHint: false, destructiveHint: true, openWorldHint: false},
  }, ({id, ...patch}) => result(updateItem(uid, id, patch)));

  server.registerTool("set_items_checked", {
    title: "Check off grocery items",
    description: "Mark items as bought (checked: true) or put them back (checked: false).",
    inputSchema: {ids, checked: z.boolean()},
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false},
  }, (args) => result(setChecked(uid, args.ids, args.checked)));

  server.registerTool("remove_items", {
    title: "Remove grocery items",
    description: "Permanently delete items from the shared list. " +
      "For things that were bought, use set_items_checked instead.",
    inputSchema: {ids},
    annotations: {readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false},
  }, (args) => result(removeItems(uid, args.ids)));

  return server;
}
