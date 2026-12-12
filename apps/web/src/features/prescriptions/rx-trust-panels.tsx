import { useId, useState, type ReactNode } from "react";
import { AlertOctagon, CircleHelp, ShieldAlert, ShieldCheck } from "lucide-react";
// relative imports on purpose: node tests (tsx) do not resolve the "@/" alias
import { buttonVariants } from "../../components/ui/button-variants";
import { cn } from "../../lib/utils";
import { CLARIFICATION_STATUS, ENROLMENT_LABEL, EXPIRY_LABEL, REASON_LABEL, SEVERITY_LABEL, SIGNING_LABEL, pick, tx, type CopyKey } from "./rx-trust-copy";
import {
  MIN_OVERRIDE_JUSTIFICATION, OVERRIDE_RESPONSES, REVOKE_REASON_CODES, canRequestSignature, certificateExpiryLevel, clarificationAnswerValid, overridable, overrideDenial, revokeFormValid, templateUsable,
  type AlertOutcome, type ClarificationDto, type ClinicalAlertDto, type FavouriteDto, type Lang, type OverrideResponse, type RevokeMode, type RevokeReasonCode, type RxTemplateDto, type SigningStatusDto,
} from "./rx-trust-model";

const dirOf = (lang: Lang) => (lang === "ar" ? "rtl" : "ltr");
type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "outline" | "destructive"; size?: "sm" | "default" };
function Button({ variant, size, className, type = "button", ...rest }: BtnProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...rest} />;
}
function Textarea({ className, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn("min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm", className)} {...rest} />;
}
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

/** Loading, error and empty are explicit states (spec 40), never a blank panel. */
export function PanelShell({ title, lang, status, onRetry, testId, children }: { title: string; lang: Lang; status: "loading" | "error" | "ready"; onRetry?: () => void; testId: string; children?: ReactNode }) {
  const id = useId();
  return (
    <section className="rounded-xl border border-border bg-card p-3" dir={dirOf(lang)} lang={lang} aria-labelledby={id} data-testid={testId} data-status={status} aria-busy={status === "loading"}>
      <h3 id={id} className="mb-2 text-sm font-semibold">{title}</h3>
      {status === "loading" ? <p className="text-sm text-muted-foreground" role="status">{tx("loading", lang)}</p> : null}
      {status === "error" ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{tx("error", lang)}</p>
          {onRetry ? <Button type="button" size="sm" variant="outline" onClick={onRetry}>{tx("retry", lang)}</Button> : null}
        </div>
      ) : null}
      {status === "ready" ? children : null}
    </section>
  );
}

/* ---------- signing and certificate status ---------- */

export function SigningStatusPanel({ status, lang, now, onRequestSignature, busy }: { status: SigningStatusDto; lang: Lang; now: Date; onRequestSignature?: () => void; busy?: boolean }) {
  const expiry = certificateExpiryLevel(status.certificateExpiresAt, now);
  const can = canRequestSignature(status, now);
  const bad = expiry.level === "EXPIRED" || expiry.level === "CRITICAL" || expiry.level === "UNKNOWN" || status.signing === "SIGNATURE_FAILED" || status.signing === "OUTCOME_UNKNOWN";
  const warn = expiry.level === "WARNING" || status.signing === "SIGNATURE_PENDING" || status.signing === "AUTHORISATION_REQUIRED";
  return (
    <PanelShell title={tx("signingTitle", lang)} lang={lang} status="ready" testId="rx-signing-status">
      <div className="space-y-2 text-sm">
        <p data-testid="rx-signing-state" data-state={status.signing} className="flex items-center gap-2 font-medium">
          {status.signing === "SIGNED" ? <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden /> : <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />}
          <span>{pick(SIGNING_LABEL[status.signing], lang)}</span>
        </p>
        <div data-testid="rx-cert-status" data-enrolment={status.enrolment} data-expiry={expiry.level} className={cn("rounded-md border px-2 py-1.5", bad ? "border-red-600/50 bg-red-500/10" : warn ? "border-amber-600/50 bg-amber-500/10" : "border-border")}>
          <p className="font-medium">{tx("certTitle", lang)}: {pick(ENROLMENT_LABEL[status.enrolment], lang)}</p>
          <p role={bad || warn ? "alert" : undefined}>{pick(EXPIRY_LABEL[expiry.level](expiry.daysLeft), lang)}</p>
        </div>
        <p className="text-xs text-muted-foreground">{tx("signingNote", lang)}</p>
        <p className="text-xs text-muted-foreground" data-testid="rx-no-approval-claim">{tx("noClaim", lang)}</p>
        {can && onRequestSignature ? (
          <Button type="button" size="sm" disabled={busy} onClick={onRequestSignature} data-testid="rx-request-signature" className={FOCUS}>{tx("requestSignature", lang)}</Button>
        ) : (
          <p className="text-xs" data-testid="rx-cannot-sign">{tx("cannotSign", lang)}</p>
        )}
      </div>
    </PanelShell>
  );
}

