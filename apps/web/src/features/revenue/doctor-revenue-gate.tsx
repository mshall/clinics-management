import { NavGate } from "@/components/nav-gate";
import { lazy, Suspense } from "react";
import { RouteLoadingFallback } from "@/components/route-loading-fallback";

const DoctorRevenuePage = lazy(() => import("./doctor-revenue-page").then((m) => ({ default: m.DoctorRevenuePage })));

export function DoctorRevenueGate() {
  return (
    <NavGate tab="doctor_revenue">
      <Suspense fallback={<RouteLoadingFallback />}>
        <DoctorRevenuePage />
      </Suspense>
    </NavGate>
  );
}