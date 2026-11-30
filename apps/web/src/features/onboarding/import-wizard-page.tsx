import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Undo2, Upload } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import "@/features/patients/onboarding/onboarding-i18n";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError } from "@/lib/http";
import {
  IMPORT_ENTITIES,
  commitImport,
  downloadImportErrorReport,
  discardImportReview,
  downloadImportTemplate,
  getImport,
  listImportReview,
  resolveImportReview,
  retryImport,
  suggestImportMapping,
  type ReviewRow,
  listImports,
  undoImport,
  uploadImport,
  type DedupeMode,
  type ImportEntity,
  type ImportJobDto,
} from "@/lib/imports-api";

export function ImportWizardPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [entity, setEntity] = useState<ImportEntity>("PATIENTS");
  const [dedupeMode, setDedupeMode] = useState<DedupeMode>("REVIEW");
  const [mapping, setMapping] = useState<Record<string, string | null> | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);

  const history = useQuery({ queryKey: ["imports"], queryFn: listImports });
  const job = useQuery({
    queryKey: ["imports", jobId],
    queryFn: () => getImport(jobId!),
    enabled: !!jobId,
    refetchInterval: (q) => (q.state.data?.status === "COMMITTING" || q.state.data?.status === "VALIDATING" ? 1500 : false),
  });
  const suggest = useQuery({ queryKey: ["imports", "suggest", file?.name, file?.size], queryFn: () => suggestImportMapping(file!), enabled: !!file && entity === "PATIENTS", retry: false });
  const sug = suggest.data;
  const effectiveMapping: Record<string, string | null> | undefined = !sug || sug.matchesTemplate ? undefined : mapping ?? Object.fromEntries(sug.suggestions.map((x) => [x.header, x.confidence >= 0.7 ? x.field : null]));

  const onError = (e: unknown) => toast.error(e instanceof ApiError ? e.message : t("imports.failed"));
  const upload = useMutation({
    mutationFn: () => uploadImport(entity, file!, entity === "PATIENTS" ? dedupeMode : dedupeMode === "REVIEW" ? "SKIP" : dedupeMode, effectiveMapping),
    onSuccess: (data) => {
      setJobId(data.id);
      qc.setQueryData(["imports", data.id], data);
      void qc.invalidateQueries({ queryKey: ["imports"], exact: true });
    },
    onError,
  });
  const commit = useMutation({
    mutationFn: (id: string) => commitImport(id, dedupeMode),
    onSuccess: (data) => qc.setQueryData(["imports", data.id], data),
    onError,
  });
  const retry = useMutation({
    mutationFn: (id: string) => retryImport(id),
    onSuccess: (data) => qc.setQueryData(["imports", data.id], data),
    onError,
  });
  const undo = useMutation({
    mutationFn: (id: string) => undoImport(id),
    onSuccess: (data) => {
      qc.setQueryData(["imports", data.id], data);
      void qc.invalidateQueries({ queryKey: ["imports"], exact: true });
      toast.success(t("imports.undone", { deleted: data.undo?.deleted ?? 0, kept: data.undo?.kept ?? 0 }));
      if (data.undo?.kept) toast.message(t("onb.imp.undoKept", { kept: data.undo.kept }));
    },
    onError,
  });

  const current = job.data;

  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 py-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <FileSpreadsheet className="size-5" aria-hidden />
            {t("imports.title")}
          </CardTitle>
          <CardDescription>{t("imports.subtitle")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>{t("imports.whatToImport")}</Label>
            <div className="flex flex-wrap gap-2" role="radiogroup">
              {IMPORT_ENTITIES.map((e) => (
                <Button
                  key={e}
                  type="button"
                  role="radio"
                  data-setup-target={e === IMPORT_ENTITIES[0] ? "import_patients" : undefined}
                  aria-checked={entity === e}
                  variant={entity === e ? "default" : "outline"}
                  size="sm"
                  onClick={() => {
                    setEntity(e);
                    setJobId(null);
                  }}
                >
                  {t(`imports.entity.${e}`)}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void downloadImportTemplate(entity, "ar")}>
              <Download className="me-1 size-4" aria-hidden />
              {t("imports.templateAr")}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void downloadImportTemplate(entity, "en")}>
              <Download className="me-1 size-4" aria-hidden />
              {t("imports.templateEn")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("imports.formatHint")} {t("onb.imp.format")}</p>
          {entity === "PATIENTS" ? (
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t("imports.dedupeTitle")}</legend>
              {(["REVIEW", "SKIP", "MERGE"] as const).map((m) => (
                <label key={m} className="flex items-start gap-2 text-sm">
                  <input type="radio" name="dedupe" checked={dedupeMode === m} onChange={() => setDedupeMode(m)} className="mt-1" />
                  <span>{m === "REVIEW" ? t("onb.imp.modeReview") : t(`imports.dedupe.${m}`)}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {entity === "PATIENTS" && file && sug ? (
            sug.matchesTemplate ? <p className="text-sm text-muted-foreground" data-testid="mapping-template-ok">{t("onb.imp.templateOk")}</p> : (
              <div className="space-y-2 rounded-lg border p-3" data-testid="mapping-step">
                <p className="text-sm font-medium">{t("onb.imp.mapTitle")}</p>
                <p className="text-xs text-muted-foreground">{t("onb.imp.mapHint")}</p>
                <Table>
                  <TableHeader><TableRow><TableHead>{t("onb.imp.column")}</TableHead><TableHead>{t("onb.imp.field")}</TableHead><TableHead>{t("onb.imp.sample")}</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {sug.suggestions.map((x, i) => {
                      const current = effectiveMapping?.[x.header] ?? "";
                      return (
                        <TableRow key={`${x.header}-${i}`} data-testid="mapping-row">
                          <TableCell className="max-w-[12rem] truncate">{x.header}</TableCell>
                          <TableCell>
                            <select aria-label={`${t("onb.imp.field")}: ${x.header}`} className={nativeSelectClassName} value={current} onChange={(e) => setMapping({ ...(effectiveMapping ?? {}), [x.header]: e.target.value || null })}>
                              <option value="">{t("onb.imp.notMapped")}</option>
                              {sug.targets.map((tg) => <option key={tg} value={tg}>{t(`onb.imp.targets.${tg}`)}</option>)}
                            </select>
                            {x.field && x.confidence > 0 ? <span className="ms-2 text-xs text-muted-foreground">{t("onb.imp.confidence", { pct: Math.round(x.confidence * 100) })}</span> : null}
                          </TableCell>
                          <TableCell className="max-w-[10rem] truncate text-muted-foreground" dir="auto">{sug.sampleRows[0]?.[i] ?? ""}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <p className="text-xs text-muted-foreground">{t("onb.imp.ignored")}</p>
              </div>
            )
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <input
              data-testid="import-file"
              aria-label={t("imports.title")}
              type="file"
              accept=".csv,.xlsx,.json,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => { setFile(e.target.files?.[0] ?? null); setMapping(null); }}
              className="text-sm"
            />
            <Button type="button" disabled={!file || upload.isPending} onClick={() => upload.mutate()}>
              <Upload className="me-1 size-4" aria-hidden />
              {upload.isPending ? t("imports.validating") : t("imports.validate")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {current ? (
        <JobCard
          job={current}
          committing={commit.isPending}
          undoing={undo.isPending}
          onCommit={() => commit.mutate(current.id)}
          onRetry={() => retry.mutate(current.id)}
          onUndo={() => undo.mutate(current.id)}
        />
      ) : null}

      {history.data?.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("imports.history")}</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("imports.col.file")}</TableHead>
                  <TableHead>{t("imports.col.type")}</TableHead>
                  <TableHead>{t("imports.col.status")}</TableHead>
                  <TableHead>{t("imports.col.rows")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.data.map((j) => (
                  <TableRow key={j.id} className="cursor-pointer" onClick={() => setJobId(j.id)}>
                    <TableCell className="max-w-[16rem] truncate">{j.fileName}</TableCell>
                    <TableCell>{t(`imports.entity.${j.entity}`)}</TableCell>
                    <TableCell>{t(`imports.status.${j.status}`)}</TableCell>
                    <TableCell>{j.createdRows || j.okRows}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function JobCard({
  job,
  committing,
  undoing,
  onCommit,
  onRetry,
  onUndo,
}: {
  job: ImportJobDto;
  committing: boolean;
  undoing: boolean;
  onCommit: () => void;
  onRetry: () => void;
  onUndo: () => void;
}) {
  const { t } = useTranslation();
  const missing = job.failureMessage?.startsWith("MISSING_COLUMNS:") ? job.failureMessage.slice(16) : null;
  return (
    <Card data-testid="import-job">
      <CardHeader>
        <CardTitle className="text-base">
          {job.fileName} · <span data-testid="import-status">{t(`imports.status.${job.status}`)}</span>
        </CardTitle>
        <CardDescription>
          {t("imports.summary", {
            total: job.totalRows,
            ok: job.okRows,
            errors: job.errorRows,
            duplicates: job.duplicateRows,
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {missing ? <p className="text-sm text-destructive">{t("imports.missingColumns", { columns: missing })}</p> : null}
        {job.status === "VALIDATING" && job.dedupeMode === "REVIEW" ? <p className="text-sm" data-testid="import-planning">{t("onb.imp.planning")}</p> : null}
        {job.plan ? (
          <div data-testid="import-plan" className="rounded-lg border p-3">
            <p className="mb-2 text-sm font-medium">{t("onb.imp.planTitle")}</p>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
              {(["CREATE", "SKIP_ALREADY_EXISTS", "SKIP_DUPLICATE_IN_FILE", "POSSIBLE_MATCH_REVIEW", "CONFLICT"] as const).map((k) => (
                <div key={k}><dt className="text-xs text-muted-foreground">{t(`onb.imp.plan.${k}`)}</dt><dd className="ltr-nums font-semibold" data-testid={`plan-${k}`}>{job.plan!.summary[k] ?? 0}</dd></div>
              ))}
              <div><dt className="text-xs text-muted-foreground">{t("onb.imp.plan.INVALID")}</dt><dd className="ltr-nums font-semibold">{job.errorRows}</dd></div>
            </dl>
          </div>
        ) : null}
        {job.status === "COMMITTING" && job.dedupeMode === "REVIEW" ? <p className="text-sm ltr-nums" data-testid="import-progress">{t("onb.imp.progress", { done: job.progressDone ?? 0, total: job.okRows })}</p> : null}
        {job.status === "FAILED" && job.failureMessage?.startsWith("PARTIAL:") ? <p className="text-sm text-destructive" role="alert">{t("onb.imp.partial")}</p> : null}
        {job.canRetry ? <Button type="button" onClick={onRetry} data-testid="import-retry">{t("onb.imp.retry")}</Button> : null}
        {job.status === "DONE" ? (
          <p className="text-sm">{t("imports.done", { created: job.createdRows, merged: job.mergedRows })}</p>
        ) : null}
        {job.duplicateRows > 0 && job.status === "READY" && job.dedupeMode !== "REVIEW" ? (
          <p className="text-sm text-muted-foreground">{t(`imports.dedupeNote.${job.dedupeMode}`, { count: job.duplicateRows })}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {job.status === "READY" && job.okRows > 0 ? (
            <Button type="button" disabled={committing} onClick={onCommit}>
              {t("imports.commit", { count: job.okRows })}
            </Button>
          ) : null}
          {job.status === "COMMITTING" ? <p className="text-sm">{t("imports.committing")}</p> : null}
          {job.hasErrorReport ? (
            <Button type="button" variant="outline" onClick={() => void downloadImportErrorReport(job.id, job.entity)}>
              <Download className="me-1 size-4" aria-hidden />
              {t("imports.errorReport")}
            </Button>
          ) : null}
          {job.canUndo ? (
            <Button type="button" variant="outline" disabled={undoing} onClick={onUndo}>
              <Undo2 className="me-1 size-4" aria-hidden />
              {t("imports.undo")}
            </Button>
          ) : null}
        </div>
        {job.canUndo ? <p className="text-xs text-muted-foreground">{t("imports.undoHint")}</p> : null}
        {job.dedupeMode === "REVIEW" && job.review && (job.review.pending > 0 || job.review.resolved > 0) ? <ReviewList job={job} /> : null}
        {job.errors?.length ? (
          <Table data-testid="import-errors">
            <TableHeader>
              <TableRow>
                <TableHead>{t("imports.col.row")}</TableHead>
                <TableHead>{t("imports.col.field")}</TableHead>
                <TableHead>{t("imports.col.error")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {job.errors.slice(0, 100).map((e, i) => (
                <TableRow key={`${e.row}-${e.field}-${i}`}>
                  <TableCell>{e.row}</TableCell>
                  <TableCell>{e.field}</TableCell>
                  <TableCell>{t(`imports.error.${e.code}`, { defaultValue: e.code })}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ReviewList({ job }: { job: ImportJobDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["imports", job.id, "review"], queryFn: () => listImportReview(job.id) });
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ["imports", job.id] }); };
  const decide = useMutation({
    mutationFn: (v: { row: ReviewRow; decision: "CREATE" | "LINK" | "SKIP" }) => resolveImportReview(job.id, v.row.id, v.decision, v.row.action === "CONFLICT"),
    onSuccess: refresh,
    onError: (e) => toast.error(e instanceof ApiError ? e.message : t("imports.failed")),
  });
  const discard = useMutation({ mutationFn: () => discardImportReview(job.id), onSuccess: refresh });
  const items = q.data?.items ?? [];
  return (
    <section className="space-y-2 rounded-lg border p-3" data-testid="import-review" aria-label={t("onb.imp.reviewTitle")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{t("onb.imp.reviewTitle")} <span className="text-xs font-normal text-muted-foreground">{t("onb.imp.reviewTotals", { pending: job.review?.pending ?? 0, resolved: job.review?.resolved ?? 0 })}</span></p>
        {items.length ? <Button type="button" size="sm" variant="ghost" disabled={discard.isPending} onClick={() => discard.mutate()}>{t("onb.imp.discardAll")}</Button> : null}
      </div>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">{t("onb.imp.reviewEmpty")}</p> : (
        <ul className="space-y-2">
          {items.map((r) => (
            <li key={r.id} className="rounded-md border p-2 text-sm" data-testid="review-row" data-action={r.action}>
              <p className="font-medium">{t("onb.imp.reviewRow", { n: r.rowNumber })}: {r.fields?.nameAr || r.fields?.nameEn} <span className="ltr-nums text-muted-foreground" dir="ltr">{r.fields?.phoneMasked}</span></p>
              <p className="text-xs text-muted-foreground">{r.codes.map((c) => t(`onb.imp.codes.${c}`, { defaultValue: c })).join(", ")}</p>
              {r.matched ? <p className="text-xs">{t("onb.imp.matchedWith")}: {r.matched.nameAr || r.matched.nameEn} <span className="ltr-nums" dir="ltr">{r.matched.mrn} {r.matched.phoneMasked}</span></p> : null}
              {r.action === "CONFLICT" ? <p className="text-xs text-destructive">{t("onb.imp.conflictAck")}</p> : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ row: r, decision: "CREATE" })}>{t("onb.imp.createNew")}</Button>
                {r.matched ? <Button type="button" size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ row: r, decision: "LINK" })}>{t("onb.imp.linkExisting")}</Button> : null}
                <Button type="button" size="sm" variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate({ row: r, decision: "SKIP" })}>{t("onb.imp.skip")}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
