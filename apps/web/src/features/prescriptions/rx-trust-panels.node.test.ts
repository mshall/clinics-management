// WP6 UX-01: component tests (static render, AR RTL + EN) and accessibility structure checks. FIXTURE_TESTED.
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AlertPanel, ClarificationInbox, FavouritesPanel, PanelShell, RevokeReplacePanel, SigningStatusPanel } from "./rx-trust-panels";
import {
  alertsClearToProceed, applyDraftLine, canRequestSignature, certificateExpiryLevel, overrideDenial, revokeBody, revokeFormValid, rxWorkspaceV2Enabled, templateUsable, toSigningState,
  type ClinicalAlertDto, type RxTemplateDto, type SigningStatusDto,
} from "./rx-trust-model";

(globalThis as { React?: typeof React }).React = React;
const NOW = new Date("2027-01-10T00:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();
const st = (o: Partial<SigningStatusDto>): SigningStatusDto => ({ signing: "NOT_STARTED", enrolment: "ACTIVE", certificateExpiresAt: day(90), ...o });
const alert = (o: Partial<ClinicalAlertDto>): ClinicalAlertDto => ({ id: "a1", type: "INTERACTION", severity: "HIGH", mode: "SOFT_ALERT", origin: "CLINICAL", messageEn: "Interaction", messageAr: "تداخل", kbVersion: "synthetic-0", reviewStatus: "UNREVIEWED", ...o });
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

test("flag is OFF unless exactly 'true'", () => {
  assert.equal(rxWorkspaceV2Enabled(undefined), false);
  assert.equal(rxWorkspaceV2Enabled({}), false);
  assert.equal(rxWorkspaceV2Enabled({ VITE_RX_DOCTOR_WORKSPACE_V2: "1" }), false);
  assert.equal(rxWorkspaceV2Enabled({ VITE_RX_DOCTOR_WORKSPACE_V2: "true" }), true);
});

test("certificate expiry levels; missing or bad date is UNKNOWN, never OK", () => {
  assert.equal(certificateExpiryLevel(null, NOW).level, "UNKNOWN");
  assert.equal(certificateExpiryLevel("garbage", NOW).level, "UNKNOWN");
  assert.equal(certificateExpiryLevel(day(-1), NOW).level, "EXPIRED");
  assert.equal(certificateExpiryLevel(day(3), NOW).level, "CRITICAL");
  assert.equal(certificateExpiryLevel(day(20), NOW).level, "WARNING");
  assert.equal(certificateExpiryLevel(day(90), NOW).level, "OK");
});

test("signing is offered only with an active, unexpired certificate and nothing in flight (no auto-sign)", () => {
  assert.equal(canRequestSignature(st({}), NOW), true);
  assert.equal(canRequestSignature(st({ enrolment: "NONE" }), NOW), false);
  assert.equal(canRequestSignature(st({ enrolment: "UNKNOWN" }), NOW), false);
  assert.equal(canRequestSignature(st({ certificateExpiresAt: day(-2) }), NOW), false);
  assert.equal(canRequestSignature(st({ certificateExpiresAt: null }), NOW), false);
  assert.equal(canRequestSignature(st({ signing: "SIGNATURE_PENDING" }), NOW), false);
  assert.equal(canRequestSignature(st({ signing: "SIGNED" }), NOW), false);
  assert.equal(toSigningState("weird"), "OUTCOME_UNKNOWN");
});

test("signing panel EN: state, certificate, expiry warning, sign button is a plain button with no auto behaviour", () => {
  const h = html(createElement(SigningStatusPanel, { status: st({ certificateExpiresAt: day(5) }), lang: "en", now: NOW, onRequestSignature: () => {} }));
  assert.match(h, /data-testid="rx-signing-status"/); assert.match(h, /dir="ltr"/); assert.match(h, /expires in 5 day/);
  assert.match(h, /data-expiry="CRITICAL"/); assert.match(h, /role="alert"/); assert.match(h, /data-testid="rx-request-signature"/);
  assert.match(h, /never done automatically/);
  assert.doesNotMatch(h, /government approved|legally valid|accepted everywhere(?!\.)/i);
});

test("signing panel AR is RTL with Arabic wording, and expired certificate blocks signing", () => {
  const h = html(createElement(SigningStatusPanel, { status: st({ certificateExpiresAt: day(-1) }), lang: "ar", now: NOW, onRequestSignature: () => {} }));
  assert.match(h, /dir="rtl"/); assert.match(h, /lang="ar"/); assert.match(h, /انتهت صلاحية الشهادة/);
  assert.doesNotMatch(h, /rx-request-signature/); assert.match(h, /rx-cannot-sign/);
});

test("SIGNED is never worded as legally approved; lost response is not shown as signed", () => {
  const signed = html(createElement(SigningStatusPanel, { status: st({ signing: "SIGNED" }), lang: "en", now: NOW }));
  assert.match(signed, /verification may still be incomplete/); assert.match(signed, /does not mean government approval/);
  const unknown = html(createElement(SigningStatusPanel, { status: st({ signing: "OUTCOME_UNKNOWN" }), lang: "en", now: NOW }));
  assert.match(unknown, /Do not assume it is signed/); assert.doesNotMatch(unknown, /data-state="SIGNED"/);
});

test("alerts: UNKNOWN is a warning and never reads as 'no interactions'", () => {
  const h = html(createElement(AlertPanel, { outcome: "UNKNOWN", alerts: [], lang: "en", role: "PHYSICIAN" }));
  assert.match(h, /rx-alerts-unknown/); assert.match(h, /NOT a clear result/); assert.doesNotMatch(h, /rx-alerts-none/);
  assert.equal(alertsClearToProceed("UNKNOWN", [], new Set()), false);
  assert.equal(alertsClearToProceed("NONE_FOUND", [], new Set()), true);
});

test("alerts: hard and regulatory stops have no override controls; soft alerts start with nothing selected", () => {
  const stops = html(createElement(AlertPanel, { outcome: "ALERTS", alerts: [alert({ id: "h", mode: "HARD_STOP" }), alert({ id: "r", origin: "REGULATORY" })], lang: "en", role: "PHYSICIAN", onRespond: () => {} }));
  assert.equal((stops.match(/type="radio"/g) ?? []).length, 0); assert.equal((stops.match(/rx-alert-stop/g) ?? []).length, 2);
  assert.match(stops, /Regulatory stop: no one can override/); assert.match(stops, /cannot be overridden/);
  const soft = html(createElement(AlertPanel, { outcome: "ALERTS", alerts: [alert({})], lang: "en", role: "PHYSICIAN", onRespond: () => {} }));
  assert.equal((soft.match(/type="radio"/g) ?? []).length, 4); assert.doesNotMatch(soft, /checked/); assert.match(soft, /disabled/);
  assert.match(soft, /Rule data not clinically reviewed/);
});

test("override rules: regulatory never, hard stop never, physician only, justification at least 15 chars", () => {
  assert.equal(overrideDenial({ mode: "SOFT_ALERT", origin: "REGULATORY" }, "PHYSICIAN", "x".repeat(40)), "REGULATORY");
  assert.equal(overrideDenial({ mode: "HARD_STOP", origin: "CLINICAL" }, "PHYSICIAN", "x".repeat(40)), "HARD_STOP");
  assert.equal(overrideDenial({ mode: "SOFT_ALERT", origin: "CLINICAL" }, "NURSE", "x".repeat(40)), "ROLE");
  assert.equal(overrideDenial({ mode: "SOFT_ALERT", origin: "CLINICAL" }, "PHYSICIAN", "short"), "JUSTIFICATION");
  assert.equal(overrideDenial({ mode: "SOFT_ALERT", origin: "CLINICAL" }, "PHYSICIAN", "a".repeat(15)), null);
  assert.equal(alertsClearToProceed("ALERTS", [alert({ mode: "HARD_STOP" })], new Set(["a1"])), false);
  assert.equal(alertsClearToProceed("ALERTS", [alert({})], new Set()), false);
  assert.equal(alertsClearToProceed("ALERTS", [alert({})], new Set(["a1"])), true);
});

test("alerts AR renders Arabic message under RTL", () => {
  const h = html(createElement(AlertPanel, { outcome: "ALERTS", alerts: [alert({})], lang: "ar", role: "PHYSICIAN" }));
  assert.match(h, /dir="rtl"/); assert.match(h, /تداخل/); assert.match(h, /عالية/);
});

test("revoke panel: nothing preselected, submit disabled, consequences and checkbox present, labels tied to inputs", () => {
  const h = html(createElement(RevokeReplacePanel, { lang: "en", onSubmit: () => {} }));
  assert.doesNotMatch(h, /checked/); assert.match(h, /disabled=""[^>]*data-testid="rx-revoke-submit"|data-testid="rx-revoke-submit"[^>]*disabled/);
  assert.match(h, /QR code stops working/); assert.match(h, /<legend/); assert.match(h, /<label for=/);
  const ar = html(createElement(RevokeReplacePanel, { lang: "ar", onSubmit: () => {} }));
  assert.match(ar, /dir="rtl"/); assert.match(ar, /إلغاء/);
  assert.equal(revokeFormValid("SAFETY", "ok", false), false); assert.equal(revokeFormValid(null, "ok", true), false); assert.equal(revokeFormValid("SAFETY", "ok", true), false);
  assert.equal(revokeFormValid("SAFETY", "wrong drug", true), true);
  assert.deepEqual(revokeBody("REPLACE", "SAFETY", "  wrong drug "), { mode: "REPLACE", reasonCode: "SAFETY", reason: "wrong drug" });
});

test("clarification inbox: loading, error with retry, empty and filled states", () => {
  assert.match(html(createElement(ClarificationInbox, { items: [], lang: "en", status: "loading" })), /role="status"/);
  const err = html(createElement(ClarificationInbox, { items: [], lang: "en", status: "error", onRetry: () => {} }));
  assert.match(err, /role="alert"/); assert.match(err, /Try again/);
  assert.match(html(createElement(ClarificationInbox, { items: [], lang: "ar", status: "ready" })), /لا توجد طلبات توضيح/);
  const filled = html(createElement(ClarificationInbox, { items: [{ id: "c", status: "OPEN", topic: "dose", askedAt: day(0), lineIndex: 0, question: "Confirm dose?", answer: null }], lang: "en", onAnswer: () => {} }));
  assert.match(filled, /Confirm dose\?/); assert.match(filled, /<textarea/); assert.match(filled, /Send answer/);
});

test("favourites and templates: unapproved template cannot be added, applying a line never carries a dose", () => {
  const ok: RxTemplateDto = { id: "t1", name: "Approved", nameAr: "معتمد", governance: "APPROVED", approvedBy: "Clinical board", version: 2, lines: [{ drugName: "Drug A" }] };
  const bad: RxTemplateDto = { ...ok, id: "t2", name: "Draft", governance: "DRAFT" };
  const noApprover: RxTemplateDto = { ...ok, id: "t3", approvedBy: null };
  assert.equal(templateUsable(ok), true); assert.equal(templateUsable(bad), false); assert.equal(templateUsable(noApprover), false);
  const h = html(createElement(FavouritesPanel, { favourites: [{ id: "f", drugName: "Drug B" }], templates: [ok, bad], lang: "en", onAdd: () => {} }));
  assert.match(h, /data-usable="true"/); assert.match(h, /data-usable="false"/); assert.match(h, /not approved by clinical governance/); assert.match(h, /You enter the dose/);
  assert.deepEqual(applyDraftLine({ drugName: "Drug A" }), { drugName: "Drug A", dosage: "", frequency: "", duration: "", quantity: "" });
});

test("panel shell exposes aria-busy while loading and labelled region", () => {
  const h = html(createElement(PanelShell, { title: "T", lang: "en", status: "loading", testId: "x" }));
  assert.match(h, /aria-busy="true"/); assert.match(h, /aria-labelledby/);
});
