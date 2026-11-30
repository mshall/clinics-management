import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Gender } from "@prisma/client";
import { detectInputFormat, parseJsonRows, parseSpreadsheet } from "./import-parse";
import { applyPatientMapping, engineRowChecks, groupRows, PLAN_GROUP_LIMIT, planPatientRows, suggestPatientMapping, toPlanRecord } from "./import-identity";
import type { PatientImportRow } from "./import-validate";

const row = (n: number, o: Partial<PatientImportRow> = {}): PatientImportRow => ({ row: n, firstNameEn: "Mona", lastNameEn: "Hassan", firstNameAr: null, lastNameAr: null, phone: `+2010${String(1000000 + n).slice(-8)}`.slice(0, 13), nationalId: null, dob: null, gender: Gender.F, email: null, matchPatientId: null, ...o });

describe("import: column mapping (engine, Arabic and English)", () => {
  it("suggests fields from Arabic and English headers, including email", () => {
    const s = suggestPatientMapping(["الاسم", "رقم الموبايل", "الرقم القومي", "تاريخ الميلاد", "النوع", "البريد الإلكتروني", "ملاحظات"]);
    assert.deepEqual(s.map((x) => x.field), ["name", "mobile", "nationalId", "dob", "sex", "email", null]);
  });
  it("re-lays a file out in template order: Arabic digits, ISO dates, sex words, full names split", () => {
    const r = applyPatientMapping([["الاسم", "موبايل", "رقم قومي", "الميلاد", "النوع", "العمر"], ["منى حسن علي", "٠١٠٠١٢٣٤٥٦٧", "٢٩٠٠١٠١١٢٣٤٥٦٧", "1990-01-31", "أنثى", "30"]], { "الاسم": "name", "موبايل": "mobile", "رقم قومي": "nationalId", "الميلاد": "dob", "النوع": "sex", "العمر": "approxAge" });
    assert.deepEqual(r.rows[0], ["firstNameEn", "lastNameEn", "firstNameAr", "lastNameAr", "phone", "nationalId", "dob", "gender", "email"]);
    assert.deepEqual(r.rows[1], ["", "", "منى", "حسن علي", "٠١٠٠١٢٣٤٥٦٧", "29001011234567", "31/01/1990", "F", ""]);
    assert.deepEqual(r.ignoredTargets, ["approxAge"]);
  });
});

describe("import: Egyptian aware checks", () => {
  it("rejects an impossible national id and a date of birth or sex that disagree with it, never filling anything in", () => {
    const ok = row(2, { nationalId: "29001011234567", dob: "1990-01-01T00:00:00.000Z", gender: Gender.F });
    const badDob = row(3, { nationalId: "29001011234567", dob: "1991-01-01T00:00:00.000Z", gender: Gender.F });
    const badSex = row(4, { nationalId: "29001011234567", dob: null, gender: Gender.M });
    const badNid = row(5, { nationalId: "29013321234567" });
    const noNid = row(6);
    const r = engineRowChecks([ok, badDob, badSex, badNid, noNid], "EG", new Date("2027-03-16"));
    assert.deepEqual(r.valid.map((x) => x.row), [2, 6]);
    assert.deepEqual(r.errors.map((e) => [e.row, e.code]), [[3, "DOB_NID_MISMATCH"], [4, "SEX_NID_MISMATCH"], [5, "NATIONAL_ID_INVALID"]]);
    assert.equal(r.valid[0]!.dob, ok.dob);
  });
  it("other markets are not checked with the Egyptian rules", () => {
    const r = engineRowChecks([row(2, { nationalId: "123" })], "ZZ");
    assert.equal(r.valid.length, 1);
  });
});

describe("import: planner dry run", () => {
  it("classifies create, in-file duplicate and invalid rows; a possible match is never CREATE", () => {
    const a = row(2, { nationalId: "29001011234567" });
    const dupe = row(3, { nationalId: "29001011234567" });
    const other = row(4, { firstNameEn: "Karim", lastNameEn: "Said", phone: "+201111111111", dob: "1980-01-01T00:00:00.000Z", gender: Gender.M });
    const plan = planPatientRows([a, dupe, other], [], "EG", [{ row: 5, field: "phone", code: "PHONE_INVALID" }]);
    const by = Object.fromEntries(plan.rows.map((r) => [r.rowNumber, r.action]));
    assert.equal(by[2], "CREATE"); assert.equal(by[3], "SKIP_DUPLICATE_IN_FILE"); assert.equal(by[4], "CREATE"); assert.equal(by[5], "INVALID");
    assert.equal(plan.summary.INVALID, 1);
  });
  it("an existing patient with the same national id is SKIP_ALREADY_EXISTS; a household phone with another name is a different person", () => {
    const existing = [{ id: "p1", nameEn: "Mona Hassan", mobileE164: "+201001234567", nationalId: "29001011234567", nationalIdCountry: "EG" }];
    const same = planPatientRows([row(2, { nationalId: "29001011234567", phone: "+201001234567" })], existing, "EG", []);
    assert.equal(same.rows[0]!.action, "SKIP_ALREADY_EXISTS");
    assert.equal(same.rows[0]!.matchedId, "p1");
    const household = planPatientRows([row(2, { firstNameEn: "Ahmed", lastNameEn: "Samir", phone: "+201001234567", gender: Gender.M })], existing, "EG", []);
    assert.equal(household.rows[0]!.action, "CREATE");
  });
  it("planning cost is bounded: a huge group of look-alike rows is capped and the rest goes to review", () => {
    const many = Array.from({ length: PLAN_GROUP_LIMIT + 50 }, (_, i) => row(i + 2, { dob: "1985-02-01T00:00:00.000Z" }));
    const recs = many.map((r) => ({ rowNumber: r.row, record: toPlanRecord(r, "EG") }));
    assert.equal(groupRows(recs).length, 1);
    const t = Date.now();
    const plan = planPatientRows(many, [], "EG", []);
    assert.ok(Date.now() - t < 20_000);
    assert.equal(plan.rows.filter((r) => r.codes.includes("LARGE_NAME_GROUP")).length, 50);
    assert.ok(plan.rows.every((r) => r.action !== "CREATE" || r.rowNumber <= PLAN_GROUP_LIMIT + 1));
  });
});

describe("import: formats", () => {
  it("reads JSON (array or { rows }), CSV and detects xlsx by its zip header", () => {
    assert.deepEqual(parseJsonRows('[{"a":1,"b":"x"},{"a":2,"c":true}]'), [["a", "b", "c"], ["1", "x", ""], ["2", "", "true"]]);
    assert.deepEqual(parseJsonRows('{"rows":[{"name":"م"}]}'), [["name"], ["م"]]);
    assert.throws(() => parseJsonRows("not json"));
    assert.throws(() => parseJsonRows('[1,2]'));
    assert.equal(detectInputFormat("x.json", Buffer.from("[]")), "json");
    assert.equal(detectInputFormat("x.csv", Buffer.from("a,b\n1,2")), "csv");
    assert.equal(detectInputFormat("x.xlsx", Buffer.from([0x50, 0x4b, 3, 4, 0])), "xlsx");
    assert.deepEqual(parseSpreadsheet("p.json", Buffer.from('[{"phone":"0100"}]')), [["phone"], ["0100"]]);
  });
});
