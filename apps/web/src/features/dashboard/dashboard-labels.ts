import type { DashboardLabels } from "@/brand/cards/Dashboard";
import type { TFunction } from "i18next";

export function dashboardLabels(t: TFunction): DashboardLabels {
  const k = (key: string, values?: Record<string, string | number>) => String(t(`dashboard.layout.${key}`, values ?? {}));
  return {
    edit: k("edit"), save: k("save"), cancel: k("cancel"), undo: k("undo"), reset: k("reset"), add: k("add"), search: k("search"),
    noneToAdd: k("noneToAdd"), loading: k("loading"), loadFailed: k("loadFailed"), saveFailed: k("saveFailed"), conflict: k("conflict"),
    changed: k("changed"), widgetFailed: k("widgetFailed"), required: k("required"), drag: k("drag"),
    earlier: (title) => k("earlier", { title }), later: (title) => k("later", { title }), remove: (title) => k("remove", { title }),
    size: (title) => k("size", { title }),
    sizes: { s: k("sizes.s"), m: k("sizes.m"), l: k("sizes.l"), t: k("sizes.t"), xl: k("sizes.xl") },
    moved: (title, position, of) => k("moved", { title, position, of }),
  };
}