/* ---------- alerts and override ---------- */

const SEV_CLASS: Record<ClinicalAlertDto["severity"], string> = {
  INFORMATIONAL: "border-border bg-muted/50",
  LOW: "border-kx-ocean-700/40 bg-kx-ocean-600/10",
  MODERATE: "border-amber-600/50 bg-amber-500/15",
  HIGH: "border-orange-600/50 bg-orange-500/15",
  CRITICAL: "border-red-600/60 bg-red-500/15",
};

export type OverrideSubmit = { alertId: string; response: OverrideResponse; justification: string };

function AlertRow({ a, lang, role, onRespond }: { a: ClinicalAlertDto; lang: Lang; role: string; onRespond?: (s: OverrideSubmit) => void }) {
  // nothing is preselected: the doctor must choose a response
  const [response, setResponse] = useState<OverrideResponse | null>(null);
  const [just, setJust] = useState("");
  const uid = useId();
  const stop = !overridable(a);
  const denial = response === "OVERRIDE" ? overrideDenial(a, role, just) : null;
  const canSubmit = response !== null && (response !== "OVERRIDE" || denial === null);
  return (
    <li className={cn("rounded-md border px-2 py-1.5", SEV_CLASS[a.severity])} data-testid="rx-alert" data-severity={a.severity} data-mode={a.mode} data-origin={a.origin}>
      <p className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
        {stop ? <AlertOctagon className="h-3.5 w-3.5" aria-hidden /> : null}
        <span>{pick(SEVERITY_LABEL[a.severity], lang)}</span>
        <span className="opacity-80">· {a.type}</span>
        {a.origin === "REGULATORY" ? <span>· {tx("regulatory", lang)}</span> : a.mode === "HARD_STOP" ? <span>· {tx("hardStop", lang)}</span> : null}
      </p>
      <p className="mt-0.5 text-sm">{lang === "ar" && a.messageAr ? a.messageAr : a.messageEn}</p>
      {a.reviewStatus && a.reviewStatus !== "REVIEWED" ? <p className="text-xs opacity-80" data-testid="rx-alert-unreviewed">{tx("unreviewed", lang)}</p> : null}
      {stop ? (
        <p className="mt-1 text-xs font-medium" data-testid="rx-alert-stop">{tx("changeRx", lang)}</p>
      ) : onRespond ? (
        <fieldset className="mt-1.5 space-y-1">
          <legend className="text-xs font-medium">{tx("response", lang)}</legend>
          {OVERRIDE_RESPONSES.map((r) => (
            <label key={r} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
              <input type="radio" name={`resp-${uid}`} value={r} checked={response === r} onChange={() => setResponse(r)} className={cn("h-4 w-4", FOCUS)} />
              {tx(`resp${r}` as CopyKey, lang)}
            </label>
          ))}
          {response === "OVERRIDE" ? (
            <div className="space-y-1">
              <label htmlFor={`j-${uid}`} className="text-xs font-medium">{tx("justification", lang)}</label>
              <Textarea id={`j-${uid}`} value={just} onChange={(e) => setJust(e.target.value)} aria-invalid={denial === "JUSTIFICATION"} aria-describedby={`jh-${uid}`} />
              <p id={`jh-${uid}`} className="text-xs" role={denial ? "alert" : undefined}>{denial === "ROLE" ? tx("prescriberOnly", lang) : `${just.trim().length}/${MIN_OVERRIDE_JUSTIFICATION}`}</p>
            </div>
          ) : null}
          <Button type="button" size="sm" variant="outline" disabled={!canSubmit} className={FOCUS} onClick={() => response && onRespond({ alertId: a.id, response, justification: just.trim() })}>{tx("recordResponse", lang)}</Button>
        </fieldset>
      ) : null}
    </li>
  );
}

