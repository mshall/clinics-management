import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "@/locales/en.json";
import { persistLocale, readStoredLocale } from "@/lib/locale-cookie";
import { applyNumeralPreferenceToDocument } from "@/lib/arabic-numerals";

export const supportedLngs = ["en", "ar"] as const;
export type AppLocale = (typeof supportedLngs)[number];

function applyDocumentDirection(lng: string) {
  const rtl = lng === "ar";
  document.documentElement.dir = rtl ? "rtl" : "ltr";
  document.documentElement.lang = lng === "ar" ? "ar-EG" : "en";
  if (document.documentElement.dataset.edition !== "nurse") document.title = i18n.t("app.docTitle", { lng }); // Nurse edition owns its own title (edition.ts)
  applyNumeralPreferenceToDocument();
}

const initialLocale = readStoredLocale();

/**
 * Performance (UX pass, 3 Dec 2026): English (the fallback) is bundled; the Arabic catalogue (370 KB) is a separate chunk fetched only when
 * Arabic is in use. Every language switch goes through `changeLanguage`, which loads the catalogue first, so no screen ever renders Arabic
 * with English text; the first render waits for `localeReady` (main.tsx) when the stored language is Arabic.
 */
let arabicLoaded: Promise<void> | null = null;
function loadArabic(): Promise<void> {
  arabicLoaded ??= import("@/locales/ar.json").then((m) => {
    // deep merge, never overwrite: feature catalogues (pid, onboarding ...) may already have added their Arabic keys
    i18n.addResourceBundle("ar", "translation", (m as { default: Record<string, unknown> }).default, true, false);
  });
  return arabicLoaded;
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
  },
  lng: initialLocale,
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

const rawChangeLanguage = i18n.changeLanguage.bind(i18n);
i18n.changeLanguage = (async (lng?: string, cb?: Parameters<typeof rawChangeLanguage>[1]) => {
  if (lng?.startsWith("ar")) await loadArabic().catch(() => undefined); // offline: English fallback rather than a blocked switch
  return rawChangeLanguage(lng, cb);
}) as typeof i18n.changeLanguage;

/** Load a language's catalogue without switching to it (e.g. printing an Arabic poster from an English session). */
export function ensureLocale(lng: string): Promise<void> {
  return lng.startsWith("ar") ? loadArabic().catch(() => undefined) : Promise.resolve();
}

/** Resolves when the catalogue of the starting language is in memory (immediately for English). */
export const localeReady: Promise<void> = initialLocale === "ar"
  ? loadArabic().catch(() => undefined).then(() => applyDocumentDirection(i18n.language))
  : Promise.resolve();

applyDocumentDirection(i18n.language);
i18n.on("languageChanged", (lng) => {
  applyDocumentDirection(lng);
  persistLocale(lng as AppLocale);
});

export default i18n;
