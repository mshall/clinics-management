import i18n from "@/lib/i18n";
import { radiologyReferralsAr, radiologyReferralsEn } from "./radiology-referrals-strings";

let registered = false;
export function registerRadiologyReferralsI18n(): void {
  if (registered) return;
  registered = true;
  i18n.addResourceBundle("en", "translation", { radiologyReferrals: radiologyReferralsEn }, true, true);
  i18n.addResourceBundle("ar", "translation", { radiologyReferrals: radiologyReferralsAr }, true, true);
}
registerRadiologyReferralsI18n();
