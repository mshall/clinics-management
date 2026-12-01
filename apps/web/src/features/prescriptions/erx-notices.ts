/** eRx doctor notices (pure rules). The server decides what exists; this only picks the wording key and the unread ones for one visit. */
export const ERX_NOTICE_KINDS = ["RX_CANCELLED", "RX_SUPERSEDED", "RX_PHARMACY_CHOSEN", "RX_PHARMACY_CHANGED"] as const;
export type ErxNoticeKind = (typeof ERX_NOTICE_KINDS)[number];
export type ErxNoticeDto = { id: string; encounterId: string; rxId: string; version: number | null; kind: string; pharmacyName: string | null; createdAt: string; readAt: string | null };

export const isErxNoticeKind = (k: unknown): k is ErxNoticeKind => typeof k === "string" && (ERX_NOTICE_KINDS as readonly string[]).includes(k);

/** Notices for one visit, newest first; an unknown kind from a newer server is dropped rather than shown as a blank line. */
export function noticesForVisit(items: ErxNoticeDto[] | undefined | null, encounterId: string): ErxNoticeDto[] {
  return (items ?? []).filter((n) => n.encounterId === encounterId && isErxNoticeKind(n.kind)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export const noticeI18nKey = (kind: ErxNoticeKind): string => `erx.notice.${kind}`;
