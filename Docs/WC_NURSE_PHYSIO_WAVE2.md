# Wave 2: world-class Nurse and Physiotherapy rows (Kiorly Clinic)

Source of truth: `kiorex-v2/_docs/verticals/WORLD_CLASS_GAP_AUDIT_2026-12-04.md` and `gap-table.json` (status key `wc-clinic-nurse-physio`).
Pins: `@kiorex/contracts` 1.57.0, `@kiorex/engines` 0.12.0 (vendored tarballs).

## Scope rule: general clinics see no change

* Every new flag carries the contracts 1.56.0 `orgScope`: Nurse rows `{ editions: [NURSE] }`, Physio rows `{ packs: [pack_physio] }`, `clinic.field_offline` both.
  An organisation outside the scope evaluates the flag OFF (`out_of_org_scope`), on every plan and with no organisation context (fail closed).
* A pack counts only when the organisation **explicitly enabled** it: an unexpired, truthy tenant entitlement override (`activePacksFor`).
  A pack merely included in the plan (Enterprise includes `pack_physio`) does not put a general clinic in scope.
* Rows without a flag (safety and record integrity: incident register N05, amendments N06) check the edition: a general clinic gets `403 NURSE_EDITION_REQUIRED`.
* Proof: `apps/api/src/feature-flags/wc-org-scope.node.test.ts` (37 org-scoped flags, parity with the pinned contracts and its `evaluateFlag`, red under the old
  plan-entitlement rule), the integration tests below, and `apps/web/e2e/wc2-world-class-rows.spec.ts` (the demo copy of Dr Ahmed's practice: no physio nav,
  `/physio` not enabled, Nurse routes 403).

## Rows

| Row | What | Where | Flag | Human gates |
|---|---|---|---|---|
| N01 | Scored nursing assessments; triggered care tasks; critical GCS/AVPU blocks signing until escalated | `nurse/assessments.service.ts`, `clinical/instruments/*` | `nurse.assessments` | Morse, 'MUST' licences (recorded by a platform operator) |
| N02 | Wound care: measurements, area, healing trend, photos outside the DB | `nurse/wounds.service.ts`, `clinical/clinical-media.ts` | `nurse.wound_care` | Production bucket per environment (S26) |
| N03 | Visit verification: coarse location, one-time code or signature | `nurse/nurse-wc-should.service.ts` | `nurse.visit_verification` | WhatsApp template approval |
| N04 | Family view for Kiorex (`GET /vertical/v1/patients/{ref}/family-view`) | `nurse/vertical-v1.service.ts` | `nurse.family_portal` | No Kiorex grant-check route yet: real mode fails closed (409 GRANT_NOT_ACTIVE); counsel on consent |
| N05 | Incident register with two-person review | `nurse/incidents.service.ts` | none (ADR-025) | — |
| N06 | Versioned amendments to signed visit records | `nurse/visit-record-amendments.service.ts` | none | — |
| N07 | Open shift offers, first verified nurse in zone wins | `nurse/nurse-wc-should.service.ts` | `nurse.shift_offers` | — |
| N08 | Procedure checklists (agency templates; drafts structure only) | `nurse/nurse-wc-should.service.ts` | `nurse.procedure_checklists` | CMO review of built-in content |
| N09 | Visit plans pause, resume, extend | `nurse/visit-plan.service.ts` | `nurse.care_plans` / `clinic.session_plans` (GKN1) | GKN1 |
| N10 | Doctor-order photo; agency timesheet CSV | `nurse/nurse-wc-should.service.ts` | `nurse.mar` (GKN1) | GKN1 |
| T01 | Physiotherapy web workspace | `clinical/physio-wc.service.ts`, `web/src/features/physio` | pack + `clinic.specialty_templates.physio` | GPR2 board sign-off (stays null) |
| T02 | Outcome measures and patient self-completion | same | `clinic.physio_outcomes` | Licences for copyrighted questionnaires (not bundled) |
| T03 | Exercise library, programme, patient ticks and adherence | same | `clinic.physio_hep_app` | Meta approval of `physio_hep_link` |
| T04 | Body chart | same | part of workspace | — |
| T05 | Group classes, capacity and waitlist | same | `clinic.group_sessions` | — |
| T06 | Discharge letter (print view; Arabic server PDF) | same | part of workspace | Licensed bilingual PDF font (S17) |
| T07 | Insurer-authorised session cap | same | `clinic.physio_insurance` | Real payers stay off (MANUAL/MOCK only) |

## Kiorex patient side (contracts 1.57.0, `/vertical/v1`)

HMAC-signed like the marketplace API (`nurse/vertical-v1.controller.ts`): providers, services, slots, forms due, plans, programmes, adherence, family view.
Only NURSE-edition and pack_physio organisations are providers; a general clinic answers 404 on every organisation route. Patients are addressed only by
the Kiorex pseudonym (`PatientExternalRef` system `kiorex-passport`).

## Staff app (wc-staff-app)

Mobile bootstrap `clinic.field` module, `org.packs` and four orgScope flags; `GET /clinical/physio/patients/:id/plans`; visit photos (consent, kind,
stored outside the database, replay by key); offline replay safety on vitals, record writes (`expectedRev`, `409 RECORD_CHANGED`) and signing.

## Tests

* Unit: `clinical/instruments/instruments.node.test.ts`, `feature-flags/wc-org-scope.node.test.ts`, web `features/physio/physio-i18n.node.test.ts`.
* Integration (private DB): `nurse/wc-nurse-must.integration.test.ts`, `nurse/wc-nurse-should.integration.test.ts`, `nurse/wc-visit-plan-pause.integration.test.ts`,
  `clinical/wc-physio.integration.test.ts`, `nurse/wc-vertical-v1.integration.test.ts`, `mobile/wc-staff-app-field.integration.test.ts`. Parallel cases: incident review start, amendment versions, outcome self-completion submit, exercise tick,
  group booking capacity, shift offer accept.
* Browser: `web/e2e/wc2-world-class-rows.spec.ts` (chromium project; needs the demo and nurse seeds).
* Bugs found and fixed red-then-green: parallel exercise tick (Prisma upsert race, P2002), resumed visit plan lost the usual weekdays, the general-clinic pack rule.

## Not built (follow-ups)

N04 real use (Kiorex grant-check route; counsel), the staff app's offline mode (Clinic replay safety done), S25 route planning (flag registered), the Nurse/Physio adoption of the other shared modules
(S01-S23, flags registered with orgScope), billing a group-class seat (T05), delivering the discharge letter to the referrer (S21).