/** UNKNOWN is shown as a warning, never as "no interactions" (scenario: unknown data is not a clear result). */
export function AlertPanel({ outcome, alerts, lang, role, onRespond }: { outcome: AlertOutcome | "EMPTY"; alerts: ClinicalAlertDto[]; lang: Lang; role: string; onRespond?: (s: OverrideSubmit) => void }) {
  return (
    <PanelShell title={tx("alertsTitle", lang)} lang={lang} status="ready" testId="rx-alert-panel">
      {outcome === "UNKNOWN" ? (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-600/50 bg-amber-500/15 px-2 py-1.5 text-sm" data-testid="rx-alerts-unknown">
          <CircleHelp className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{tx("alertsUnknown", lang)}
        </p>
      ) : null}
      {outcome === "EMPTY" ? <p className="text-sm text-muted-foreground" data-testid="rx-alerts-empty">{tx("alertsEmpty", lang)}</p> : null}
      {outcome === "NONE_FOUND" && alerts.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="rx-alerts-none">{tx("alertsNone", lang)}</p> : null}
      {alerts.length ? (
        <ul className="mt-1 space-y-1.5" aria-label={tx("alertsTitle", lang)}>
          {alerts.map((a) => <AlertRow key={a.id} a={a} lang={lang} role={role} onRespond={onRespond} />)}
        </ul>
      ) : null}
    </PanelShell>
  );
}

/* ---------- revoke and replace ---------- */

