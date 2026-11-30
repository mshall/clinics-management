import i18n from "@/lib/i18n";
import { labOrdersAr, labOrdersEn } from "./lab-orders-strings";

let registered = false;
export function registerLabOrdersI18n(): void {
  if (registered) return;
  registered = true;
  i18n.addResourceBundle("en", "translation", { labOrders: labOrdersEn }, true, true);
  i18n.addResourceBundle("ar", "translation", { labOrders: labOrdersAr }, true, true);
}
registerLabOrdersI18n();
