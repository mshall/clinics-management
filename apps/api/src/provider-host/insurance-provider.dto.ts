import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsArray, IsInt, IsString, MaxLength, Min, ValidateNested } from "class-validator";
import { Lenient } from "../common/lenient-dto";

@Lenient()
export class InsuranceEligibilityDto {
  @ApiProperty({ type: String }) @IsString() @MaxLength(64) payerCompanyId!: string;
  @ApiProperty({ type: String }) @IsString() @MaxLength(64) memberId!: string;
  @ApiProperty({ type: String, example: "2026-12-01" }) @IsString() @MaxLength(10) serviceDate!: string;
}

@Lenient()
export class InsuranceClaimLineDto {
  @ApiProperty({ type: String }) @IsString() @MaxLength(64) code!: string;
  @ApiProperty({ type: Number, description: "whole minor units (piastres)" }) @IsInt() @Min(1) amountMinor!: number;
}

@Lenient()
export class InsuranceSubmitClaimDto extends InsuranceEligibilityDto {
  @ApiProperty({ type: String }) @IsString() @MaxLength(64) claimRef!: string;
  @ApiProperty({ type: [InsuranceClaimLineDto] }) @IsArray() @ValidateNested({ each: true }) @Type(() => InsuranceClaimLineDto) items!: InsuranceClaimLineDto[];
}
