/* Health Twin 3D (shared engine E51) for one patient. Registered only when VITE_HEALTH_TWIN=1; off by default. */
import manifest from "@kiorex/health-twin/assets/sagitta-classic-v1.nowasm.manifest.json";
// The WebAssembly-free variant: this app's CSP does not allow 'wasm-unsafe-eval' and is not loosened for it.
import glbUrl from "@kiorex/health-twin/assets/sagitta-classic-v1.nowasm.glb?url";
import { validateManifest, type ModelManifest } from "@kiorex/health-twin/contracts";
import { resolveAssets } from "@kiorex/health-twin/core";
import { AnatomyExplorer, BRAIN_ASSET_NOWASM, brainPlugin, catalogPlugins, createSpecialtyRegistry, modelFromSnapshots, SDK_VERSION, specialtyFlag } from "@kiorex/health-twin/react";
import "@kiorex/health-twin/styles.css";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { apiGet } from "@/lib/http";
import { useAuthStore } from "@/stores/auth-store";
import { isDarkTheme, useThemeStore } from "@/stores/theme-store";
import { clinicSnapshot, type ClinicPatient, type ClinicSummary, type ClinicTimelineItem } from "./clinic-snapshot";

const classic = manifest as unknown as ModelManifest;

// Specialty modules are off unless listed here at build time, e.g. "brain,cardiology". Generic anatomy only: no
// patient imaging is passed to them.
const SPECIALTY_FLAGS = String(import.meta.env.VITE_HEALTH_TWIN_SPECIALTIES ?? "")
  .split(",")
  .filter(Boolean)
  .map((id) => specialtyFlag(id));
const registry = createSpecialtyRegistry();
[brainPlugin(() => () => {}), ...catalogPlugins(() => () => {})].forEach((p) => registry.register(p));
const environment = { coreVersion: SDK_VERSION, enabledFlags: SPECIALTY_FLAGS, permissions: [] };
const assets = `${import.meta.env.BASE_URL}health-twin/`;

export function HealthTwinPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const locale = i18n.language?.startsWith("ar") ? "ar" : "en";
  const tenantId = useAuthStore((s) => s.user?.tenantId ?? null);
  const themeId = useThemeStore((s) => s.themeId);

  const patient = useQuery({ queryKey: ["health-twin", id, "patient"], queryFn: () => apiGet<ClinicPatient>(`/api/v1/patients/${id}`) });
  const summary = useQuery({ queryKey: ["health-twin", id, "summary"], queryFn: () => apiGet<ClinicSummary>(`/api/v1/patients/${id}/summary`) });
  const timeline = useQuery({
    queryKey: ["health-twin", id, "timeline"],
    queryFn: () => apiGet<{ items: ClinicTimelineItem[] }>(`/api/v1/patients/${id}/timeline?types=VISIT,OPERATION,DOCUMENT&limit=40`),
  });

  const asset = useMemo(() => resolveAssets(classic, { classic: glbUrl }, window.location.href), []);
  const model = useMemo(() => {
    if (!patient.data || !tenantId || summary.isPending || timeline.isPending) return null;
    const snapshot = clinicSnapshot({
      tenantId,
      patientId: id,
      patient: patient.data,
      summary: summary.data,
      timeline: timeline.data?.items,
      locale,
      now: new Date().toISOString(),
    });
    return modelFromSnapshots([snapshot], asset.manifest, locale);
  }, [patient.data, summary.data, summary.isPending, timeline.data, timeline.isPending, tenantId, id, locale, asset]);

  if (patient.isError || validateManifest(asset.manifest).length)
    return (
      <p role="alert" className="p-6 text-sm text-red-700">
        {t("common.error", { defaultValue: "Something went wrong" })}
      </p>
    );
  if (!model) return <p className="p-6 text-sm opacity-70">{t("common.loading", { defaultValue: "Loading…" })}</p>;

  return (
    <div className="flex flex-col" style={{ height: "calc(100dvh - 7rem)", minHeight: 560 }}>
      <div className="min-h-0 flex-1">
        <AnatomyExplorer
        contextKey={`${tenantId}:${id}`}
        registry={registry}
        environment={environment}
        specialtyBaseUrl={`${assets}specialties/`}
        brain={{ assetBaseUrl: `${assets}models/`, asset: BRAIN_ASSET_NOWASM }}
        body={{
          manifest: asset.manifest,
          assetBaseUrl: asset.assetBaseUrl,
          model,
          config: { locale, theme: isDarkTheme(themeId) ? "dark" : "light" },
          actions: { onBack: () => navigate(`/patients/${id}`) },
        }}
      />
      </div>
      <p className="px-3 py-1 text-xs opacity-70" dir="ltr">
        Anatomy: BodyParts3D, © The Database Center for Life Science, licensed under CC Attribution 4.0 International.
      </p>
    </div>
  );
}
