import i18n from "@/lib/i18n";
import { obAr, obEn } from "./onboarding-strings";
import { onbAr, onbEn } from "./onb-strings";

/** Merged under `ob` (phase 1A: passport, kiosk, offline, emergency) and `onb` (phase 1B: invites, analytics, relationships) at import (the shared locale files stay untouched, same pattern as `pid`). */
i18n.addResourceBundle("en", "translation", { ob: obEn }, true, false);
i18n.addResourceBundle("ar", "translation", { ob: obAr }, true, false);
i18n.addResourceBundle("en", "translation", { onb: onbEn }, true, false);
i18n.addResourceBundle("ar", "translation", { onb: onbAr }, true, false);
