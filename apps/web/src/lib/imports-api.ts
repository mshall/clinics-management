import { apiDownload, apiGet, apiPost, apiPostFormData } from "@/lib/http";

export type ImportEntity = "PATIENTS" | "APPOINTMENTS" | "PRICE_LIST" | "STAFF";
export type ImportJobStatus = "VALIDATING" | "READY" | "COMMITTING" | "DONE" | "FAILED" | "UNDONE";
export type DedupeMode = "SKIP" | "MERGE" | "REVIEW";

export const IMPORT_ENTITIES: ImportEntity[] = ["PATIENTS", "APPOINTMENTS", "PRICE_LIST", "STAFF"];

export type ImportRowError = { row: number; field: string; code: string };

export type ImportJobDto = {
  id: string;
  entity: ImportEntity;
  fileName: string;
  status: ImportJobStatus;
  dedupeMode: DedupeMode;
  totalRows: number;
  okRows: number;
  errorRows: number;
  duplicateRows: number;
  createdRows: number;
  mergedRows: number;
  failureMessage: string | null;
  hasErrorReport: boolean;
  createdAt: string;
  committedAt: string | null;
  undoUntil: string | null;
  canUndo: boolean;
  preview?: Record<string, unknown>[];
  errors?: ImportRowError[];
  undo?: { deleted: number; kept: number };
  undoReport?: { keptPatientIds: string[]; reason: string | null };
  inputFormat?: string | null;
  progressDone?: number;
  plan?: { summary: Record<string, number>; country: string } | null;
  mapping?: { applied: Record<string, string>; ignoredTargets: string[] } | null;
  review?: { pending: number; resolved: number };
  canRetry?: boolean;
};

export type MappingSuggestion = { header: string; field: string | null; confidence: number; reason: string };
export type SuggestMappingDto = { headers: string[]; suggestions: MappingSuggestion[]; matchesTemplate: boolean; sampleRows: string[][]; totalRows: number; targets: string[]; unsupportedTargets: string[] };

export type ReviewRow = {
  id: string; rowNumber: number; action: "POSSIBLE_MATCH_REVIEW" | "CONFLICT"; codes: string[]; status: string;
  fields: { nameEn: string | null; nameAr: string | null; phoneMasked: string | null; nationalIdMasked: string | null; birthYear: number | null } | null;
  matched: { id: string; mrn: string; nameEn: string; nameAr: string | null; phoneMasked: string | null } | null;
};

export function listImports() {
  return apiGet<ImportJobDto[]>("/api/v1/imports");
}

export function getImport(id: string) {
  return apiGet<ImportJobDto>(`/api/v1/imports/${id}`);
}

export function suggestImportMapping(file: File) {
  const fd = new FormData();
  fd.append("file", file);
  return apiPostFormData<SuggestMappingDto>("/api/v1/imports/suggest-mapping", fd, { enhance: false });
}

export function uploadImport(entity: ImportEntity, file: File, dedupeMode: DedupeMode, mapping?: Record<string, string | null>) {
  const fd = new FormData();
  fd.append("entity", entity);
  fd.append("dedupeMode", dedupeMode);
  if (mapping) fd.append("mapping", JSON.stringify(mapping));
  fd.append("file", file);
  return apiPostFormData<ImportJobDto>("/api/v1/imports", fd, { enhance: false });
}

export function commitImport(id: string, dedupeMode: DedupeMode) {
  return apiPost<ImportJobDto>(`/api/v1/imports/${id}/commit`, { dedupeMode });
}

export function undoImport(id: string) {
  return apiPost<ImportJobDto>(`/api/v1/imports/${id}/undo`, {});
}

export function downloadImportTemplate(entity: ImportEntity, lang: "en" | "ar") {
  return apiDownload(`/api/v1/imports/templates/${entity}?lang=${lang}`, `kiorly-${entity.toLowerCase()}-${lang}.csv`);
}

export function downloadImportErrorReport(id: string, entity: ImportEntity) {
  return apiDownload(`/api/v1/imports/${id}/error-report`, `${entity.toLowerCase()}-import-errors.csv`);
}

export const retryImport = (id: string) => apiPost<ImportJobDto>(`/api/v1/imports/${id}/retry`, {});
export const listImportReview = (id: string) => apiGet<{ items: ReviewRow[] }>(`/api/v1/imports/${id}/review`);
export const resolveImportReview = (id: string, rowId: string, decision: "CREATE" | "LINK" | "SKIP", acknowledgeConflict = false) => apiPost<{ decision: string }>(`/api/v1/imports/${id}/review/${rowId}/resolve`, { decision, acknowledgeConflict });
export const discardImportReview = (id: string) => apiPost<{ discarded: number }>(`/api/v1/imports/${id}/review/discard`, {});
