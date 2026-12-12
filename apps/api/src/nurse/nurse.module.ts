import { WcInsuranceService } from "./wc-insurance.service";
import { WcInsuranceV2Service } from "./wc-insurance-v2.service";
import { ClinicInsuranceV2Controller } from "./clinic-insurance-v2.controller";
import { ClinicWcController, PublicFormsController } from "./clinic-wc.controller";
import { WcFormsService } from "./wc-forms.service";
import { Module } from "@nestjs/common";
import { AppointmentsModule } from "../appointments/appointments.module";
import { AuditModule } from "../audit/audit.module";
import { EncountersModule } from "../encounters/encounters.module";
import { EntitlementsModule } from "../entitlements/entitlements.module";
import { FeatureFlagsModule } from "../feature-flags/feature-flags.module";
import { HomeVisitsModule } from "../home-visits/home-visits.module";
import { MessagingModule } from "../messaging/messaging.module";
import { SchedulingModule } from "../scheduling/scheduling.module";
import { ScopeOfPracticeModule } from "../scope-of-practice/scope-of-practice.module";
import { SignupModule } from "../signup/signup.module";
import { AgencyService } from "./agency.service";
import { MarketplacePatientIntakeService } from "../marketplace/marketplace-patient-intake.service";
import { CarePlanRequestService } from "./care-plan-request.service";
import { CarePlanService } from "./care-plan.service";
import { DoctorOrderService } from "./doctor-order.service";
import { FamilyUpdateService } from "./family-update.service";
import { LabSampleService } from "./lab-sample.service";
import { NurseLabController } from "./nurse-lab.controller";
import { RecordShareService } from "../marketplace/record-share.service";
import { MedicationAdministrationService } from "./medication-administration.service";
import { NurseAgencyController } from "./nurse-agency.controller";
import { NurseWorkforceController } from "./nurse-workforce.controller";
import { NurseWorkforceService } from "./nurse-workforce.service";
import { NurseClinicalController } from "./nurse-clinical.controller";
import { NurseEditionController, NursePublicController } from "./nurse-edition.controller";
import { NurseEditionService } from "./nurse-edition.service";
import { NurseMarController } from "./nurse-mar.controller";
import { NurseReportsService } from "./nurse-reports.service";
import { ShiftService } from "./shift.service";
import { VisitRecordService } from "./visit-record.service";
import { AssessmentsService } from "./assessments.service";
import { IncidentsService } from "./incidents.service";
import { NurseWcController, PublicCheckinController } from "./nurse-wc.controller";
import { VisitRecordAmendmentsService } from "./visit-record-amendments.service";
import { WoundsService } from "./wounds.service";
import { NurseWcShouldService } from "./nurse-wc-should.service";
import { WcSharedRowsService } from "./wc-shared-rows.service";
import { WcOpsRowsService } from "./wc-ops-rows.service";
import { VisitPlanService } from "./visit-plan.service";
import { VisitPlanScheduler } from "./visit-plan.scheduler";
import { VisitPlansController } from "./visit-plans.controller";
import { UserNavTabsModule } from "../user-nav-tabs/user-nav-tabs.module";
import { SubscriptionsModule } from "../subscriptions/subscriptions.module";
import { NurseOperationsService } from "./nurse-operations.service";
import { NurseMetricsService } from "./nurse-metrics.service";

@Module({
  imports: [AppointmentsModule, AuditModule, EncountersModule, EntitlementsModule, FeatureFlagsModule, HomeVisitsModule, MessagingModule, SchedulingModule, ScopeOfPracticeModule, SignupModule, UserNavTabsModule, SubscriptionsModule],
  controllers: [NursePublicController, NurseEditionController, NurseClinicalController, NurseMarController, NurseAgencyController, NurseWorkforceController, NurseLabController, VisitPlansController, NurseWcController, PublicCheckinController, ClinicWcController, PublicFormsController, ClinicInsuranceV2Controller],
  providers: [NurseEditionService, CarePlanService, VisitPlanService, VisitPlanScheduler, CarePlanRequestService, MarketplacePatientIntakeService, VisitRecordService, DoctorOrderService, MedicationAdministrationService, ShiftService, FamilyUpdateService, AgencyService, NurseWorkforceService, NurseOperationsService, NurseMetricsService, NurseReportsService, LabSampleService, RecordShareService, IncidentsService, VisitRecordAmendmentsService, AssessmentsService, WoundsService, NurseWcShouldService, WcSharedRowsService, WcInsuranceService, WcInsuranceV2Service, WcFormsService, WcOpsRowsService],
  exports: [NurseEditionService, CarePlanRequestService, VisitPlanService, DoctorOrderService, FamilyUpdateService, LabSampleService, VisitRecordService],
})
export class NurseModule {}
