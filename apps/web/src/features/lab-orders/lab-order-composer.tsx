import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { bodyOf, errorCodeOf, useCatalogue, useEligibleLabs, useLabMutations, type DraftTest, type LabCollection, type LabPriority } from "./lab-orders-api";

type Props = {
  clinicId: string;
  patientId: string;
  encounterId?: string;
  /** Placed from a video visit: the patient, clinic and encounter come from the visit on the server, not from this form. */
  appointmentId?: string;
  /** Amend mode: an existing issued order; tests and details start from it and Save calls amend. */
  amend?: { orderId: string; tests: DraftTest[]; priority: LabPriority; collectionType: LabCollection; clinicalInfo: string; preferredLabId?: string | null };
  onDone?: (r: { orderId: string; version?: number; verifyUrl?: string | null }) => void;
};

function useDebounced<T>(v: T, ms = 250): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const id = setTimeout(() => setD(v), ms);
    return () => clearTimeout(id);
  }, [v, ms]);
  return d;
}

/** L-P1-1: pick tests from the catalogue (free text allowed, flagged), set priority and collection, choose an eligible lab or leave it to the patient, then issue. */
export function LabOrderComposer({ clinicId, patientId, encounterId, appointmentId, amend, onDone }: Props) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const m = useLabMutations();
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim());
  const catalogue = useCatalogue(dq);
  const labs = useEligibleLabs();
  const [tests, setTests] = useState<DraftTest[]>(amend?.tests ?? []);
  const [priority, setPriority] = useState<LabPriority>(amend?.priority ?? "ROUTINE");
  const [collection, setCollection] = useState<LabCollection>(amend?.collectionType ?? "EITHER");
  const [info, setInfo] = useState(amend?.clinicalInfo ?? "");
  const [labId, setLabId] = useState<string>(amend?.preferredLabId ?? "");
  const pendingDraft = useRef<string>("");
  const [problem, setProblem] = useState<{ kind: "dup" | "restricted"; items: string[] } | null>(null);

  const addCatalogue = (h: { catalogItemId: string; nameEn: string; nameAr: string; loincNum: string | null; labTestCode: string | null; mapped: boolean }) => {
    if (tests.some((x) => x.catalogItemId === h.catalogItemId)) return;
    setTests((a) => [...a, { key: h.catalogItemId, catalogItemId: h.catalogItemId, nameEn: h.nameEn, nameAr: h.nameAr, loincNum: h.loincNum, labTestCode: h.labTestCode, mapped: h.mapped }]);
    setQ("");
  };
  const addFree = () => {
    const n = q.trim();
    if (n.length < 2) return;
    setTests((a) => [...a, { key: `free-${n}-${a.length}`, nameEn: n, mapped: false }]);
    setQ("");
  };
  const testBody = () => tests.map((x) => (x.catalogItemId ? { catalogItemId: x.catalogItemId } : { nameEn: x.nameEn, ...(x.loincNum ? { loincNum: x.loincNum } : {}) }));
  const details = () => ({ priority, collectionType: collection, clinicalInfo: info.trim() || undefined, preferredLabId: labId || null });

  function fail(e: unknown) {
    const code = errorCodeOf(e);
    const body = bodyOf(e);
    if (code === "LAB_ORDER_DUPLICATE") {
      const d = (body.duplicates as { overlap: string[] }[] | undefined) ?? [];
      setProblem({ kind: "dup", items: [...new Set(d.flatMap((x) => x.overlap))] });
      return;
    }
    if (code === "LAB_TEST_RESTRICTED") {
      const rt = (body.tests as { nameEn: string }[] | undefined) ?? [];
      setProblem({ kind: "restricted", items: rt.map((x) => x.nameEn) });
      return;
    }
    const known = code ? t(`labOrders.errors.${code}`, { defaultValue: "" }) : "";
    toast.error(known || t("labOrders.errors.generic"));
  }

  async function submit(issue: boolean, acknowledgeDuplicates = false) {
    setProblem(null);
    if (!tests.length) return toast.error(t("labOrders.composer.noTests"));
    try {
      if (amend) {
        const r = await m.amend.mutateAsync({ id: amend.orderId, body: { tests: testBody(), ...details(), acknowledgeDuplicates } });
        toast.success(t("labOrders.detail.amended", { v: r.version }));
        onDone?.({ orderId: amend.orderId, version: r.version });
        return;
      }
      const draft = appointmentId
        ? await m.createFromVisit.mutateAsync({ appointmentId, body: { tests: testBody(), ...details() } })
        : await m.create.mutateAsync({ clinicId, patientId, ...(encounterId ? { encounterId } : {}), tests: testBody(), ...details() });
      if (!issue) {
        toast.success(t("labOrders.composer.drafted"));
        onDone?.({ orderId: draft.id });
        return;
      }
      try {
        const r = await m.issue.mutateAsync({ id: draft.id, acknowledgeDuplicates });
        toast.success(t("labOrders.composer.issued", { v: r.version }));
        onDone?.({ orderId: draft.id, version: r.version, verifyUrl: r.verifyUrl });
      } catch (e) {
        fail(e);
        // the draft stays: the doctor can fix the problem and issue it from the order page
        if (errorCodeOf(e) !== "LAB_ORDER_DUPLICATE") onDone?.({ orderId: draft.id });
        else pendingDraft.current = draft.id;
      }
    } catch (e) {
      fail(e);
    }
  }
  async function issueAnyway() {
    setProblem(null);
    if (amend) return submit(true, true);
    if (pendingDraft.current) {
      try {
        const r = await m.issue.mutateAsync({ id: pendingDraft.current, acknowledgeDuplicates: true });
        toast.success(t("labOrders.composer.issued", { v: r.version }));
        onDone?.({ orderId: pendingDraft.current, version: r.version, verifyUrl: r.verifyUrl });
      } catch (e) {
        fail(e);
      }
    }
  }

  const busy = m.create.isPending || m.issue.isPending || m.amend.isPending;
  const hits = catalogue.data ?? [];
  return (
    <div className="space-y-4" data-testid="lab-order-composer">
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="lab-test-search">{t("labOrders.composer.search")}</label>
        <div className="flex flex-wrap gap-2">
          <Input id="lab-test-search" data-testid="lab-test-search" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" autoComplete="off" />
          <Button type="button" size="sm" variant="outline" disabled={q.trim().length < 2} onClick={addFree} data-testid="lab-add-free">{t("labOrders.composer.addFree")}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("labOrders.composer.searchHint")}</p>
        {q.trim() && hits.length > 0 ? (
          <ul className="max-h-48 divide-y divide-border/60 overflow-auto rounded-md border border-border bg-card text-sm" data-testid="lab-test-hits">
            {hits.slice(0, 10).map((h) => (
              <li key={h.catalogItemId}>
                <button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start hover:bg-muted" onClick={() => addCatalogue(h)} data-testid={`lab-hit-${h.code}`}>
                  <span>{ar && h.nameAr ? h.nameAr : h.nameEn} <span className="text-muted-foreground">({h.code})</span></span>
                  <Badge variant={h.mapped ? "secondary" : "muted"}>{h.mapped ? t("labOrders.composer.mapped") : t("labOrders.composer.unmapped")}</Badge>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {tests.length ? (
        <ul className="flex flex-wrap gap-2" data-testid="lab-selected-tests">
          {tests.map((x) => (
            <li key={x.key} className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-sm">
              <span>{ar && x.nameAr ? x.nameAr : x.nameEn}</span>
              <Badge variant={x.mapped ? "secondary" : "muted"}>{x.mapped ? t("labOrders.composer.mapped") : t("labOrders.composer.unmapped")}</Badge>
              <button type="button" className="text-muted-foreground hover:text-foreground" aria-label={t("labOrders.composer.remove")} onClick={() => setTests((a) => a.filter((y) => y.key !== x.key))}>×</button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("labOrders.composer.priority")}</span>
          <select className={nativeSelectClassName} value={priority} onChange={(e) => setPriority(e.target.value as LabPriority)} data-testid="lab-priority">
            {(["ROUTINE", "URGENT", "STAT"] as const).map((p) => <option key={p} value={p}>{t(`labOrders.priority.${p}`)}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("labOrders.composer.collection")}</span>
          <select className={nativeSelectClassName} value={collection} onChange={(e) => setCollection(e.target.value as LabCollection)} data-testid="lab-collection">
            {(["EITHER", "LAB_VISIT", "HOME"] as const).map((p) => <option key={p} value={p}>{t(`labOrders.collection.${p}`)}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("labOrders.composer.lab")}</span>
          <select className={nativeSelectClassName} value={labId} onChange={(e) => setLabId(e.target.value)} data-testid="lab-lab">
            <option value="">{t("labOrders.composer.labPatient")}</option>
            {(labs.data ?? []).map((l) => <option key={l.labId} value={l.labId}>{ar && l.nameAr ? l.nameAr : l.name}</option>)}
          </select>
        </label>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t("labOrders.composer.clinicalInfo")}</span>
        <Textarea value={info} maxLength={500} onChange={(e) => setInfo(e.target.value)} rows={2} data-testid="lab-clinical-info" />
      </label>

      {problem ? (
        <div role="alert" className="rounded-md border border-border bg-muted p-3 text-sm" data-testid={`lab-problem-${problem.kind}`}>
          <p className="font-medium">{problem.kind === "dup" ? t("labOrders.composer.duplicateTitle") : t("labOrders.composer.restrictedTitle")}</p>
          <p className="mt-1">{problem.items.join(", ")}</p>
          {problem.kind === "dup" ? <Button type="button" size="sm" className="mt-2" onClick={() => void issueAnyway()} data-testid="lab-issue-anyway">{t("labOrders.composer.duplicateConfirm")}</Button> : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => void submit(true)} disabled={busy || !tests.length} data-testid="lab-issue">{amend ? t("labOrders.detail.amend") : t("labOrders.composer.saveIssue")}</Button>
        {!amend ? <Button type="button" variant="outline" onClick={() => void submit(false)} disabled={busy || !tests.length} data-testid="lab-save-draft">{t("labOrders.composer.saveDraft")}</Button> : null}
        <span className="text-xs text-muted-foreground">{t("labOrders.composer.trustNote")}</span>
      </div>
    </div>
  );
}
