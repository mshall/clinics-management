// V4.3 §31: every route that writes claim or remittance money stays closed while clinic.payers_tpa is OFF.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RequestMethod } from "@nestjs/common";
import { METHOD_METADATA } from "@nestjs/common/constants";
import { Reflector } from "@nestjs/core";
import { FeatureGuard } from "../feature-flags/feature.guard";
import { ClaimsController } from "./claims.controller";

const guard = (effective: boolean) => new FeatureGuard(new Reflector(), { evaluate: async () => ({ effective, source: "flag", scope: "org" }) } as never);
const context = (handler: unknown) => ({ getHandler: () => handler, getClass: () => ClaimsController, switchToHttp: () => ({ getRequest: () => ({ user: { tenantId: "t1" } }) }) }) as never;
const writes = Object.getOwnPropertyNames(ClaimsController.prototype)
  .map((name) => [name, (ClaimsController.prototype as unknown as Record<string, object>)[name]!] as const)
  .filter(([name, fn]) => name !== "constructor" && Reflect.getMetadata(METHOD_METADATA, fn) === RequestMethod.POST);

describe("claims write paths with clinic.payers_tpa OFF", () => {
  it("covers the remittance import and every other POST route", () => {
    assert.ok(writes.some(([name]) => name === "importRemittance"));
    assert.ok(writes.length >= 12);
  });
  for (const [name, handler] of writes) {
    it(`${name} is refused`, async () => {
      await assert.rejects(guard(false).canActivate(context(handler)), (e) => (e as { getStatus: () => number }).getStatus() === 403);
      assert.equal(await guard(true).canActivate(context(handler)), true);
    });
  }
});
