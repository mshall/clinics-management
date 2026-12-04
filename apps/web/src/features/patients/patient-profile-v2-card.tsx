import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useEffectiveFlags } from "@/features/flags/use-effective-flags";
import { apiGet, apiPatch, apiPost, apiPut } from "@/lib/http";
import { canEditPatientDetails } from "@/lib/patient-edit-policy";
import { useAuthStore } from "@/stores/auth-store";

/** CM04 (clinic.patient_profile_v2): optional address, emergency contact, preferred language and channel, insurance cards. Shown only when the flag is ON. */
type Address = { line1?: string; district?: string; city?: string; governorate?: string; postalCode?: string; landmark?: string };
type Contact = { name: string; phone: string; relation?: string };
type Membership = { id: string; payerNameEn: string; payerNameAr: string; planRef: string | null; memberNumber: string; validFrom: string | null; validUntil: string | null; isPrimary: boolean; active: boolean; status: "ACTIVE" | "NOT_YET_VALID" | "EXPIRED" | "ENDED" };
type Profile = { address: Address | null; emergencyContact: Contact | null; preferredLanguage: string | null; preferredChannel: string | null; memberships: Membership[]; payers: { id: string; nameEn: string; nameAr: string }[] };
const ADDRESS_FIELDS = ["line1", "district", "city", "governorate", "postalCode", "landmark"] as const;
const CHANNELS = ["WHATSAPP", "SMS", "EMAIL", "PHONE_CALL"] as const;
const selectClass = "flex min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm";
const errorText = (e: unknown) => (e as { message?: string })?.message ?? String(e);

export function PatientProfileV2Card({ patientId }: { patientId: string }) {
  const flags = useEffectiveFlags();
  const on = flags.data?.flags.find((f) => f.key === "clinic.patient_profile_v2")?.effective === true;
  return on ? <ProfileCard patientId={patientId} /> : null;
}

