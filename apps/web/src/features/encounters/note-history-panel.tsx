import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { History, ShieldAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/http";

/** CM05: signed versions of the visit note with what changed between them. Read-only; hidden until the API reports the view is switched on (after the backfill). */
type Change = { field: string; before: string | null; after: string | null };
type Version = { version: number; provenance: "SIGNED" | "RESIGNED" | "CAPTURED_AT_MIGRATION"; signedAt: string; signedByName: string | null; digestSha256: string; integrityOk: boolean; changes: Change[] };
type History = { historyViewEnabled: boolean; versions: Version[] };

export function NoteHistoryPanel({ encounterId, signedAt }: { encounterId: string; signedAt: string | null }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ["note-versions", encounterId, signedAt], queryFn: () => apiGet<History>(`/api/v1/encounters/${encounterId}/note-versions`), enabled: Boolean(signedAt) });
  const [open, setOpen] = useState<number | null>(null);
  if (!q.data?.historyViewEnabled || q.data.versions.length === 0) return null;
  const fmt = (iso: string) => new Date(iso).toLocaleString(i18n.language);
  const label = (f: string) => t(`noteHistory.fields.${f.split(".").slice(0, 2).join(".")}`, { defaultValue: f });
  return (
    <section className="space-y-2 rounded-lg border p-3 text-sm" data-testid="note-history" aria-labelledby="note-history-title">
      <h3 id="note-history-title" className="flex items-center gap-2 font-medium"><History className="size-4" aria-hidden />{t("noteHistory.title")}</h3>
      <ol className="space-y-2">
        {[...q.data.versions].reverse().map((v) => (
          <li key={v.version} className="rounded-md border p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <span className="font-medium">{t("noteHistory.version", { n: v.version })}</span>
                {" · "}{t(`noteHistory.provenance.${v.provenance}`)}
                {" · "}<span className="ltr-nums">{fmt(v.signedAt)}</span>
                {v.signedByName ? ` · ${v.signedByName}` : ""}
              </span>
              <span className={`flex items-center gap-1 ${v.integrityOk ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                {v.integrityOk ? <ShieldCheck className="size-4" aria-hidden /> : <ShieldAlert className="size-4" aria-hidden />}
                {v.integrityOk ? t("noteHistory.intact") : t("noteHistory.integrityFailed")}
              </span>
            </div>
            {v.version > 1 ? (
              <Button type="button" variant="ghost" className="mt-1 min-h-11" aria-expanded={open === v.version} onClick={() => setOpen(open === v.version ? null : v.version)}>
                {open === v.version ? t("noteHistory.hideChanges") : t("noteHistory.showChanges", { count: v.changes.length })}
              </Button>
            ) : null}
            {open === v.version ? (
              v.changes.length === 0 ? <p className="text-muted-foreground">{t("noteHistory.noChanges")}</p> : (
                <dl className="mt-1 space-y-2">
                  {v.changes.map((c) => (
                    <div key={c.field}>
                      <dt className="font-medium">{label(c.field)}</dt>
                      <dd className="whitespace-pre-wrap"><del className="text-red-700 dark:text-red-400">{c.before ?? "—"}</del></dd>
                      <dd className="whitespace-pre-wrap"><ins className="text-emerald-700 no-underline dark:text-emerald-400">{c.after ?? "—"}</ins></dd>
                    </div>
                  ))}
                </dl>
              )
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
