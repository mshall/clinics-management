import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { PatientDocumentDto } from "./patient-document.dto";

export class PatientDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  mrn!: string;

  @ApiProperty()
  firstNameEn!: string;

  @ApiProperty()
  lastNameEn!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  firstNameAr!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  lastNameAr!: string | null;

  @ApiPropertyOptional({ nullable: true, example: "1988-03-12", type: String })
  dob!: string | null;

  @ApiProperty({ enum: ["M", "F", "OTHER", "UNKNOWN"] })
  gender!: string;

  @ApiProperty()
  phone!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  email!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: "Government-issued national / social security identifier" })
  nationalId!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Create/update responses, Egyptian market only: what the National ID encodes (birth date, sex, governorate) for the UI to OFFER. Never applied automatically. Format check only, not government verification.",
  })
  nationalIdDecoded?: {
    birthDate: string | null;
    sex: "male" | "female" | null;
    governorateCode: string | null;
    governorateNameEn: string | null;
    governorateNameAr: string | null;
    formatCheckOnly: true;
    checkDigitVerified: false;
  } | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  homeBranch!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  homeBranchId!: string | null;

  @ApiPropertyOptional()
  isVip?: boolean;

  @ApiPropertyOptional()
  needsChaperone?: boolean;

  @ApiPropertyOptional({ description: "ON-08 demo patient (excluded from reports, revenue, commissions and messages)" })
  isSample?: boolean;

  @ApiPropertyOptional({
    description: "False for provisional first-visit charts created at booking; must be completed before check-in/encounter",
  })
  profileComplete?: boolean;

  @ApiPropertyOptional({ description: "Whether a national ID / SSN scan is on file" })
  hasNationalIdDoc?: boolean;

  @ApiPropertyOptional({
    enum: [
      "SOCIAL_FACEBOOK",
      "SOCIAL_INSTAGRAM",
      "SOCIAL_TIKTOK",
      "WEBSITE_GOOGLE",
      "DOCTOR_REFERRAL",
      "OTHER",
    ],
    nullable: true,
    type: String,
  })
  acquisitionChannel!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  acquisitionReferralName!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  acquisitionOtherDetail!: string | null;

  @ApiPropertyOptional({ type: [PatientDocumentDto] })
  documents?: PatientDocumentDto[];
}
