import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException, InternalServerErrorException, NotFoundException } from "@nestjs/common";
import { INBOUND_DLQ_MAX_ATTEMPTS, inboundDlqEnabled, isDeadLetterCandidate, nextInboundState, safeErrorText } from "./inbound-dead-letter.service";

describe("E46 inbound dead-letter rules (pure)", () => {
  it("is off unless INBOUND_DLQ_ENABLED is exactly 'true'", () => {
    assert.equal(inboundDlqEnabled({}), false);
    for (const v of ["1", "TRUE", "yes", ""]) assert.equal(inboundDlqEnabled({ INBOUND_DLQ_ENABLED: v }), false);
    assert.equal(inboundDlqEnabled({ INBOUND_DLQ_ENABLED: "true" }), true);
  });
  it("only unexpected failures are candidates; 4xx rejections are not", () => {
    assert.equal(isDeadLetterCandidate(new Error("db down")), true);
    assert.equal(isDeadLetterCandidate(new InternalServerErrorException()), true);
    assert.equal(isDeadLetterCandidate(new BadRequestException()), false);
    assert.equal(isDeadLetterCandidate(new NotFoundException()), false);
  });
  it("goes DEAD exactly at the attempt limit", () => {
    assert.equal(nextInboundState(INBOUND_DLQ_MAX_ATTEMPTS - 1), "FAILED");
    assert.equal(nextInboundState(INBOUND_DLQ_MAX_ATTEMPTS), "DEAD");
  });
  it("error text is one short line without a stack", () => {
    const e = new Error(`bad\nthing ${"x".repeat(900)}`);
    const t = safeErrorText(e);
    assert.ok(t.length <= 500 && !t.includes("\n") && !t.includes(" at "));
  });
});
