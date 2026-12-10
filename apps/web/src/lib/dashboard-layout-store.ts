import type { LayoutKey, LayoutStore, SaveResult } from "@/brand/cards/dashboard-engine";
import { apiGet, apiPut } from "@/lib/http";

const path = (key: LayoutKey) => `/api/v1/me/preferences/dashboards/${encodeURIComponent(key.dashboardId)}?context=${encodeURIComponent(key.context)}`;

/** The dashboard engine's store on this API. The person comes from the session token, never from the key. */
export const apiLayoutStore: LayoutStore = {
  async load(key) {
    const row = await apiGet<{ layout: unknown; revision: string | null }>(path(key));
    return row.revision === null ? null : { layout: row.layout, revision: row.revision };
  },
  save: (key, layout, expected) => apiPut<SaveResult>(path(key), { layout, revision: expected }),
};
