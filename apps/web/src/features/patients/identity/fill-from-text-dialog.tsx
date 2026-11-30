import { useMutation } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { apiErrorMessage } from "@/features/platform/platform-shared";
import { postIdOcrDraft, postVoiceDraft, splitFullName } from "./identity-api";
import "./identity-i18n";

/** What a draft can fill. Every value is unconfirmed; `uncertain` names the form fields the user must check, and `approxAge` stays an age. */
export type DraftFill = {
  source: "VOICE_TRANSCRIPT_UNCONFIRMED" | "OCR_UNCONFIRMED";
  firstNameEn?: string; lastNameEn?: string; firstNameAr?: string; lastNameAr?: string;
  phone?: string; nationalId?: string; gender?: "M" | "F"; approxAgeYears?: number;
  /** Every field the draft filled is highlighted for review; low confidence ones are flagged with `uncertain` too. */
  filled: string[];
  uncertain: string[];
};

type Mode = "voice" | "id";
const UNCONFIRMED_CONFIDENCE = 0.65; // pasted text has no recogniser confidence: every line is treated as unverified

/** "Fill from text" helper: paste what the patient said or text read from an ID card. Calls the draft endpoints, which never write a patient. */
export function FillFromTextDialog({ open, onOpenChange, voiceOn, idOn, onApply }: { open: boolean; onOpenChange: (o: boolean) => void; voiceOn: boolean; idOn: boolean; onApply: (d: DraftFill) => void }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>(voiceOn ? "voice" : "id");
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const run = useMutation({
    mutationFn: async (): Promise<DraftFill | null> => {
      if (mode === "voice") {
        const r = await postVoiceDraft(text);
        const d = r.draft;
        const out: DraftFill = { source: r.source, filled: [], uncertain: [] };
        const mark = (field: string, e: { uncertain: boolean } | null) => { if (e) { out.filled.push(field); if (e.uncertain) out.uncertain.push(field); } };
        if (d.nameEn) { const n = splitFullName(d.nameEn.value); out.firstNameEn = n.first; out.lastNameEn = n.last; mark("firstNameEn", d.nameEn); mark("lastNameEn", d.nameEn); }
        if (d.nameAr) { const n = splitFullName(d.nameAr.value); out.firstNameAr = n.first; out.lastNameAr = n.last; mark("firstNameAr", d.nameAr); mark("lastNameAr", d.nameAr); }
        if (d.mobile) { out.phone = d.mobile.value; mark("phone", d.mobile); }
        if (d.nationalId) { out.nationalId = d.nationalId.value; mark("nationalId", d.nationalId); }
        if (d.sex) { out.gender = d.sex.value === "female" ? "F" : "M"; mark("gender", d.sex); }
        if (d.approxAgeYears) { out.approxAgeYears = d.approxAgeYears.value; }
        return out.filled.length || out.approxAgeYears ? out : null;
      }
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 60).map((l) => ({ text: l.slice(0, 200), confidence: UNCONFIRMED_CONFIDENCE }));
      const r = await postIdOcrDraft(lines);
      const d = r.draft;
      const out: DraftFill = { source: r.source, filled: [], uncertain: [] };
      if (d.nameAr) { const n = splitFullName(d.nameAr.value); out.firstNameAr = n.first; out.lastNameAr = n.last; out.filled.push("firstNameAr", "lastNameAr"); if (d.nameAr.uncertain) out.uncertain.push("firstNameAr", "lastNameAr"); }
      if (d.nationalId) { out.nationalId = d.nationalId.value; out.filled.push("nationalId"); if (d.nationalId.uncertain) out.uncertain.push("nationalId"); }
      if (d.sex) { out.gender = d.sex.value === "female" ? "F" : "M"; out.filled.push("gender"); if (d.sex.uncertain) out.uncertain.push("gender"); }
      // The decoded birth date is NOT filled here: the national id field offers it with an explicit "Apply birth date" button.
      return out.filled.length ? out : null;
    },
    onSuccess: (d) => {
      if (!d) { setMsg(t("pid.fill.nothing")); return; }
      onApply(d);
      setText(""); setMsg(null);
      onOpenChange(false);
    },
    onError: (e) => setMsg(apiErrorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="fill-from-text-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileText className="size-4" aria-hidden />{t("pid.fill.title")}</DialogTitle>
          <DialogDescription>{t("pid.fill.hint")}</DialogDescription>
        </DialogHeader>
        <div role="tablist" className="flex gap-2">
          {voiceOn ? <Button type="button" role="tab" aria-selected={mode === "voice"} size="sm" variant={mode === "voice" ? "default" : "outline"} onClick={() => setMode("voice")}>{t("pid.fill.tabVoice")}</Button> : null}
          {idOn ? <Button type="button" role="tab" aria-selected={mode === "id"} size="sm" variant={mode === "id" ? "default" : "outline"} onClick={() => setMode("id")}>{t("pid.fill.tabId")}</Button> : null}
        </div>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 4000))}
          rows={7}
          maxLength={4000}
          placeholder={mode === "voice" ? t("pid.fill.placeholderVoice") : t("pid.fill.placeholderId")}
          className={cn("min-h-[8rem]")}
          data-testid="fill-from-text-input"
        />
        {msg ? <p className="text-sm text-destructive" role="alert">{msg}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel", "Cancel")}</Button>
          <Button type="button" disabled={run.isPending || !text.trim() || (mode === "voice" ? !voiceOn : !idOn)} onClick={() => run.mutate()} data-testid="fill-from-text-run">
            {run.isPending ? t("pid.fill.running") : t("pid.fill.run")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
