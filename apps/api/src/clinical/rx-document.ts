import { createHash } from "node:crypto";
import { buildBilingualPdf } from "../billing-platform/lite-fees.service";
import { prescriptionPdfSections, type PrintedRx } from "./rx-print";

/**
 * WP4: the deterministic prescription document. Bilingual (Arabic page RTL first, English page LTR), A4, rendered only from the issued snapshot
 * (PrintedRx). The QR with the opaque verification token is part of the rendered bytes, so `documentSha256` covers it ("QR embedded before the digest").
 * The renderer has no clock, no random id and no font-dependent metadata: the same PrintedRx always gives the same bytes. The document never carries
 * a government logo or any approval claim; it says what the Clinic signed, nothing about legal status.
 */
export type RxDocument = { pdf: Buffer; documentSha256: string };

export function renderRxDocument(printed: PrintedRx): RxDocument {
  if (!printed.verifyUrl) throw new Error("RX_DOCUMENT_NEEDS_QR");
  const pdf = buildBilingualPdf(prescriptionPdfSections(printed), { format: "A4" });
  return { pdf, documentSha256: createHash("sha256").update(pdf).digest("hex") };
}
