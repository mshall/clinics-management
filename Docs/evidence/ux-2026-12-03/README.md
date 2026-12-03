# Kiorly Clinic web: UX pass, 3 Dec 2026

Open `index.html` for before/after screenshots per journey (English desktop, Arabic phone). Raw numbers: `perf-before.json`, `perf-after.json`.

## How it was measured
- `apps/web/e2e/ux-audit.spec.ts`: axe (WCAG 2.0/2.1/2.2 A + AA) on every journey route as owner, doctor, receptionist, nurse and Nurse-agency owner, English and Arabic, desktop (1366x860) and phone (390x844), plus the public pages (sign-in, signup, forgot password, pricing, kiosk, public booking `/b/:slug`, QR registration `/register/:token`); also phone horizontal overflow and document direction. `UX_GATE=1` fails on any serious or critical finding.
- `apps/web/e2e/perf-budget.spec.ts`: production build, Lighthouse mobile profile emulated (4x CPU, 150 ms RTT, 1.6 Mbps), cold cache, budgets from `perf/lighthouse/budget.json`.
- Private stack only (synthetic demo data); nothing deployed.

## Results
| | before | after |
|---|---|---|
| Serious / critical axe findings (796 screens) | 71 | **0** (gate passes 21/21) |
| Phone horizontal overflow | 0 | 0 |
| Start-up download (gzip) | 769 KB | 451 KB |
| First contentful paint, /login (mobile profile) | 4.5 s | **1.1 s** (budget 2 s) |
| Load end, /login | 4.3 s | 2.9 s (budget 4 s) |
| LCP, /login EN / AR | 4.5 / 4.5 s | 3.1 / 3.8 s (budget 3 s: **still over**) |
| Script on /login (EN) | 734 KB | 423 KB (budget 900) |
| CLS | 0 | 0 |

## Changes by journey
- **All screens (shared)**: scrollable tables reachable by keyboard with a focus ring; `ErrorState` (alert + Retry) for lists that fail to load; Arabic catalogue loaded on demand; rarely used and public pages lazy; charts only on chart pages; service-worker registration deferred (it blocked first paint); stylesheet ahead of module preloads; branded first-paint shell (EN/AR, reduced motion).
- **Reception / QR self-registration**: receptionist sees the Health Passport scan and the registration inbox (G-XP-04, xp-01); patients list has a loading skeleton, a retry on error, and no "no patients" message when loading failed; registration wizard marks invalid fields with `aria-invalid` (was colour only).
- **Booking**: appointments list shows a retry error instead of "No appointments found" when loading fails; no-show risk chip meets the 24 px target size.
- **Consultation / EMR, prescribing**: medication mode tabs' accessible name matches the visible label on phones (WCAG 2.5.3); visits list error announced (`role="alert"`).
- **Lab and radiology orders**: lab orders list gains loading, error (retry) and empty states (it showed "no orders" on a failed load), tabs wired to their panel with arrow keys, dates in the user's locale; policy table keyboard-scrollable.
- **Billing / reports**: Facebook, Instagram and sky-blue labels and faded figures raised to 4.5:1 contrast (brand colours kept on icons).
- **Admin and permissions**: integration client deactivation uses the app's confirm dialog (was a browser `confirm()`); clinic logo upload input labelled; clinical templates list keyboard-scrollable.
- **Nurse home visits**: a failed load says the visits are not cancelled and offers retry (it said "no visits today").
- **Help / guide**: decorative guide mock-ups are inert (no hidden focus); help tier filters use `aria-pressed` and a solid active state.
- **Telehealth**: link regeneration uses the confirm dialog.
- **Public QR registration page**: every field has a programmatic label; phone marked required.

## Still open
- LCP is 3.1 to 4.4 s on the emulated mobile profile (budget 3 s): the first real page needs the app bundle (and, for Arabic, the Arabic catalogue). Next steps: split the public pages out of the app shell further, or prerender the sign-in and public pages.
- Steps-and-clicks redesign per journey was not attempted (this pass fixed states, validation, accessibility and performance; no workflow or behaviour changes).
- Moderate (non-serious) axe findings remain; see the audit JSON.
