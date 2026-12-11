// Arabic lockup + footer accent rules (same file vendored in all three web apps; the product comes from KIORLY_PRODUCT).
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import { KiorlyLogo } from "./kiorly-logo";
import { footSegments } from "./components/shared/foot-text";
import { KIORLY_PRODUCT, KiorlyBrand, KiorlyFootText } from "./ui-kit";

// ui-kit.tsx uses the classic JSX runtime under tsx (no tsconfig jsx setting for the node test runner)
(globalThis as { React?: typeof React }).React = React;

const P = KIORLY_PRODUCT;
const AR_NAME = { clinic: "كيورلي للعيادات", lab: "كيورلي لاب", pharmacy: "كيورلي للصيدليات" }[P];
const AR_WORD = { clinic: "للعيادات", lab: "لاب", pharmacy: "للصيدليات" }[P];
const EN_WORD = { clinic: "Clinic", lab: "Lab", pharmacy: "Pharmacy" }[P];

test("KiorlyLogo renders the Clinic lockup with an accessible name and the registry accent", () => {
  const en = renderToStaticMarkup(createElement(KiorlyLogo, { product: "clinic", theme: "light", size: 40 }));
  assert.match(en, /aria-label="Kiorly Clinic"/); assert.ok(en.includes('fill="#0D9488"') && en.includes('fill="#3730A3"'));
  assert.ok(!/362FA2/i.test(en), "retired indigo must not appear"); // brand-allow: legacy-record (negative guard: asserts the retired colour is absent)
  const nurse = renderToStaticMarkup(createElement(KiorlyLogo, { product: "nurse", theme: "dark", size: 40 }));
  assert.ok(nurse.includes("#F472B6"));
  const ar = renderToStaticMarkup(createElement(KiorlyLogo, { product: "clinic", theme: "light", size: 40, lang: "ar" }));
  assert.match(ar, /aria-label="[^"]*"/);
});

test("footSegments: Latin = Y + product word accent", () => {
  assert.deepEqual(footSegments(`Kiorly ${EN_WORD} by Kiorly`, EN_WORD), [
    { text: "Kiorl", kind: "brand" }, { text: "y", kind: "last" }, { text: " " }, { text: EN_WORD, kind: "word" }, { text: " by Kiorly" },
  ]);
});

test("footSegments: Arabic = ي + product word accent", () => {
  assert.deepEqual(footSegments(`${AR_NAME} من كيورلي`, AR_WORD), [
    { text: "كيورل", kind: "brand" }, { text: "ي", kind: "last" }, { text: " " }, { text: AR_WORD, kind: "word" }, { text: " من كيورلي" },
  ]);
});

test("KiorlyFootText renders accent spans; the ي span changes colour only (keeps Arabic joining)", () => {
  const html = renderToStaticMarkup(createElement(KiorlyFootText, { text: `${AR_NAME} من كيورلي`, word: AR_WORD }));
  assert.match(html, /font-feature-settings:&quot;rlig&quot; 0/);
  assert.match(html, /<span data-kx-accent="last" style="color:var\(--kiorly-product-accent-text[^"]*">ي<\/span>/);
  assert.match(html, new RegExp(`<span data-kx-accent="word" style="color:var\\(--kiorly-product-accent-text[^"]*;font-weight:600">${AR_WORD}</span>`));
  const en = renderToStaticMarkup(createElement(KiorlyFootText, { text: `Kiorly ${EN_WORD} by Kiorly`, word: EN_WORD }));
  assert.match(en, /data-kx-accent="last"[^>]*>y</); assert.match(en, new RegExp(`data-kx-accent="word"[^>]*>${EN_WORD}<`));
});

test("KiorlyBrand follows the UI language (Arabic wordmark when ar)", async () => {
  const inst = i18next.createInstance();
  await inst.init({ lng: "ar", resources: {}, interpolation: { escapeValue: false } });
  const html = renderToStaticMarkup(createElement(I18nextProvider, { i18n: inst }, createElement(KiorlyBrand, { height: 30 })));
  assert.ok(html.includes(`aria-label="${AR_NAME}"`));
  await inst.changeLanguage("en");
  const en = renderToStaticMarkup(createElement(I18nextProvider, { i18n: inst }, createElement(KiorlyBrand, { height: 30 })));
  assert.ok(en.includes(`aria-label="Kiorly ${EN_WORD}"`));
});
