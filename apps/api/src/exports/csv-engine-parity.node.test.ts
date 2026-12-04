/**
 * Shared-first: the organisation export and the import templates/error reports write CSV with the engines csvWriter instead of local copies.
 * Parity with the removed local writers (kept below as the oracle): byte-identical for every ordinary value (Arabic and Latin text, commas, quotes,
 * line breaks, phone numbers with +, negatives, numbers, booleans, empty and null, dates as String(), JSON-like text).
 * The intended differences are asserted too: a spreadsheet formula is neutralised (CSV injection guard), a value with leading or trailing spaces is quoted
 * (its text is unchanged when read back), and in the import report a value with ";" is no longer quoted (the file is comma-separated).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toCsv as importToCsv } from "../onboarding/imports/import-parse";
import { toCsv as exportToCsv } from "./tenant-export.service";

// ---- the removed local writers, as they were (oracle)
function oldExportEscape(v: unknown): string {
  const s = v == null ? "" : String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
function oldExportToCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "empty\n";
  const headers = Object.keys(rows[0]!);
  const lines = [headers.join(",")];
  for (const row of rows) lines.push(headers.map((h) => oldExportEscape(row[h])).join(","));
  return lines.join("\n") + "\n";
}
function oldImportEscape(value: string): string {
  return /[",\r\n;]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
function oldImportToCsv(rows: string[][]): Buffer {
  const body = rows.map((r) => r.map(oldImportEscape).join(",")).join("\r\n");
  return Buffer.from(`﻿${body}\r\n`, "utf8");
}

const ORDINARY = ["Salma", "سلمى محمود", "Cairo, Egypt", 'He said "hi"', "line1\nline2", "+201001234567", "-5", "0", "", "A-12/3", "مدينة نصر، القاهرة", '{"a":1}', "2026-12-04"];

describe("CSV on the engines csvWriter: parity with the removed local writers", () => {
  it("organisation export: byte-identical for ordinary rows (strings, numbers, booleans, null, dates), and the empty marker", () => {
    const d = new Date("2026-12-04T10:00:00Z");
    const rows = ORDINARY.map((v, i) => ({ id: `p${i}`, name: v, age: i * 3, active: i % 2 === 0, note: i % 3 ? null : undefined, createdAt: d }));
    assert.equal(exportToCsv(rows), oldExportToCsv(rows));
    assert.equal(exportToCsv([]), oldExportToCsv([]));
  });

  it("import templates and error reports: byte-identical for ordinary values (BOM and CRLF kept)", () => {
    const rows = [["name", "phone", "note"], ...ORDINARY.map((v) => [v, "+201001234567", v.split("").reverse().join("")])];
    assert.deepEqual(importToCsv(rows), oldImportToCsv(rows));
  });

  it("intended differences only: a formula is neutralised, padded text is quoted, ';' is not quoted in the comma-separated import report", () => {
    assert.match(exportToCsv([{ v: "=HYPERLINK(\"x\")" }]), /^v\n"'=HYPERLINK/);
    assert.equal(exportToCsv([{ v: " padded " }]), 'v\n" padded "\n');
    assert.equal(importToCsv([["a;b"]]).toString("utf8"), "﻿a;b\r\n");
    assert.equal(oldImportToCsv([["a;b"]]).toString("utf8"), '﻿"a;b"\r\n');
  });
});
