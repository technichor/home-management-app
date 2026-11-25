import Papa from "papaparse";
import type { ParseError } from "./csv";

export interface ParsedListItem {
  text: string;
  quantity: string | null;
  notes: string | null;
}

export const LIST_ITEM_CSV_TEMPLATE = "*text,quantity,notes\n";

/**
 * Parse an append-only list-items CSV. Only `text` is required; `quantity` and
 * `notes` are optional and any other columns are ignored. Rows missing `text`
 * produce a row-level error (row numbers match the spreadsheet: header = row 1).
 */
export function parseListItemsCSV(csvText: string): {
  items: ParsedListItem[];
  errors: ParseError[];
} {
  const result = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().replace(/^\*/, "").toLowerCase(),
  });

  if (!result.meta.fields?.includes("text")) {
    return {
      items: [],
      errors: [{ row: 1, column: "text", message: 'Header row must include a "text" column' }],
    };
  }

  const items: ParsedListItem[] = [];
  const errors: ParseError[] = [];

  result.data.forEach((row, i) => {
    const text = (row["text"] ?? "").trim();
    if (!text) {
      errors.push({ row: i + 2, column: "text", message: "text is required" });
      return;
    }
    items.push({
      text,
      quantity: row["quantity"]?.trim() || null,
      notes: row["notes"]?.trim() || null,
    });
  });

  if (items.length === 0 && errors.length === 0) {
    errors.push({ row: 2, column: "text", message: "File has no item rows" });
  }

  return { items, errors };
}

/** The columns of an exported list (every kind of list), in order. Importing such a file reads text, quantity and notes. */
export const LIST_EXPORT_COLUMNS = ["text", "quantity", "notes", "url", "checked", "position"] as const;

export type ExportableListItem = { text: string; quantity: string | null; notes: string | null; url: string | null; checked: boolean };

/** A list's items as CSV, in the order given; `position` is 1 for the first row. */
export function listItemsToCSV(items: ExportableListItem[]): string {
  const data = items.map((item, i) => [item.text, item.quantity ?? "", item.notes ?? "", item.url ?? "", item.checked ? "true" : "false", i + 1]);
  // The header as the first row, so an empty list still has it.
  return Papa.unparse([[...LIST_EXPORT_COLUMNS], ...data]);
}

/** A date-stamped file name for an exported list: "Christmas gifts" on 2026-11-25 → christmas-gifts-2026-11-25.csv. */
export function listExportFileName(listName: string, date: string): string {
  const slug = listName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return `${slug || "list"}-${date}.csv`;
}
