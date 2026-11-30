import i18n from "@/lib/i18n";
import { onbAr, onbEn } from "./onboarding-strings";

/** Merged under `onb` at import (the shared locale files stay untouched, same pattern as `pid`). */
i18n.addResourceBundle("en", "translation", { onb: onbEn }, true, false);
i18n.addResourceBundle("ar", "translation", { onb: onbAr }, true, false);