export function RevokeReplacePanel({ lang, busy, onSubmit }: { lang: Lang; busy?: boolean; onSubmit: (b: { mode: RevokeMode; reasonCode: RevokeReasonCode; reason: string }) => void }) {
  const uid = useId();
  const [mode, setMode] = useState<RevokeMode | null>(null);
  const [code, setCode] = useState<RevokeReasonCode | null>(null);
  const [reason, setReason] = useState("");
  const [ok, setOk] = useState(false);
  const valid = mode !== null && revokeFormValid(code, reason, ok);
  return (
    <PanelShell title={tx("revokeTitle", lang)} lang={lang} status="ready" testId="rx-revoke-panel">
      <form className="space-y-2 text-sm" onSubmit={(e) => { e.preventDefault(); if (valid && mode && code) onSubmit({ mode, reasonCode: code, reason: reason.trim() }); }}>
        <fieldset className="space-y-1">
          <legend className="font-medium">{tx("modeLabel", lang)}</legend>
          {(["REVOKE", "REPLACE"] as const).map((m) => (
            <label key={m} className="flex min-h-10 cursor-pointer items-center gap-2">
              <input type="radio" name={`mode-${uid}`} checked={mode === m} onChange={() => setMode(m)} className={cn("h-4 w-4", FOCUS)} />
              {tx(`mode${m}` as CopyKey, lang)}
            </label>
          ))}
        </fieldset>
        <fieldset className="space-y-1">
          <legend className="font-medium">{tx("reasonCode", lang)}</legend>
          {REVOKE_REASON_CODES.map((c) => (
            <label key={c} className="flex min-h-10 cursor-pointer items-center gap-2">
              <input type="radio" name={`code-${uid}`} checked={code === c} onChange={() => setCode(c)} className={cn("h-4 w-4", FOCUS)} />
              {pick(REASON_LABEL[c], lang)}
            </label>
          ))}
        </fieldset>
        <div className="space-y-1">
          <label htmlFor={`r-${uid}`} className="font-medium">{tx("reasonText", lang)}</label>
          <Textarea id={`r-${uid}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </div>
        <p className="rounded-md border border-border bg-muted/30 px-2 py-1.5 text-xs" data-testid="rx-revoke-consequences">{tx("consequences", lang)}</p>
        <label className="flex min-h-10 cursor-pointer items-center gap-2">
          <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className={cn("h-4 w-4", FOCUS)} />
          {tx("confirmIt", lang)}
        </label>
        <Button type="submit" size="sm" variant="destructive" disabled={!valid || busy} className={FOCUS} data-testid="rx-revoke-submit">{tx("doRevoke", lang)}</Button>
      </form>
    </PanelShell>
  );
}

/* ---------- clarification inbox ---------- */

function ClarificationRow({ c, lang, onAnswer }: { c: ClarificationDto; lang: Lang; onAnswer?: (id: string, answer: string) => void }) {
  const uid = useId();
  const [ans, setAns] = useState("");
  return (
    <li className="rounded-md border border-border px-2 py-1.5" data-testid="rx-clarification" data-status={c.status}>
      <p className="text-xs text-muted-foreground">{pick(CLARIFICATION_STATUS[c.status], lang)} · {c.topic}</p>
      <p className="text-sm">{c.question}</p>
      {c.answer ? <p className="mt-1 text-sm text-muted-foreground">{c.answer}</p> : null}
      {c.status === "OPEN" && onAnswer ? (
        <div className="mt-1 space-y-1">
          <label htmlFor={`a-${uid}`} className="text-xs font-medium">{tx("answer", lang)}</label>
          <Textarea id={`a-${uid}`} value={ans} maxLength={1000} onChange={(e) => setAns(e.target.value)} />
          <Button type="button" size="sm" variant="outline" disabled={!clarificationAnswerValid(ans)} className={FOCUS} onClick={() => onAnswer(c.id, ans.trim())}>{tx("sendAnswer", lang)}</Button>
        </div>
      ) : null}
    </li>
  );
}

export function ClarificationInbox({ items, lang, status = "ready", onRetry, onAnswer }: { items: ClarificationDto[]; lang: Lang; status?: "loading" | "error" | "ready"; onRetry?: () => void; onAnswer?: (id: string, answer: string) => void }) {
  return (
    <PanelShell title={tx("inboxTitle", lang)} lang={lang} status={status} onRetry={onRetry} testId="rx-clarification-inbox">
      <p className="mb-1 text-xs text-muted-foreground">{tx("inboxNote", lang)}</p>
      {items.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="rx-inbox-empty">{tx("inboxEmpty", lang)}</p> : (
        <ul className="space-y-1.5">{items.map((c) => <ClarificationRow key={c.id} c={c} lang={lang} onAnswer={onAnswer} />)}</ul>
      )}
    </PanelShell>
  );
}

/* ---------- governed favourites and templates ---------- */

export function FavouritesPanel({ favourites, templates, lang, status = "ready", onRetry, onAdd }: { favourites: FavouriteDto[]; templates: RxTemplateDto[]; lang: Lang; status?: "loading" | "error" | "ready"; onRetry?: () => void; onAdd?: (drugName: string) => void }) {
  return (
    <PanelShell title={tx("favTitle", lang)} lang={lang} status={status} onRetry={onRetry} testId="rx-favourites">
      <p className="mb-1 text-xs text-muted-foreground" data-testid="rx-fav-note">{tx("favNote", lang)}</p>
      {favourites.length === 0 ? <p className="text-sm text-muted-foreground">{tx("favEmpty", lang)}</p> : (
        <ul className="space-y-1" aria-label={tx("favTitle", lang)}>
          {favourites.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2 text-sm" data-testid="rx-fav">
              <span dir="ltr">{f.drugName}</span>
              {onAdd ? <Button type="button" size="sm" variant="outline" className={FOCUS} onClick={() => onAdd(f.drugName)}>{tx("add", lang)}</Button> : null}
            </li>
          ))}
        </ul>
      )}
      {templates.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{tx("tplEmpty", lang)}</p> : (
        <ul className="mt-2 space-y-1.5">
          {templates.map((t) => {
            const ok = templateUsable(t);
            return (
              <li key={t.id} className="rounded-md border border-border px-2 py-1.5 text-sm" data-testid="rx-template" data-usable={ok}>
                <p className="font-medium">{lang === "ar" && t.nameAr ? t.nameAr : t.name}</p>
                <p className="text-xs text-muted-foreground">{ok ? `${tx("tplApproved", lang)} v${t.version}` : tx("tplUnavailable", lang)}</p>
                {ok && onAdd ? (
                  <ul className="mt-1">{t.lines.map((l, i) => (
                    <li key={i} className="flex items-center justify-between gap-2"><span dir="ltr">{l.drugName}</span><Button type="button" size="sm" variant="outline" className={FOCUS} onClick={() => onAdd(l.drugName)}>{tx("add", lang)}</Button></li>
                  ))}</ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </PanelShell>
  );
}
