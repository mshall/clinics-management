import { BadRequestException, Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import type { Baseline } from "./audit-integrity";
import { AuditIntegrityService } from "./audit-integrity.service";

/** E48: read-only audit-log tamper evidence for the caller's organisation. 404 unless AUDIT_INTEGRITY_ENABLED=true; administrators only. */
@ApiTags("admin")
@ApiBearerAuth("bearer")
@Controller("admin/audit-integrity")
@UseGuards(JwtAuthGuard)
export class AuditIntegrityController {
  constructor(private readonly svc: AuditIntegrityService) {}

  @Get()
  @ApiOperation({ summary: "E48: hash-chain fingerprint of this organisation's audit log (day digests to store outside the database)" })
  fingerprint(@CurrentUser() user: JwtUser) {
    return this.svc.verifyForUser(user);
  }

  @Post("verify")
  @ApiOperation({ summary: "E48: compare the audit log with day digests stored earlier; read-only (POST only to carry the baseline in the body)" })
  verify(@CurrentUser() user: JwtUser, @Body() body: { baseline?: { day: string; digest: string }[] }) {
    const b = body?.baseline;
    if (!Array.isArray(b) || b.length === 0 || b.length > 4000 || b.some((x) => !x || !/^\d{4}-\d{2}-\d{2}$/.test(String(x.day)) || !/^[0-9a-f]{64}$/.test(String(x.digest)))) {
      throw new BadRequestException("baseline must be a non-empty list of { day: YYYY-MM-DD, digest: 64 hex }");
    }
    return this.svc.verifyForUser(user, b as Baseline);
  }
}
