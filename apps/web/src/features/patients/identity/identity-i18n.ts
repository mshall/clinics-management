import i18n from "@/lib/i18n";
import { pidAr, pidEn } from "./identity-strings";

/** Merged under `pid` at import (the shared locale files stay untouched, same pattern as Pay). */
i18n.addResourceBundle("en", "translation", { pid: pidEn }, true, false);
i18n.addResourceBundle("ar", "translation", { pid: pidAr }, true, false);
