import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { nativeSelectClassName, pageStackClassName } from "@/lib/form-control-styles";
import { errorCodeOf, usePolicy, usePolicyMutations, type NewPolicyRule, type PolicyRule } from "./lab-orders-api";

const empty = (): NewPolicyRule => ({ matchKind: "NAME", matchValue: "", classification: "RESTRICTED", effect: "BLOCK", reason: "" });

/** Organisation view of the restricted-test list and the order policy. Platform rows and the prescriber check are shown, never editable here. */
export function LabPolicyPage() {
  const { t } = useTranslation();
  const q = usePolicy();
  const m = usePolicyMutations();
  const [form, setForm] = useState<NewPolicyRule>(empty());
  const [off, setOff] = useState<PolicyRule | null>(null);
  const err = (e: unknown) => toast.error(t(`labOrders.errors.${errorCodeOf(e) ?? "generic"}`, { defaultValue: t("labOrders.errors.generic") }));
  const d = q.data;
  const rules = d?.rules ?? [];

  return (
    <div className={pageStackClassName} data-testid="lab-policy-page">
      <Link to="/lab-orders" className="text-sm underline-offset-2 hover:underline">{t("labOrders.policy.back")}</Link>
      <div>
        <h1 className="text-2xl font-semibold">{t("labOrders.policy.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("labOrders.policy.intro")}</p>
      </div>

      {q.isPending ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-destructive">{t("labOrders.errors.generic")}</p> : null}

      {d ? (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="text-base">{t("labOrders.policy.gateTitle")}</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                <Badge variant={d.gate.mode === "ENFORCE" ? "secondary" : "default"} data-testid="lab-policy-gate">{d.gate.mode}</Badge>
                <p data-testid="lab-policy-gate-text">{t(`labOrders.policy.gate.${d.gate.mode}`)}</p>
                <p className="text-muted-foreground">{t("labOrders.policy.gateNote")}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-base">{t("labOrders.policy.validityTitle")}</CardTitle></CardHeader>
              <CardContent className="text-sm" data-testid="lab-policy-validity">
                {t("labOrders.policy.validity", { days: d.validity.defaultDays, urgent: d.validity.caps.URGENT, stat: d.validity.caps.STAT })}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("labOrders.policy.rulesTitle")}</CardTitle>
              <p className="text-sm text-muted-foreground">{t("labOrders.policy.rulesIntro")}</p>
            </CardHeader>
            <CardContent>
              {rules.length === 0 ? <p className="text-sm text-muted-foreground">{t("labOrders.policy.empty")}</p> : (
                <div className="overflow-x-auto rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0}>
                  <table className="w-full min-w-[40rem] text-sm" data-testid="lab-policy-rules">
                    <thead>
                      <tr className="border-b border-border text-start text-muted-foreground">
                        {(["scope", "match", "value", "effect", "reason", "status", "actions"] as const).map((c) => <th key={c} scope="col" className="py-2 pe-3 text-start font-medium">{t(`labOrders.policy.columns.${c}`)}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {rules.map((r) => (
                        <tr key={r.id} className={`border-b border-border/60 align-top ${r.active ? "" : "text-muted-foreground"}`} data-testid={`lab-policy-rule-${r.id}`} data-scope={r.scope} data-active={r.active}>
                          <td className="py-2 pe-3"><Badge variant={r.scope === "PLATFORM" ? "outline" : "secondary"}>{t(`labOrders.policy.scope.${r.scope}`)}</Badge></td>
                          <td className="py-2 pe-3">{t(`labOrders.policy.kind.${r.matchKind}`)}</td>
                          <td className="py-2 pe-3 font-medium" dir="auto">{r.matchValue}</td>
                          <td className="py-2 pe-3"><Badge variant={r.effect === "BLOCK" ? "default" : "muted"}>{t(`labOrders.policy.effect.${r.effect}`)}</Badge> <span className="text-xs text-muted-foreground">{t(`labOrders.policy.classification.${r.classification}`)}</span></td>
                          <td className="py-2 pe-3" dir="auto">{r.reason}</td>
                          <td className="py-2 pe-3">{r.active ? t("labOrders.policy.active") : t("labOrders.policy.inactive")}</td>
                          <td className="py-2">
                            {r.editable && r.active ? <Button size="sm" variant="outline" data-testid={`lab-policy-off-${r.id}`} onClick={() => setOff(r)}>{t("labOrders.policy.switchOff")}</Button> : r.scope === "PLATFORM" ? <span className="text-xs text-muted-foreground">{t("labOrders.policy.readOnly")}</span> : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">{t("labOrders.policy.addTitle")}</CardTitle></CardHeader>
            <CardContent>
              <form className="grid gap-3 md:grid-cols-2" data-testid="lab-policy-form" onSubmit={(e) => {
                e.preventDefault();
                m.add.mutate(form, { onSuccess: () => { toast.success(t("labOrders.policy.added")); setForm(empty()); }, onError: err });
              }}>
                <div className="space-y-1">
                  <label htmlFor="lp-kind" className="text-sm font-medium">{t("labOrders.policy.fKind")}</label>
                  <select id="lp-kind" className={nativeSelectClassName} value={form.matchKind} onChange={(e) => setForm({ ...form, matchKind: e.target.value as NewPolicyRule["matchKind"] })}>
                    {(["NAME", "LOINC", "CODE"] as const).map((k) => <option key={k} value={k}>{t(`labOrders.policy.kind.${k}`)}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="lp-value" className="text-sm font-medium">{t("labOrders.policy.fValue")}</label>
                  <Input id="lp-value" dir="auto" required minLength={2} maxLength={120} value={form.matchValue} onChange={(e) => setForm({ ...form, matchValue: e.target.value })} aria-describedby="lp-value-hint" />
                  <p id="lp-value-hint" className="text-xs text-muted-foreground">{t("labOrders.policy.fValueHint")}</p>
                </div>
                <div className="space-y-1">
                  <label htmlFor="lp-class" className="text-sm font-medium">{t("labOrders.policy.fClass")}</label>
                  <select id="lp-class" className={nativeSelectClassName} value={form.classification} onChange={(e) => setForm({ ...form, classification: e.target.value as NewPolicyRule["classification"] })}>
                    {(["RESTRICTED", "CONTROLLED"] as const).map((k) => <option key={k} value={k}>{t(`labOrders.policy.classification.${k}`)}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="lp-effect" className="text-sm font-medium">{t("labOrders.policy.fEffect")}</label>
                  <select id="lp-effect" className={nativeSelectClassName} value={form.effect} onChange={(e) => setForm({ ...form, effect: e.target.value as NewPolicyRule["effect"] })}>
                    {(["BLOCK", "ALLOW"] as const).map((k) => <option key={k} value={k}>{t(`labOrders.policy.effect.${k}`)}</option>)}
                  </select>
                </div>
                <div className="space-y-1 md:col-span-2">
                  <label htmlFor="lp-reason" className="text-sm font-medium">{t("labOrders.policy.fReason")}</label>
                  <Textarea id="lp-reason" rows={2} dir="auto" required minLength={3} maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
                </div>
                {form.effect === "ALLOW" ? <p role="note" className="rounded-md border border-border bg-muted p-3 text-sm md:col-span-2" data-testid="lab-policy-allow-warn">{t("labOrders.policy.allowWarn")}</p> : null}
                <div className="md:col-span-2">
                  <Button type="submit" disabled={m.add.isPending} data-testid="lab-policy-add">{t("labOrders.policy.add")}</Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </>
      ) : null}

      <Dialog open={Boolean(off)} onOpenChange={(o) => { if (!o) setOff(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("labOrders.policy.switchOffTitle")}</DialogTitle>
            <DialogDescription>{off?.effect === "BLOCK" ? t("labOrders.policy.switchOffLoosen") : t("labOrders.policy.switchOffStricter")}</DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium" dir="auto">{off?.matchValue}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOff(null)}>{t("labOrders.policy.cancel")}</Button>
            <Button data-testid="lab-policy-off-confirm" disabled={m.remove.isPending} onClick={() => off && m.remove.mutate(off.id, { onSuccess: () => { toast.success(t("labOrders.policy.removed")); setOff(null); }, onError: (e) => { err(e); setOff(null); } })}>{t("labOrders.policy.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
