/**
 * CM11 checklist rules. Pure: a missing link never changes a reminder body.
 * Forms are required only when the clinic has sent a form that is still open.
 * "Ready" for the desk is details + consent + forms; "on my way" is shown on its own and never cancels the visit.
 */
export type PrearrivalSteps = {
  details: boolean;
  consent: boolean;
  formsRequired: boolean;
  formsDone: boolean;
  onMyWay: boolean;
};

export function prearrivalSteps(input: {
  detailsConfirmedAt: Date | null;
  consentSignedAt: Date | null;
  onMyWayAt: Date | null;
  openFormLinks: number;
}): PrearrivalSteps {
  const formsRequired = input.openFormLinks > 0;
  return {
    details: input.detailsConfirmedAt != null,
    consent: input.consentSignedAt != null,
    formsRequired,
    formsDone: !formsRequired,
    onMyWay: input.onMyWayAt != null,
  };
}

export function prearrivalReady(steps: PrearrivalSteps): boolean {
  return steps.details && steps.consent && steps.formsDone;
}

/** Null link: the reminder text is returned unchanged. */
export function appendCheckinLink(body: string, link: string | null, label: string): string {
  if (!link) return body;
  return `${body}\n${label}: ${link}`;
}

export function prearrivalPublicUrl(token: string): string {
  const base = (process.env.APP_WEB_URL ?? process.env.PUBLIC_WEB_URL ?? "").replace(/\/+$/, "");
  const path = `/check-in/${token}`;
  return base ? `${base}${path}` : path;
}

export function phoneLast4(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : "";
}
