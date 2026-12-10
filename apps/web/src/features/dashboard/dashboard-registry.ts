// The clinic home dashboard on the shared engine (ADR-112): which tiles exist, who may see them and their default order. No data here.
import { createRegistry, type DashboardTemplate, type Size, type WidgetDefinition } from "../../brand/cards/dashboard-engine";

const tile = (typeId: string, titleKey: string, category: "today" | "period" | "money", extra: Partial<WidgetDefinition> = {}): WidgetDefinition => ({
  typeId, titleKey, category, version: 1, supportedContexts: ["clinic"], requiredCapabilities: [],
  allowedSizes: ["s", "m"] as Size[], defaultSize: "s", ...extra,
});

export const dashboardWidgets: WidgetDefinition[] = [
  tile("today-appointments", "dashboard.today.appointments", "today"),
  tile("today-checked-in", "dashboard.today.checkedIn", "today"),
  tile("today-waiting", "dashboard.today.waiting", "today"),
  tile("today-seen", "dashboard.today.seen", "today"),
  tile("today-no-shows", "dashboard.today.noShows", "today"),
  tile("today-collected", "dashboard.today.collected", "today"),
  tile("today-flow", "dashboard.flow", "today", { allowedSizes: ["m", "xl"], defaultSize: "m" }),
  tile("patients", "dashboard.kpi.patients", "period"),
  tile("encounters", "dashboard.kpi.encountersPeriod", "period"),
  tile("appointments", "dashboard.kpi.appointmentsPeriod", "period"),
  tile("branches", "dashboard.kpi.branches", "period"),
  tile("headcount", "dashboard.kpi.headcount", "period", { requiredCapabilities: ["hr"] }),
  tile("employees", "dashboard.kpi.employees", "period", { requiredCapabilities: ["hr"] }),
  tile("revenue", "dashboard.kpi.revenuePeriod", "money", { requiredCapabilities: ["money"] }),
  tile("expenses", "dashboard.kpi.expensesPeriod", "money", { requiredCapabilities: ["money"] }),
  tile("net", "dashboard.kpi.netPeriod", "money", { requiredCapabilities: ["money"] }),
];

export const dashboardRegistry = createRegistry(dashboardWidgets);
export const dashboardTemplate: DashboardTemplate = { templateId: "clinic-home", version: 1, dashboardId: "clinic-home", widgets: dashboardWidgets.map((w) => ({ typeId: w.typeId })) };
export const dashboardStoreKey = { product: "clinic", dashboardId: "clinic-home", context: "clinic" };
