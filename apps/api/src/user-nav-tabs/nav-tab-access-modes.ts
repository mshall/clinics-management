import { VALID_NAV_TAB_KEYS } from "./nav-tab-keys";

/**
 * Stored per-tab access token (UserNavTabGrant.tabAccessModes JSON).
 *
 * - "read"  = View Access (view only)
 * - "edit"  = Edit Access (view and edit, no delete)
 * - "write" = Full Access (view, edit and delete)
 *
 * "read" and "write" are the original tokens, kept on disk unchanged so every existing assignment keeps
 * exactly the access it had: before the three-level model a "write" (or missing) mode allowed deletes
 * wherever the role allowed them, so it maps to Full Access; "read" maps to View Access.
 */
export type NavTabAccessMode = "read" | "edit" | "write";

/** Admin-facing access level (API + UI vocabulary). */
export type NavTabAccessLevel = "view" | "edit" | "full";

export const NAV_TAB_ACCESS_LEVELS: readonly NavTabAccessLevel[] = ["full", "edit", "view"];

/** Accepts stored tokens and the admin-facing level names; anything else is ignored. */
export function normalizeTabAccessMode(raw: unknown): NavTabAccessMode | null {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "read" || v === "view") return "read";
  if (v === "edit") return "edit";
  if (v === "write" || v === "full") return "write";
  return null;
}

export function accessLevelFromMode(mode: NavTabAccessMode): NavTabAccessLevel {
  if (mode === "read") return "view";
  if (mode === "edit") return "edit";
  return "full";
}

export function modeFromAccessLevel(level: NavTabAccessLevel): NavTabAccessMode {
  if (level === "view") return "read";
  if (level === "edit") return "edit";
  return "write";
}

export function modeAllowsMutate(mode: NavTabAccessMode): boolean {
  return mode !== "read";
}

export function modeAllowsDelete(mode: NavTabAccessMode): boolean {
  return mode === "write";
}

export function parseTabAccessModes(raw: unknown): Record<string, NavTabAccessMode> {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, NavTabAccessMode> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_NAV_TAB_KEYS.has(key)) continue;
    const mode = normalizeTabAccessMode(val);
    if (mode) out[key] = mode;
  }
  return out;
}

/** Keep only modes for tabs in the grant; default missing keys to write (Full Access, the pre-existing behaviour). */
export function sanitizeTabAccessModes(
  tabKeys: string[],
  requested: Record<string, unknown> | null | undefined,
): Record<string, NavTabAccessMode> | null {
  const parsed = requested ?? {};
  const out: Record<string, NavTabAccessMode> = {};
  for (const key of tabKeys) {
    if (key === "profile") continue;
    out[key] = normalizeTabAccessMode(parsed[key]) ?? "write";
  }
  const allWrite = Object.values(out).every((m) => m === "write");
  if (allWrite) return null;
  return out;
}

export function tabAccessModeForTab(
  modes: Record<string, NavTabAccessMode> | null | undefined,
  tab: string,
): NavTabAccessMode {
  const m = modes?.[tab];
  return m === "read" || m === "edit" ? m : "write";
}

/**
 * Per-tab access level as stored for a saved user grant: every saved tab gets a level (a tab saved without
 * an explicit mode is Full Access, which is what the API enforces for it). Returns null for role defaults.
 */
export function tabAccessLevelsForGrant(
  tabKeys: string[] | null,
  modes: Record<string, NavTabAccessMode> | null | undefined,
): Record<string, NavTabAccessLevel> | null {
  if (!tabKeys?.length) return null;
  const out: Record<string, NavTabAccessLevel> = {};
  for (const key of tabKeys) {
    if (key === "profile") continue;
    out[key] = accessLevelFromMode(tabAccessModeForTab(modes, key));
  }
  return out;
}
