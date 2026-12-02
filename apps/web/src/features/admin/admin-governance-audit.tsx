import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ResponsiveTable } from "@/components/responsive-table";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/search-input";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { useAdminAuditActorsQuery, useAdminAuditLogsQuery } from "@/lib/api-hooks";
import type { AdminAuditLogItemDto } from "@/lib/api-types";
import {
  auditActorLabel,
  auditFieldLabel,
  auditResourceLabel,
  auditSentence,
  auditVerb,
  describeUserAgent,
  expandAuditChanges,
  formatAuditValue,
} from "@/lib/audit-describe";
import { formatUserRole, localeForLanguage } from "@/lib/locale-display";

const ACTION_TYPES = ["delete", "permission", "update", "create", "denied", "login", "view"] as const;

/** Local date (yyyy-mm-dd from <input type="date">) to an ISO instant at the start / end of that local day. */
function localDayStartIso(day: string): string | undefined {
  if (!day) return undefined;
  const d = new Date(`${day}T00:00:00`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function localDayEndIso(day: string): string | undefined {
  if (!day) return undefined;
  const d = new Date(`${day}T23:59:59.999`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function OutcomeBadge({ outcome }: { outcome: AdminAuditLogItemDto["outcome"] }) {
  const { t } = useTranslation();
  if (outcome === "DENIED") {
    return (
      <span className="rounded-md bg-destructive/15 px-1.5 py-0.5 text-xs font-medium text-destructive">
        {t("admin.auditOutcomeDenied", "Refused")}
      </span>
    );
  }
  if (outcome === "FAILED") {
    return (
      <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
        {t("admin.auditOutcomeFailed", "Failed")}
      </span>
    );
  }
  return (
    <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
      {t("admin.auditOutcomeSuccess", "Done")}
    </span>
  );
}

export function AdminGovernanceAudit() {
  const { t, i18n } = useTranslation();
  const locale = localeForLanguage(i18n.language);
  const isAr = i18n.language.startsWith("ar");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [qDraft, setQDraft] = useState("");
  const [qApplied, setQApplied] = useState("");
  const [actorId, setActorId] = useState("");
  const [actionType, setActionType] = useState("");
  const [fromDay, setFromDay] = useState("");
  const [toDay, setToDay] = useState("");
  const [detail, setDetail] = useState<AdminAuditLogItemDto | null>(null);

  const audit = useAdminAuditLogsQuery({
    page,
    pageSize,
    q: qApplied,
    actorId,
    actionType,
    from: localDayStartIso(fromDay),
    to: localDayEndIso(toDay),
  });
  const actors = useAdminAuditActorsQuery();

  const rows = audit.data?.items ?? [];
  const total = audit.data?.total ?? 0;
  const totalPages = audit.data?.totalPages ?? 1;
  const tt = t as unknown as (key: string, fallback: string, opts?: Record<string, unknown>) => string;

  const detailChanges = useMemo(() => expandAuditChanges(detail?.changes), [detail]);
  const fmtTime = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "medium" });

  const resetToFirstPage = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setPage(1);
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("admin.tabGovernance")}</CardTitle>
          <CardDescription>
            {t(
              "admin.governanceSubtitleOrg",
              "Searchable audit trail of every user action in your organization, including your own admin activity.",
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1 lg:col-span-2">
              <label className="text-sm font-medium" htmlFor="audit-q">
                {t("admin.auditSearch")}
              </label>
              <SearchInput
                id="audit-q"
                value={qDraft}
                onChange={(e) => setQDraft(e.target.value)}
                placeholder={t("admin.auditSearchPh", "Action, resource, user name, or email…")}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setPage(1);
                    setQApplied(qDraft.trim());
                  }
                }}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="audit-actor">
                {t("admin.auditFilterUser", "User")}
              </label>
              <select
                id="audit-actor"
                data-testid="audit-filter-user"
                className={nativeSelectClassName}
                value={actorId}
                onChange={(e) => resetToFirstPage(setActorId)(e.target.value)}
              >
                <option value="">{t("admin.auditFilterAllUsers", "All users")}</option>
                {(actors.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName || a.email} · {formatUserRole(a.role, t)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="audit-type">
                {t("admin.auditFilterType", "Action type")}
              </label>
              <select
                id="audit-type"
                data-testid="audit-filter-type"
                className={nativeSelectClassName}
                value={actionType}
                onChange={(e) => resetToFirstPage(setActionType)(e.target.value)}
              >
                <option value="">{t("admin.auditFilterAllTypes", "All actions")}</option>
                {ACTION_TYPES.map((k) => (
                  <option key={k} value={k}>
                    {tt(`admin.auditType.${k}`, k)}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-sm font-medium" htmlFor="audit-from">
                  {t("admin.auditFilterFrom", "From")}
                </label>
                <Input
                  id="audit-from"
                  type="date"
                  value={fromDay}
                  onChange={(e) => resetToFirstPage(setFromDay)(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium" htmlFor="audit-to">
                  {t("admin.auditFilterTo", "To")}
                </label>
                <Input id="audit-to" type="date" value={toDay} onChange={(e) => resetToFirstPage(setToDay)(e.target.value)} />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => {
                setPage(1);
                setQApplied(qDraft.trim());
              }}
            >
              {t("patients.applyFilters", "Apply")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setQDraft("");
                setQApplied("");
                setActorId("");
                setActionType("");
                setFromDay("");
                setToDay("");
                setPage(1);
              }}
            >
              {t("admin.auditFilterClear", "Clear filters")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("admin.auditDefaultRangeHint", "Without dates, the last 30 days are shown. Times are in your local time.")}
          </p>

          {audit.isError ? (
            <p className="text-sm text-destructive">{audit.error instanceof Error ? audit.error.message : t("common.error")}</p>
          ) : null}

          <ResponsiveTable>
            <table className="w-full min-w-[760px] text-sm" data-testid="audit-table">
              <thead className="bg-muted/60">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">{t("admin.auditColWhen", "Time")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("admin.auditColActor", "User")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("admin.auditColWhat", "What happened")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("admin.auditColTarget", "Target")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("admin.auditColOutcome", "Outcome")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    data-testid="audit-row"
                    className="cursor-pointer border-t border-border hover:bg-muted/50"
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setDetail(r);
                      }
                    }}
                    onClick={() => setDetail(r)}
                  >
                    <td className="px-3 py-2 text-muted-foreground ltr-nums whitespace-nowrap">{fmtTime(r.createdAt)}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{auditActorLabel(r, tt)}</div>
                      {r.actorRole ? (
                        <div className="text-xs text-muted-foreground">{formatUserRole(r.actorRole, t)}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <div>{auditSentence(r, tt)}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">{r.action}</div>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {auditResourceLabel(r.resource, tt)}
                      {r.patientMrn ? <span className="block font-mono text-xs ltr-nums">MRN {r.patientMrn}</span> : null}
                      {r.resourceId ? <span className="block font-mono text-xs ltr-nums">{r.resourceId.slice(0, 12)}…</span> : null}
                    </td>
                    <td className="px-3 py-2">
                      <OutcomeBadge outcome={r.outcome} />
                    </td>
                  </tr>
                ))}
                {!audit.isPending && !rows.length ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                      {t("admin.auditEmpty", "No audit rows match your filters.")}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </ResponsiveTable>

          {total > 0 ? (
            <TablePagination
              page={page}
              pageSize={pageSize}
              total={total}
              totalPages={totalPages}
              disabled={audit.isPending}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
            />
          ) : null}
        </CardContent>
      </Card>

      <Dialog open={Boolean(detail)} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" data-testid="audit-detail">
          <DialogHeader>
            <DialogTitle>{t("admin.auditDetailTitle")}</DialogTitle>
            {detail ? <DialogDescription className="text-base text-foreground">{auditSentence(detail, tt)}</DialogDescription> : null}
          </DialogHeader>
          {detail ? (
            <div className="space-y-3 text-sm">
              <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1.5">
                <dt className="text-muted-foreground">{t("admin.auditColOutcome", "Outcome")}</dt>
                <dd>
                  <OutcomeBadge outcome={detail.outcome} />
                  {detail.outcome === "DENIED" ? (
                    <span className="ms-2 text-xs text-muted-foreground">
                      {t("admin.auditDeniedExplain", "The user did not have permission, so nothing was changed.")}
                    </span>
                  ) : null}
                </dd>
                <dt className="text-muted-foreground">{t("admin.auditColWhen", "Time")}</dt>
                <dd className="ltr-nums">{fmtTime(detail.createdAt)}</dd>
                <dt className="text-muted-foreground">{t("admin.auditColActor", "User")}</dt>
                <dd>
                  {auditActorLabel(detail, tt)}
                  {detail.actorRole ? ` · ${formatUserRole(detail.actorRole, t)}` : ""}
                  {detail.actorEmail && detail.actorDisplayName ? (
                    <span className="block text-xs text-muted-foreground">{detail.actorEmail}</span>
                  ) : null}
                </dd>
                <dt className="text-muted-foreground">{t("admin.auditColAction", "Action")}</dt>
                <dd>
                  {tt(`admin.auditType.${auditVerb(detail.action)}`, auditVerb(detail.action))}
                  <span className="ms-2 font-mono text-xs text-muted-foreground">{detail.action}</span>
                </dd>
                <dt className="text-muted-foreground">{t("admin.auditColTarget", "Target")}</dt>
                <dd>
                  {auditResourceLabel(detail.resource, tt)}
                  {detail.resourceId ? <span className="block font-mono text-xs ltr-nums">{detail.resourceId}</span> : null}
                </dd>
                {detail.patientMrn ? (
                  <>
                    <dt className="text-muted-foreground">{t("admin.auditColPatientMrn", "Patient MRN")}</dt>
                    <dd className="font-mono ltr-nums">{detail.patientMrn}</dd>
                  </>
                ) : null}
                {detail.clinicNameEn || detail.clinicNameAr ? (
                  <>
                    <dt className="text-muted-foreground">{t("admin.auditClinic", "Clinic")}</dt>
                    <dd>{(isAr ? detail.clinicNameAr : detail.clinicNameEn) ?? detail.clinicNameEn ?? detail.clinicNameAr}</dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">{t("admin.auditDevice", "Device")}</dt>
                <dd>
                  {describeUserAgent(detail.client?.userAgent) ?? t("admin.auditNotRecorded", "Not recorded")}
                  {detail.client?.ipHash ? (
                    <span className="block font-mono text-xs text-muted-foreground ltr-nums">
                      {t("admin.auditIpFingerprint", "Network fingerprint")}: {detail.client.ipHash.slice(0, 12)}
                    </span>
                  ) : null}
                </dd>
              </dl>

              {detailChanges.length ? (
                <div className="space-y-1">
                  <p className="font-medium">{t("admin.auditChangesTitle", "What changed")}</p>
                  <ResponsiveTable>
                    <table className="w-full text-xs" data-testid="audit-changes">
                      <thead className="bg-muted/60">
                        <tr>
                          <th className="px-2 py-1 text-start font-medium">{t("admin.auditChangeField", "Field")}</th>
                          <th className="px-2 py-1 text-start font-medium">{t("admin.auditChangeBefore", "Before")}</th>
                          <th className="px-2 py-1 text-start font-medium">{t("admin.auditChangeAfter", "After")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailChanges.map((c) => (
                          <tr key={c.field} className="border-t border-border">
                            <td className="px-2 py-1">{auditFieldLabel(c.field, tt)}</td>
                            <td className="px-2 py-1 text-muted-foreground">{formatAuditValue(c.field, c.before, tt)}</td>
                            <td className="px-2 py-1">{formatAuditValue(c.field, c.after, tt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ResponsiveTable>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "admin.auditMaskedHint",
                      "Clinical notes, personal details and secrets are hidden in the audit log; only the fact that they changed is shown.",
                    )}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
