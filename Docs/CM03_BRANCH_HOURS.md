# CM03: branch hours and holidays

Founder-approved Clinic modification, flag `clinic.branch_hours_v2` (launch-locked, OFF until enabled per organisation).

* Per branch, per ISO weekday (1 = Monday): open/close or closed (`ClinicOpeningHours`). A weekday without a row is not constrained.
* Dated exceptions (`ClinicCalendarException`) for one branch or every branch: `CLOSED` (holiday, closure) or `SPECIAL_HOURS` (Ramadan hours), inclusive local dates, at most 62 days each.
  The market packs carry no public-holiday list today, so holidays are entered by the clinic.
* The slot engine is unchanged: the closed time becomes extra blocked periods for the day (`scheduling/branch-hours.ts`, DST-safe wall-clock times).
  With the flag OFF, or nothing configured, the engine gets exactly today's input: slots are byte-identical (parity test `branch-hours.integration.test.ts`).
* `Clinic.openingTime/closingTime` are not read by the slot engine today; enforcing them by default would remove slots, so they are only offered as the
  starting values in the editor.
* Saving never cancels a booking: `GET /scheduling/branch-hours/:clinicId/conflicts` lists appointments that now fall in closed time.
* API (managers): `GET/PUT /scheduling/branch-hours/:clinicId[/hours]`, `POST/DELETE /scheduling/branch-hours/exceptions`. Page: Settings → Opening hours.
