import i18n from "@/lib/i18n";
import { obAr, obEn } from "./onboarding-strings";

/** Merged under `ob` at import (the shared locale files stay untouched, same pattern as `pid`). */
i18n.addResourceBundle("en", "translation", { ob: obEn }, true, false);
i18n.addResourceBundle("ar", "translation", { ob: obAr }, true, false);
