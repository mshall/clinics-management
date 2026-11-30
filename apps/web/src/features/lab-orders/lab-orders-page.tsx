import { Link, useSearchParams } from "react-router-dom";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { pageStackClassName } from "@/lib/form-control-styles";
import { errorCodeOf, labOrderBadge, useCritical, useLabMutations, useLabOrders } from "./lab-orders-api";

export function CriticalList() {
  const { t } = useTranslation();
  const crit = useCritical();
  const m = useLabMutations();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const rows = crit.data ?? [];
  const none = rows.every((r) => r.status !== "OPEN");
  return (
    <>
    {none ? <p className="text-sm text-muted-foreground" data-testid="lab-critical-empty">{t("labOrders.criticalPage.empty")}</p> : null}
    <ul className="space-y-3" data-testid="lab-critical-list">
      {rows.map((a) => (
        <li key={a.id} className="space-y-2 rounded-md border border-border bg-card p-3" data-testid={`lab-critical-${a.alertId}`}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={a.status === "OPEN" ? "default" : "muted"}>{a.status === "OPEN" ? t("labOrders.criticalPage.level", { n: a.level }) : t("labOrders.criticalPage.acknowledged")}</Badge>
            {a.mine ? <Badge variant="secondary">{t("labOrders.criticalPage.mine")}</Badge> : null}
            <span className="text-sm font-medium">{a.patient ? `${a.patient.firstNameEn} ${a.patient.lastNameEn}` : ""}</span>
            <span className="text-xs text-muted-foreground" dir="ltr">{a.escalatedAt.slice(0, 16).replace("T", " ")}</span>
          </div>
          {a.tests.length ? <p className="text-sm text-muted-foreground">{a.tests.join(", ")}</p> : null}
          <div className="flex flex-wrap items-end gap-2">
            {a.clinicalOrderId ? <Button asChild size="sm" variant="outline"><Link to={`/lab-orders/${a.clinicalOrderId}`}>{t("labOrders.criticalPage.open")}</Link></Button> : null}
            {a.status === "OPEN" ? (
              <>
                <Textarea rows={1} className="max-w-xs" placeholder={t("labOrders.criticalPage.note")} maxLength={500} value={notes[a.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [a.id]: e.target.value }))} data-testid="lab-ack-note" />
                <Button size="sm" disabled={m.ack.isPending} data-testid="lab-ack" onClick={() => m.ack.mutate({ id: a.id, note: notes[a.id] }, { onError: (e) => toast.error(t(`labOrders.errors.${errorCodeOf(e) ?? "generic"}`, { defaultValue: t("labOrders.errors.generic") })) })}>
                  {t("labOrders.criticalPage.acknowledge")}
                </Button>
              </>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
    </>
  );
}

export function LabOrdersPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") === "critical" ? "critical" : "orders";
  const orders = useLabOrders();
  const crit = useCritical("OPEN");
  const rows = orders.data ?? [];
  return (
    <div className={pageStackClassName} data-testid="lab-orders-page">
      <div>
        <h1 className="text-2xl font-semibold">{t("labOrders.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("labOrders.intro")}</p>
        <Button asChild size="sm" variant="outline" className="mt-2"><Link to="/lab-orders/policy" data-testid="lab-policy-link">{t("labOrders.policy.navLabel")}</Link></Button>
      </div>
      <div role="tablist" className="flex gap-2 border-b border-border">
        {(["orders", "critical"] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} data-testid={`lab-tab-${k}`} onClick={() => setSp(k === "orders" ? {} : { tab: k })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === k ? "border-primary font-medium" : "border-transparent text-muted-foreground"}`}>
            {t(`labOrders.tabs.${k}`)}
            {k === "critical" && (crit.data?.length ?? 0) > 0 ? <Badge className="ms-2">{crit.data!.length}</Badge> : null}
          </button>
        ))}
      </div>
      {tab === "critical" ? (
        <Card><CardHeader><CardTitle className="text-base">{t("labOrders.criticalPage.title")}</CardTitle><p className="text-sm text-muted-foreground">{t("labOrders.criticalPage.intro")}</p></CardHeader><CardContent><CriticalList /></CardContent></Card>
      ) : (
        <Card>
          <CardContent className="pt-6">
            {orders.isPending ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("labOrders.empty")}</p> : (
              <ul className="divide-y divide-border/60" data-testid="lab-orders-list">
                {rows.map((o) => {
                  const b = labOrderBadge(o);
                  return (
                    <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link to={`/lab-orders/${o.id}`} className="font-medium underline-offset-2 hover:underline" data-testid={`lab-order-link-${o.id}`}>
                            {o.patient ? `${o.patient.firstNameEn} ${o.patient.lastNameEn}` : o.patientId}
                          </Link>
                          <Badge variant={b.variant}>{t(`labOrders.${b.key}`)}</Badge>
                          {o.labStatus ? <Badge variant="outline">{t(`labOrders.labStatus.${o.labStatus}`, { defaultValue: o.labStatus })}</Badge> : null}
                          {o.labPriority && o.labPriority !== "ROUTINE" ? <Badge>{t(`labOrders.priority.${o.labPriority}`)}</Badge> : null}
                          {o.withdrawnCount ? <Badge variant="muted">{t("labOrders.detail.withdrawn")}</Badge> : null}
                        </div>
                        <p className="truncate text-muted-foreground">{o.items.map((i) => i.nameEn).join(", ")}</p>
                      </div>
                      <span className="text-xs text-muted-foreground" dir="ltr">{(o.orderedAt ?? o.createdAt).slice(0, 10)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
