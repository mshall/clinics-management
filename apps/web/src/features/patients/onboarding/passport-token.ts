/** The text of a scanned Health Passport QR is the token itself (`kxhp1.<payload>.<signature>`); some readers wrap it in a URL. Returns null when no token is in the text. */
export function extractPassportToken(text: string | null | undefined): string | null {
  const t = (text ?? "").trim();
  if (!t || t.length > 2000) return null;
  if (/^kxhp1\.[A-Za-z0-9_.-]+$/.test(t)) return t;
  const m = /kxhp1\.[A-Za-z0-9_.-]{8,}/.exec(t);
  return m ? m[0] : null;
}

/** Seconds left until an ISO instant (never negative). */
export function secondsLeft(expiresAt: string, now: number): number {
  const ms = Date.parse(expiresAt) - now;
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 1000)) : 0;
}
