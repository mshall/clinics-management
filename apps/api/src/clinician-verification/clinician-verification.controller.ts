import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { memoryStorage } from "multer";
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import { requireTenantId } from "../auth/require-tenant";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { ClinicianVerificationService } from "./clinician-verification.service";
import { SubmitClinicianVerificationDto } from "./dto/submit-clinician-verification.dto";
import type { VerificationDocumentKind } from "./verification-documents";
import { LicenceExpiryService } from "./licence-expiry.service";

const UPLOAD_LIMIT = 15 * 1024 * 1024;

@ApiTags("clinicians")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("clinicians/me/verification")
export class ClinicianVerificationController {
  constructor(private readonly service: ClinicianVerificationService, private readonly licences: LicenceExpiryService) {}

  @Get("licence-warnings")
  @ApiOperation({ summary: "CM08: the signer's licences that are expired or expire within 7 days (warn only; empty when clinic.credential_expiry_v2 is OFF)" })
  licenceWarnings(@CurrentUser() user: JwtUser) {
    return this.licences.signingWarnings(requireTenantId(user), user.userId);
  }

  @Get()
  getMine(@CurrentUser() user: JwtUser) {
    return this.service.getMine(user);
  }

  @Post()
  submit(@CurrentUser() user: JwtUser, @Body() body: SubmitClinicianVerificationDto) {
    return this.service.upsertMine(user, body);
  }

  @Post("documents/:kind")
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", {
      storage: memoryStorage(),
      limits: { fileSize: UPLOAD_LIMIT },
    }),
  )
  uploadDocument(
    @CurrentUser() user: JwtUser,
    @Param("kind") kind: VerificationDocumentKind,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.service.attachDocument(user, kind, file);
  }

  @Get("documents/:kind/file")
  async downloadOwn(@CurrentUser() user: JwtUser, @Param("kind") kind: VerificationDocumentKind): Promise<StreamableFile> {
    return this.service.streamDocument(user, user.userId, kind);
  }
}