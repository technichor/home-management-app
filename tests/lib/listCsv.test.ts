import { describe, it, expect } from "vitest";
import { parseListItemsCSV } from "@/lib/listCsv";

describe("parseListItemsCSV", () => {
  it("parses text, quantity and notes", () => {
    const { items, errors } = parseListItemsCSV("*text,quantity,notes\nmilk,2 gallons,whole\neggs,,\n");
    expect(errors).toEqual([]);
    expect(items).toEqual([
      { text: "milk", quantity: "2 gallons", notes: "whole" },
      { text: "eggs", quantity: null, notes: null },
    ]);
  });

  it("accepts a plain or differently-cased text header and ignores extra columns", () => {
    const { items, errors } = parseListItemsCSV("Text,aisle\nbread,3\n");
    expect(errors).toEqual([]);
    expect(items).toEqual([{ text: "bread", quantity: null, notes: null }]);
  });

  it("reports the spreadsheet row for a missing text value", () => {
    const { items, errors } = parseListItemsCSV("text,quantity\nmilk,1\n,2\neggs,3\n");
    expect(errors).toEqual([{ row: 3, column: "text", message: "text is required" }]);
    expect(items).toHaveLength(2);
  });

  it("errors when there is no text column", () => {
    const { items, errors } = parseListItemsCSV("name,quantity\nmilk,1\n");
    expect(items).toEqual([]);
    expect(errors[0]).toMatchObject({ row: 1, column: "text" });
  });

  it("errors on a file with a header but no rows", () => {
    const { errors } = parseListItemsCSV("*text,quantity,notes\n");
    expect(errors).toHaveLength(1);
  });
});

describe("parseListItemsCSV: short rows", () => {
  it("treats a row that stops before the text column as missing text", () => {
    const { items, errors } = parseListItemsCSV("quantity,text\n2\n");
    expect(items).toEqual([]);
    expect(errors).toEqual([{ row: 2, column: "text", message: "text is required" }]);
  });
});

describe("listItemsToCSV", () => {
  it("writes the export columns in order, numbering rows from 1", async () => {
    const { listItemsToCSV, LIST_EXPORT_COLUMNS } = await import("@/lib/listCsv");
    const csv = listItemsToCSV([
      { text: "Milk, 2%", quantity: "1 gal", notes: null, url: null, checked: true },
      { text: "Gift", quantity: null, notes: 'Say "hi"', url: "https://shop.test/g", checked: false },
    ]);
    expect(LIST_EXPORT_COLUMNS).toEqual(["text", "quantity", "notes", "url", "checked", "position"]);
    expect(csv.split("\r\n")).toEqual([
      "text,quantity,notes,url,checked,position",
      '"Milk, 2%",1 gal,,,true,1',
      'Gift,,"Say ""hi""",https://shop.test/g,false,2',
    ]);
  });

  it("an empty list is just the header", async () => {
    const { listItemsToCSV } = await import("@/lib/listCsv");
    expect(listItemsToCSV([])).toBe("text,quantity,notes,url,checked,position");
  });

  it("re-imports cleanly: the importer reads text, quantity and notes back", async () => {
    const { listItemsToCSV, parseListItemsCSV } = await import("@/lib/listCsv");
    const csv = listItemsToCSV([{ text: "Eggs", quantity: "12", notes: "Free range", url: "https://x.test", checked: true }]);
    expect(parseListItemsCSV(csv)).toEqual({ items: [{ text: "Eggs", quantity: "12", notes: "Free range" }], errors: [] });
  });
});

describe("listExportFileName", () => {
  it("is the list's name as a slug, then the date", async () => {
    const { listExportFileName } = await import("@/lib/listCsv");
    expect(listExportFileName("Christmas gifts", "2026-11-25")).toBe("christmas-gifts-2026-11-25.csv");
    expect(listExportFileName("  Mom's   B-day!! ", "2026-11-25")).toBe("mom-s-b-day-2026-11-25.csv");
    expect(listExportFileName("???", "2026-11-25")).toBe("list-2026-11-25.csv");
    expect(listExportFileName(`${"a".repeat(59)} bcd`, "2026-11-25")).toBe(`${"a".repeat(59)}-2026-11-25.csv`);
  });
});
