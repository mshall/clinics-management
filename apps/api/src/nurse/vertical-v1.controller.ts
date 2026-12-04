import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiHeader, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsString, Matches, Max, MaxLength, Min } from "class-validator";
import { Lenient } from "../common/lenient-dto";
import { MarketplaceAuthGuard } from "../marketplace/marketplace-auth.guard";
import { VerticalV1Service } from "./vertical-v1.service";

@Lenient()
export class VerticalAdherenceBodyDto {
  @ApiProperty({ type: String, maxLength: 128 }) @IsString() @MaxLength(128) patientRef!: string;
  @ApiProperty({ type: String, format: "date" }) @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string;
  @ApiProperty({ type: String, maxLength: 80 }) @IsString() @MaxLength(80) exerciseRef!: string;
  @ApiProperty({ type: Number, minimum: 1, maximum: 10 }) @Type(() => Number) @IsInt() @Min(1) @Max(10) done!: number;
  @ApiProperty({ type: String, maxLength: 128 }) @IsString() @MaxLength(128) tickRef!: string;
}

/**
 * contracts 1.57.0 `/vertical/v1` patient-side reads that Kiorex calls on Kiorly Clinic (NURSE-edition and pack_physio organisations only; a general clinic
 * is never listed and answers 404). Signed like the marketplace API. Organisation-local patient keys only (Kiorex pseudonym), never names or contacts.
 */
@ApiTags("vertical")
@Controller("vertical/v1")
@UseGuards(MarketplaceAuthGuard)
@ApiHeader({ name: "X-Kiorly-Client-Key", required: true })
@ApiHeader({ name: "X-Kiorly-Timestamp", required: true })
@ApiHeader({ name: "X-Kiorly-Nonce", required: true })
@ApiHeader({ name: "X-Kiorly-Signature", required: true })
export class VerticalV1Controller {
  constructor(private readonly v: VerticalV1Service) {}

  @Get("providers")
  @ApiOperation({ summary: "S01: Nurse or physiotherapy providers with online booking on" })
  providers(@Query("product") product: string) {
    return this.v.providers(product);
  }

  @Get("services")
  services(@Headers("x-kiorly-org-ref") org: string) {
    return this.v.services(org);
  }

  @Get("slots")
  slots(@Headers("x-kiorly-org-ref") org: string, @Query("serviceRef") serviceRef: string, @Query("from") from: string, @Query("to") to: string, @Query("clinicianRef") clinicianRef?: string) {
    return this.v.freeSlots(org, { serviceRef, from, to, clinicianRef });
  }

  @Get("patients/:patientRef/forms-due")
  formsDue(@Headers("x-kiorly-org-ref") org: string, @Param("patientRef") patientRef: string) {
    return this.v.formsDue(org, patientRef);
  }

  @Get("patients/:patientRef/plans")
  plans(@Headers("x-kiorly-org-ref") org: string, @Param("patientRef") patientRef: string) {
    return this.v.plans(org, patientRef);
  }

  @Get("patients/:patientRef/programmes")
  programmes(@Headers("x-kiorly-org-ref") org: string, @Param("patientRef") patientRef: string) {
    return this.v.programmes(org, patientRef);
  }

  @Post("programmes/:programmeRef/adherence")
  @HttpCode(200)
  adherence(@Headers("x-kiorly-org-ref") org: string, @Headers("idempotency-key") idem: string, @Param("programmeRef") programmeRef: string, @Body() b: VerticalAdherenceBodyDto) {
    return this.v.logAdherence(org, programmeRef, idem, b);
  }

  @Get("patients/:patientRef/family-view")
  @ApiOperation({ summary: "N04: the family view under a Kiorex family grant (409 GRANT_NOT_ACTIVE otherwise); every read audited" })
  familyView(@Headers("x-kiorly-org-ref") org: string, @Param("patientRef") patientRef: string, @Query("grantRef") grantRef: string) {
    return this.v.familyView(org, patientRef, grantRef);
  }
}
