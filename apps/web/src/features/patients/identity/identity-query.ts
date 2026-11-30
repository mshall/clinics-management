import { nationalIdDigits } from "./eg-national-id";
import type { MatchQuery } from "./identity-api";

/** Enough to be worth a server call (the server decides again): a 14 digit id, a phone, or a name together with a date of birth. */
export function queryIsWorthSending(q: MatchQuery): boolean {
  const nid = q.nationalId ? nationalIdDigits(q.nationalId).length === 14 : false;
  const phone = (q.phone ?? "").replace(/\D/g, "").length >= 9;
  const name = Boolean((q.nameEn ?? "").trim().split(/\s+/).filter(Boolean).length >= 2 || (q.nameAr ?? "").trim().split(/\s+/).filter(Boolean).length >= 2);
  return nid || phone || (name && Boolean(q.dob));
}
