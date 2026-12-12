import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/http";
import { AlertPanel, ClarificationInbox, FavouritesPanel, PanelShell, RevokeReplacePanel, SigningStatusPanel } from "./rx-trust-panels";
import { tx } from "./rx-trust-copy";
import { langOf, type AlertOutcome, type ClarificationDto, type ClinicalAlertDto, type FavouriteDto, type RxTemplateDto, type SigningStatusDto } from "./rx-trust-model";

/**
 * WP6 UX-01 container. OFF unless VITE_RX_DOCTOR_WORKSPACE_V2=true.
 * NEEDS_API: the HTTP routes below do not exist yet (WP2 services have no controllers, WP5 clarification events are not vendored).
 * Until they do, every query fails and the panels show their error state with a retry: nothing is invented client-side.
 */
type TrustDto = { signing: SigningStatusDto; alerts: { outcome: AlertOutcome; items: ClinicalAlertDto[] }; role: string };

export function RxDoctorWorkspace({ encounterId }: { encounterId: string }) {
  const { i18n } = useTranslation();
  const lang = langOf(i18n.language);
  const qc = useQueryClient();
  const base = `/api/v1/encounters/${encounterId}/prescription`;
  const trust = useQuery({ queryKey: ["rx-trust", encounterId], queryFn: () => apiGet<TrustDto>(`${base}/trust`), retry: false });
  const inbox = useQuery({ queryKey: ["rx-clar", encounterId], queryFn: () => apiGet<ClarificationDto[]>(`${base}/clarifications`), retry: false });
  const favs = useQuery({ queryKey: ["rx-favs"], queryFn: () => apiGet<{ favourites: FavouriteDto[]; templates: RxTemplateDto[] }>(`/api/v1/prescription-favourites`), retry: false });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["rx-trust", encounterId] });
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
  const sign = useMutation({ mutationFn: () => apiPost(`${base}/signing-sessions`, {}), onSuccess: refresh, onError: fail });
  const respond = useMutation({ mutationFn: (b: object) => apiPost(`${base}/alert-responses`, b), onSuccess: refresh, onError: fail });
  const revoke = useMutation({ mutationFn: (b: object) => apiPost(`${base}/revoke`, b), onSuccess: refresh, onError: fail });
  const answer = useMutation({ mutationFn: (b: { id: string; answer: string }) => apiPost(`${base}/clarifications/${b.id}/answer`, { answer: b.answer }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["rx-clar", encounterId] }), onError: fail });
  const s = (q: { isPending: boolean; isError: boolean }) => (q.isPending ? "loading" : q.isError ? "error" : "ready") as "loading" | "error" | "ready";

  return (
    <div className="w-full space-y-2" data-testid="rx-doctor-workspace">
      {trust.data ? <SigningStatusPanel status={trust.data.signing} lang={lang} now={new Date()} busy={sign.isPending} onRequestSignature={() => sign.mutate()} /> : <PanelShell title={tx("signingTitle", lang)} lang={lang} status={s(trust)} onRetry={() => void trust.refetch()} testId="rx-signing-status" />}
      {trust.data ? <AlertPanel outcome={trust.data.alerts.outcome} alerts={trust.data.alerts.items} lang={lang} role={trust.data.role} onRespond={(b) => respond.mutate(b)} /> : null}
      <ClarificationInbox items={inbox.data ?? []} lang={lang} status={s(inbox)} onRetry={() => void inbox.refetch()} onAnswer={(id, a) => answer.mutate({ id, answer: a })} />
      <FavouritesPanel favourites={favs.data?.favourites ?? []} templates={favs.data?.templates ?? []} lang={lang} status={s(favs)} onRetry={() => void favs.refetch()} />
      <RevokeReplacePanel lang={lang} busy={revoke.isPending} onSubmit={(b) => revoke.mutate(b)} />
    </div>
  );
}
