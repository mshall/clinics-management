import type { AdminAuditFieldChangeDto, AdminAuditLogItemDto } from "@/lib/api-types";
import { NAV_TAB_I18N } from "../features/admin/org-nav-tab-i18n";
import type { NavItemKey } from "@/lib/nav-policy";

/** Plain-language helpers for the admin audit page (pure: unit-tested without React). */

export type AuditVerb = "create" | "update" | "delete" | "view" | "login" | "permission" | "denied" | "other";

const PERMISSION_ACTIONS = new Set(["USER_ACCESS_LEVELS_CHANGED", "USER_PRIMARY_ROLE_CHANGED", "UPDATE_USERNAVTAB"]);

export function auditVerb(action: string): AuditVerb {
  const a = action.toUpperCase();
  if (a.endsWith("_DENIED")) return "denied";
  if (PERMISSION_ACTIONS.has(a)) return "permission";
  if (a === "LOGIN" || a === "LOGOUT") return "login";
  if (a.startsWith("DELETE_") || a.startsWith("BULK_DELETE_")) return "delete";
  if (a.startsWith("CREATE_") || a.startsWith("UPLOAD_")) return "create";
  if (a.startsWith("UPDATE_") || a.startsWith("FINALIZE_") || a.startsWith("CROP_")) return "update";
  if (a.startsWith("VIEW_")) return "view";
  return "other";
}

/** The verb an attempted (denied) action would have had. */
export function deniedBaseVerb(action: string): AuditVerb {
  return auditVerb(action.replace(/_DENIED$/i, ""));
}

type T = (key: string, fallback: string, opts?: Record<string, unknown>) => string;

const RESOURCE_FALLBACK: Record<string, string> = {
  Operation: "an operation",
  Patient: "a patient",
  Appointment: "an appointment",
  Encounter: "a visit",
  Expense: "an expense",
  RevenueEntry: "a revenue entry",
  User: "a user",
  user: "a user",
  UserNavTab: "a user's access levels",
  Clinic: "a clinic",
  Document: "a document",
  EncounterDocument: "a visit document",
  Auth: "the account",
};

export function auditResourceLabel(resource: string, t: T): string {
  return t(`admin.auditResource.${resource}`, RESOURCE_FALLBACK[resource] ?? resource.replace(/_/g, " ").toLowerCase());
}

export function auditActorLabel(row: Pick<AdminAuditLogItemDto, "actorDisplayName" | "actorEmail">, t: T): string {
  return row.actorDisplayName ?? row.actorEmail ?? t("admin.auditSystemActor", "The system");
}

/** One sentence, e.g. "Sara Ali deleted an operation." / "Omar tried to delete an operation; the system refused." */
export function auditSentence(row: AdminAuditLogItemDto, t: T): string {
  const actor = auditActorLabel(row, t);
  const target = auditResourceLabel(row.resource, t);
  const verb = auditVerb(row.action);
  const params = { actor, target };
  switch (verb) {
    case "create":
      return t("admin.auditSentenceCreate", "{{actor}} created {{target}}.", params);
    case "update":
      return t("admin.auditSentenceUpdate", "{{actor}} changed {{target}}.", params);
    case "delete":
      return t("admin.auditSentenceDelete", "{{actor}} deleted {{target}}.", params);
    case "view":
      return t("admin.auditSentenceView", "{{actor}} opened {{target}}.", params);
    case "login":
      return t("admin.auditSentenceLogin", "{{actor}} signed in.", params);
    case "permission":
      return row.action.toUpperCase() === "USER_PRIMARY_ROLE_CHANGED"
        ? t("admin.auditSentenceRole", "{{actor}} changed a user's role.", params)
        : t("admin.auditSentencePermission", "{{actor}} changed a user's access levels.", params);
    case "denied": {
      const base = deniedBaseVerb(row.action);
      const tried =
        base === "delete"
          ? t("admin.auditTriedDelete", "delete", {})
          : base === "create"
            ? t("admin.auditTriedCreate", "create", {})
            : t("admin.auditTriedChange", "change", {});
      return t("admin.auditSentenceDenied", "{{actor}} tried to {{tried}} {{target}}; the system refused (no permission).", {
        ...params,
        tried,
      });
    }
    default:
      return t("admin.auditSentenceOther", "{{actor}}: {{action}} on {{target}}.", { ...params, action: row.action });
  }
}

const ACCESS_LEVEL_FALLBACK: Record<string, string> = {
  full: "Full Access (View, Edit & Delete)",
  edit: "Edit Access (View & Edit only)",
  view: "View Access (View only)",
};

/** Expand an access-levels change into one row per module, so "operations: Full → View" is readable. */
export function expandAuditChanges(changes: AdminAuditFieldChangeDto[] | undefined): AdminAuditFieldChangeDto[] {
  const out: AdminAuditFieldChangeDto[] = [];
  for (const c of changes ?? []) {
    const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);
    if (c.field === "accessLevels" && (isObj(c.before) || isObj(c.after))) {
      const b = isObj(c.before) ? c.before : {};
      const a = isObj(c.after) ? c.after : {};
      for (const tab of [...new Set([...Object.keys(b), ...Object.keys(a)])].sort()) {
        if (JSON.stringify(b[tab] ?? null) !== JSON.stringify(a[tab] ?? null)) {
          out.push({ field: `accessLevels.${tab}`, before: b[tab] ?? null, after: a[tab] ?? null });
        }
      }
      continue;
    }
    out.push(c);
  }
  return out;
}

export function formatAuditValue(field: string, value: unknown, t: T): string {
  if (value == null || value === "") return t("admin.auditValueNone", "(none)");
  if (field.startsWith("accessLevels.") && typeof value === "string") {
    return t(`admin.accessLevel${value.charAt(0).toUpperCase()}${value.slice(1)}`, ACCESS_LEVEL_FALLBACK[value] ?? value);
  }
  if (field === "source" && (value === "role" || value === "user")) {
    return value === "role"
      ? t("admin.auditSourceRole", "Role defaults")
      : t("admin.auditSourceUser", "Custom for this user");
  }
  if (typeof value === "boolean") return value ? t("common.yes", "Yes") : t("common.no", "No");
  if (Array.isArray(value)) return value.map((v) => String(v)).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function auditFieldLabel(field: string, t: T): string {
  if (field.startsWith("accessLevels.")) {
    const tab = field.slice("accessLevels.".length);
    const navKey = NAV_TAB_I18N[tab as NavItemKey];
    return t("admin.auditFieldAccessFor", "Access to {{tab}}", { tab: navKey ? t(navKey, tab) : tab });
  }
  return t(`admin.auditField.${field}`, field);
}

/** Short device description from a user agent, e.g. "Chrome on Windows". */
export function describeUserAgent(ua: string | null | undefined): string | null {
  if (!ua) return null;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : /okhttp|Dart|Expo|ReactNative/i.test(ua)
            ? "Mobile app"
            : null;
  const os = /Windows/.test(ua)
    ? "Windows"
    : /iPhone|iPad|iOS/.test(ua)
      ? "iOS"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : null;
  if (browser && os) return `${browser} · ${os}`;
  return browser ?? os ?? ua.slice(0, 60);
}
