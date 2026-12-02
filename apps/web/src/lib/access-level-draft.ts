import {
  accessLevelFromMode,
  modeFromAccessLevel,
  type NavTabAccessLevel,
  type NavTabAccessMode,
} from "./nav-tab-access-policy";

/** "unset" = no level saved for this user (role defaults apply); never pre-selected as a real level. */
export type AccessLevelChoice = NavTabAccessLevel | "unset";

export type UserNavTabGrantView = {
  tabKeys: string[] | null;
  tabAccessModes?: Record<string, NavTabAccessMode> | null;
  tabAccessLevels?: Record<string, NavTabAccessLevel> | null;
  accessSource?: "user" | "role";
};

/**
 * Dropdown values exactly as saved on the server. A saved per-user grant gives every saved tab a level
 * (a saved tab with no explicit mode is Full Access, which is what the API enforces). With no saved grant
 * every tab shows "Not set": the role defaults apply and nothing is pretended.
 */
export function seedAccessLevels(
  grant: UserNavTabGrantView | null | undefined,
  draftKeys: Iterable<string>,
): Record<string, AccessLevelChoice> {
  const out: Record<string, AccessLevelChoice> = {};
  const saved = grant?.tabKeys?.length ? new Set(grant.tabKeys) : null;
  for (const key of draftKeys) {
    if (key === "profile") continue;
    if (!saved || !saved.has(key)) {
      out[key] = "unset";
      continue;
    }
    const level = grant?.tabAccessLevels?.[key];
    out[key] = level ?? accessLevelFromMode(grant?.tabAccessModes?.[key]);
  }
  return out;
}

/** Save payload: every checked tab needs an explicit level (no silent default). */
export function accessModesPayload(
  tabKeys: Iterable<string>,
  levels: Record<string, AccessLevelChoice>,
): { ok: true; tabAccessModes: Record<string, NavTabAccessMode> } | { ok: false; missing: string[] } {
  const modes: Record<string, NavTabAccessMode> = {};
  const missing: string[] = [];
  for (const key of tabKeys) {
    if (key === "profile") continue;
    const level = levels[key];
    if (!level || level === "unset") missing.push(key);
    else modes[key] = modeFromAccessLevel(level);
  }
  if (missing.length) return { ok: false, missing: missing.sort((a, b) => a.localeCompare(b)) };
  return { ok: true, tabAccessModes: modes };
}

/** Fingerprint of the saved grant, so the draft re-seeds when levels change even if the tab list does not. */
export function grantFingerprint(grant: UserNavTabGrantView | null | undefined): string {
  if (!grant) return "";
  return JSON.stringify({
    k: grant.tabKeys ?? null,
    m: grant.tabAccessModes ?? null,
    l: grant.tabAccessLevels ?? null,
  });
}