function ProfileCard({ patientId }: { patientId: string }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith("ar");
  const role = useAuthStore((s) => s.user?.role);
  const navTabKeys = useAuthStore((s) => s.user?.navTabKeys);
  const navTabAccessModes = useAuthStore((s) => s.user?.navTabAccessModes);
  const canEdit = canEditPatientDetails(role, navTabKeys, navTabAccessModes);
  const qc = useQueryClient();
  const key = ["patient-profile-v2", patientId];
  const base = `/api/v1/patients/${patientId}/profile-details`;
  const q = useQuery({ queryKey: key, queryFn: () => apiGet<Profile>(base) });
  const [address, setAddress] = useState<Address>({});
  const [contact, setContact] = useState<Contact>({ name: "", phone: "", relation: "" });
  const [lang, setLang] = useState("");
  const [channel, setChannel] = useState("");
  useEffect(() => {
    if (!q.data) return;
    setAddress(q.data.address ?? {});
    setContact({ name: "", phone: "", relation: "", ...(q.data.emergencyContact ?? {}) });
    setLang(q.data.preferredLanguage ?? "");
    setChannel(q.data.preferredChannel ?? "");
  }, [q.data]);
  const done = (p: Profile) => qc.setQueryData(key, p);
  const save = useMutation({
    mutationFn: () => apiPut<Profile>(base, { address, emergencyContact: contact.name || contact.phone ? contact : null, preferredLanguage: lang || null, preferredChannel: channel || null }),
    onSuccess: (p) => { done(p); toast.success(t("patientProfileV2.saved")); },
    onError: (e) => toast.error(errorText(e)),
  });
  const [m, setM] = useState({ payerCompanyId: "", memberNumber: "", planRef: "", validFrom: "", validUntil: "" });
  const add = useMutation({
    mutationFn: () => apiPost<Profile>(`${base}/memberships`, { payerCompanyId: m.payerCompanyId, memberNumber: m.memberNumber, planRef: m.planRef || null, validFrom: m.validFrom || null, validUntil: m.validUntil || null }),
    onSuccess: (p) => { done(p); setM({ payerCompanyId: "", memberNumber: "", planRef: "", validFrom: "", validUntil: "" }); toast.success(t("patientProfileV2.cardAdded")); },
    onError: (e) => toast.error(errorText(e)),
  });
  const primary = useMutation({ mutationFn: (id: string) => apiPatch<Profile>(`${base}/memberships/${id}`, { isPrimary: true }), onSuccess: done, onError: (e) => toast.error(errorText(e)) });
  const end = useMutation({ mutationFn: (id: string) => apiPost<Profile>(`${base}/memberships/${id}/end`, {}), onSuccess: done, onError: (e) => toast.error(errorText(e)) });
  if (!q.data) return null;
  const tone: Record<Membership["status"], string> = { ACTIVE: "text-emerald-700 dark:text-emerald-400", NOT_YET_VALID: "text-amber-700 dark:text-amber-400", EXPIRED: "text-red-700 dark:text-red-400", ENDED: "text-muted-foreground" };
  return (
    <Card data-testid="patient-profile-v2">
      <CardHeader><CardTitle className="text-base">{t("patientProfileV2.title")}</CardTitle></CardHeader>
      <CardContent className="space-y-5 text-sm">
        <fieldset className="space-y-2" disabled={!canEdit}>
          <legend className="font-medium">{t("patientProfileV2.address")}</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {ADDRESS_FIELDS.map((f) => (
              <div key={f} className="space-y-1">
                <Label htmlFor={`pp-${f}`}>{t(`patientProfileV2.addr.${f}`)}</Label>
                <Input id={`pp-${f}`} className="min-h-11" value={address[f] ?? ""} onChange={(e) => setAddress({ ...address, [f]: e.target.value })} />
              </div>
            ))}
          </div>
        </fieldset>
        <fieldset className="space-y-2" disabled={!canEdit}>
          <legend className="font-medium">{t("patientProfileV2.emergencyContact")}</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="space-y-1"><Label htmlFor="pp-ec-name">{t("patientProfileV2.ecName")}</Label><Input id="pp-ec-name" className="min-h-11" value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="pp-ec-phone">{t("patientProfileV2.ecPhone")}</Label><Input id="pp-ec-phone" type="tel" dir="ltr" className="min-h-11" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="pp-ec-rel">{t("patientProfileV2.ecRelation")}</Label><Input id="pp-ec-rel" className="min-h-11" value={contact.relation ?? ""} onChange={(e) => setContact({ ...contact, relation: e.target.value })} /></div>
          </div>
        </fieldset>
        <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2" disabled={!canEdit}>
          <div className="space-y-1">
            <Label htmlFor="pp-lang">{t("patientProfileV2.language")}</Label>
            <select id="pp-lang" className={selectClass} value={lang} onChange={(e) => setLang(e.target.value)}>
              <option value="">{t("patientProfileV2.notSet")}</option><option value="ar">العربية</option><option value="en">English</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pp-channel">{t("patientProfileV2.channel")}</Label>
            <select id="pp-channel" className={selectClass} value={channel} onChange={(e) => setChannel(e.target.value)}>
              <option value="">{t("patientProfileV2.notSet")}</option>
              {CHANNELS.map((c) => <option key={c} value={c}>{t(`patientProfileV2.channels.${c}`)}</option>)}
            </select>
          </div>
        </fieldset>
        {canEdit ? <Button type="button" className="min-h-11" disabled={save.isPending} onClick={() => save.mutate()}>{t("patientProfileV2.save")}</Button> : null}

        <div className="space-y-2 border-t pt-4">
          <h3 className="font-medium">{t("patientProfileV2.insurance")}</h3>
          {q.data.memberships.length === 0 ? <p className="text-muted-foreground">{t("patientProfileV2.noCards")}</p> : (
            <ul className="space-y-2">
              {q.data.memberships.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2" data-testid="pp-membership">
                  <span>
                    <span className="font-medium">{ar ? x.payerNameAr || x.payerNameEn : x.payerNameEn}</span>
                    {" · "}<span dir="ltr" className="ltr-nums">{x.memberNumber}</span>
                    {x.planRef ? ` · ${x.planRef}` : ""}
                    {x.validUntil ? <> · {t("patientProfileV2.until")} <span className="ltr-nums">{x.validUntil}</span></> : null}
                    {" · "}<span className={tone[x.status]}>{t(`patientProfileV2.status.${x.status}`)}</span>
                    {x.isPrimary ? ` · ${t("patientProfileV2.primary")}` : ""}
                  </span>
                  {canEdit && x.active ? (
                    <span className="flex gap-1">
                      {!x.isPrimary ? <Button type="button" variant="ghost" className="min-h-11" onClick={() => primary.mutate(x.id)}>{t("patientProfileV2.makePrimary")}</Button> : null}
                      <Button type="button" variant="ghost" className="min-h-11" onClick={() => end.mutate(x.id)}>{t("patientProfileV2.end")}</Button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {canEdit ? (
            q.data.payers.length === 0 ? <p className="text-muted-foreground">{t("patientProfileV2.noPayers")}</p> : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="pp-payer">{t("patientProfileV2.payer")}</Label>
                  <select id="pp-payer" className={selectClass} value={m.payerCompanyId} onChange={(e) => setM({ ...m, payerCompanyId: e.target.value })}>
                    <option value="">{t("patientProfileV2.choose")}</option>
                    {q.data.payers.map((p) => <option key={p.id} value={p.id}>{ar ? p.nameAr || p.nameEn : p.nameEn}</option>)}
                  </select>
                </div>
                <div className="space-y-1"><Label htmlFor="pp-member">{t("patientProfileV2.memberNumber")}</Label><Input id="pp-member" dir="ltr" className="min-h-11" value={m.memberNumber} onChange={(e) => setM({ ...m, memberNumber: e.target.value })} /></div>
                <div className="space-y-1"><Label htmlFor="pp-plan">{t("patientProfileV2.plan")}</Label><Input id="pp-plan" className="min-h-11" value={m.planRef} onChange={(e) => setM({ ...m, planRef: e.target.value })} /></div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1"><Label htmlFor="pp-from">{t("patientProfileV2.validFrom")}</Label><Input id="pp-from" type="date" className="min-h-11" value={m.validFrom} onChange={(e) => setM({ ...m, validFrom: e.target.value })} /></div>
                  <div className="space-y-1"><Label htmlFor="pp-until">{t("patientProfileV2.validUntil")}</Label><Input id="pp-until" type="date" className="min-h-11" value={m.validUntil} onChange={(e) => setM({ ...m, validUntil: e.target.value })} /></div>
                </div>
                <Button type="button" variant="outline" className="min-h-11 sm:col-span-2 sm:w-fit" disabled={!m.payerCompanyId || !m.memberNumber.trim() || add.isPending} onClick={() => add.mutate()}>{t("patientProfileV2.addCard")}</Button>
              </div>
            )
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
