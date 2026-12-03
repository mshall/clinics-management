import { Navigate } from "react-router-dom";
import { defaultHomeForRole } from "@/lib/nav-policy";
import { canViewRevenue } from "@/lib/permissions";
import { useAuthStore } from "@/stores/auth-store";
import { NavGate } from "@/components/nav-gate";
import { lazy, Suspense } from "react";
import { RouteLoadingFallback } from "@/components/route-loading-fallback";

// lazy: the revenue page draws charts, so recharts stays out of the start-up bundle (UX pass, 3 Dec 2026)
const RevenuePage = lazy(() => import("./revenue-page").then((m) => ({ default: m.RevenuePage })));

/** Revenue module — plan/entitlement via {@link NavGate}; role via `canViewRevenue`. */
export function RevenueGate() {
  const role = useAuthStore((s) => s.user?.role);
  const navTabKeys = useAuthStore((s) => s.user?.navTabKeys);
  const roleNavTabKeys = useAuthStore((s) => s.user?.roleNavTabKeys);
  const employeePrivilegeGrants = useAuthStore((s) => s.user?.employeePrivilegeGrants);

  if (!canViewRevenue(role)) {
    return (
      <Navigate
        to={defaultHomeForRole(role, navTabKeys, roleNavTabKeys, employeePrivilegeGrants)}
        replace
      />
    );
  }

  return (
    <NavGate tab="revenue">
      <Suspense fallback={<RouteLoadingFallback />}>
        <RevenuePage />
      </Suspense>
    </NavGate>
  );
}
