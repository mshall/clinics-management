/**
 * Semi-automated insurance file exchange (programme 2026-12-08).
 * Pure CSV helpers for claim-batch export and remittance import preview/dry-run.
 * Never scrapes partner portals; never invents partner schemas.
 */
import { matchRemittanceLines, type MatchableClaimLine, type RemittanceImportRow } from "./claims";

export type ClaimExportLine = {
  batchId: string;
  batchExternalRef: string;
  lineId: string;
  externalRef: string;
  patientRef: string; // opaque org-local id — never a name
  serviceDate: string; // YYYY-MM-DD
  code: string;
  amountClaimed: number;
  currency: string;
  status: string;
  payerCompanyId: string;
};

export type ClaimExportOptions = {
  /** When true, include a UTF-8 BOM for Excel. */
  bom?: boolean;
  delimiter?: "," | ";";
};

const HEADERS = [
  "batchId",
  "batchExternalRef",
  "lineId",
  "externalRef",
  "patientRef",
  "serviceDate",
  "code",
  "amountClaimed",
  "currency",
  "status",
  "payerCompanyId",
] as const;

function csvCell(v: string | number, delimiter: string): string {
  const s = String(v ?? "");
  // Formula guard (spreadsheet injection)
  const guarded = /^[=+\-@]/.test(s) ? `'${s}` : s;
  if (guarded.includes('"') || guarded.includes("\n") || guarded.includes("\r") || guarded.includes(delimiter)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

/** Serialize claim lines to a partner-agnostic CSV template (documentation package / manual submission). */
export function exportClaimBatchCsv(lines: ClaimExportLine[], opts: ClaimExportOptions = {}): string {
  const delimiter = opts.delimiter ?? ",";
  const rows = [HEADERS.join(delimiter)];
  for (const l of lines) {
    rows.push(
      [
        l.batchId,
        l.batchExternalRef,
        l.lineId,
        l.externalRef,
        l.patientRef,
        l.serviceDate,
        l.code,
        l.amountClaimed,
        l.currency,
        l.status,
        l.payerCompanyId,
      ]
        .map((c) => csvCell(c, delimiter))
        .join(delimiter),
    );
  }
  const body = rows.join("\n") + "\n";
  return opts.bom ? `\uFEFF${body}` : body;
}

export type RemittanceCsvParseResult = {
  rows: RemittanceImportRow[];
  problems: Array<{ row: number; detail: string }>;
};

/** Parse a simple remittance CSV: externalRef,amount[,currency]. Header row required. */
export function parseRemittanceCsv(text: string, opts: { delimiter?: "," | ";"; currencyDefault?: string } = {}): RemittanceCsvParseResult {
  const delimiter = opts.delimiter ?? ",";
  const raw = text.replace(/^\uFEFF/, "").trim();
  const problems: RemittanceCsvParseResult["problems"] = [];
  const rows: RemittanceImportRow[] = [];
  if (!raw) return { rows, problems: [{ row: 0, detail: "empty file" }] };
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { rows, problems: [{ row: 1, detail: "header only or empty" }] };
  const header = lines[0]!.split(delimiter).map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
  const iRef = header.findIndex((h) => h === "externalref" || h === "external_ref" || h === "claimref" || h === "ref");
  const iAmt = header.findIndex((h) => h === "amount" || h === "amountclaimed" || h === "paid" || h === "paidamount");
  if (iRef < 0 || iAmt < 0) {
    return { rows, problems: [{ row: 1, detail: "header must include externalRef (or ref) and amount" }] };
  }
  for (let n = 1; n < lines.length; n++) {
    const cols = splitCsvLine(lines[n]!, delimiter);
    const externalRef = (cols[iRef] ?? "").trim();
    const amountRaw = (cols[iAmt] ?? "").trim().replace(/,/g, "");
    const amount = Number(amountRaw);
    if (!externalRef) {
      problems.push({ row: n + 1, detail: "missing externalRef" });
      continue;
    }
    if (!Number.isFinite(amount) || amount < 0) {
      problems.push({ row: n + 1, detail: `bad amount ${amountRaw}` });
      continue;
    }
    rows.push({ externalRef, amount });
  }
  return { rows, problems };
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delimiter) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

export type FileExchangePreview = {
  dryRun: true;
  parseProblems: RemittanceCsvParseResult["problems"];
  matchSummary: { matched: number; unmatched: number; matchedRatio: number };
  matches: ReturnType<typeof matchRemittanceLines>["matches"];
  /** True when safe to apply (no parse problems and at least one match). Apply still requires explicit confirm. */
  canApply: boolean;
};

/** Dry-run remittance CSV against open claim lines — never writes. */
export function previewRemittanceCsv(
  csvText: string,
  openLines: MatchableClaimLine[],
  opts?: { delimiter?: "," | ";" },
): FileExchangePreview {
  const parsed = parseRemittanceCsv(csvText, opts);
  const { matches, matchedRatio } = matchRemittanceLines(openLines, parsed.rows);
  const matched = matches.filter((m) => m.status === "MATCHED").length;
  const unmatched = matches.filter((m) => m.status === "UNMATCHED").length;
  return {
    dryRun: true,
    parseProblems: parsed.problems,
    matchSummary: { matched, unmatched, matchedRatio },
    matches,
    canApply: parsed.problems.length === 0 && matched > 0,
  };
}

/** Completeness checklist before exporting a batch for external submission. */
export function claimExportChecklist(lines: ClaimExportLine[]): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!lines.length) missing.push("NO_LINES");
  for (const l of lines) {
    if (!l.externalRef?.trim()) missing.push(`LINE_${l.lineId}_EXTERNAL_REF`);
    if (!l.serviceDate) missing.push(`LINE_${l.lineId}_SERVICE_DATE`);
    if (!l.code?.trim()) missing.push(`LINE_${l.lineId}_CODE`);
    if (!(l.amountClaimed > 0)) missing.push(`LINE_${l.lineId}_AMOUNT`);
    if (!l.patientRef?.trim()) missing.push(`LINE_${l.lineId}_PATIENT_REF`);
  }
  return { ok: missing.length === 0, missing: [...new Set(missing)] };
}
