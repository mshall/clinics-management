import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { IsBoolean, IsIn, IsOptional } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ImportEntity, UserRole } from "@prisma/client";
import type { Response } from "express";
import { memoryStorage } from "multer";
import { CurrentUser } from "../../auth/current-user.decorator";
import { JwtAuthGuard } from "../../auth/jwt-auth.guard";
import type { JwtUser } from "../../auth/jwt-user";
import { requireTenantId } from "../../auth/require-tenant";
import { hasAnyRole, isTenantOwnerPrincipal } from "../../common/effective-roles";
import { templateCsv } from "./import-templates";
import { DEDUPE_MODES, ImportsService, type DedupeMode } from "./imports.service";
import { PATIENT_MAP_TARGETS, type PatientMapTarget } from "./import-identity";

const IMPORT_ROLES = [UserRole.GROUP_ADMIN, UserRole.CLINIC_ADMIN, UserRole.BRANCH_MANAGER] as const;

export function assertCanImport(user: JwtUser): void {
  if (isTenantOwnerPrincipal(user) || hasAnyRole(user, IMPORT_ROLES)) return;
  throw new ForbiddenException("Only the clinic owner or an admin can import data");
}

function parseEntity(raw: string | undefined): ImportEntity {
  const e = (raw ?? "").toUpperCase() as ImportEntity;
  if (!Object.values(ImportEntity).includes(e)) throw new BadRequestException("entity must be PATIENTS, APPOINTMENTS, PRICE_LIST or STAFF");
  return e;
}

export class ResolveImportReviewDto {
  @ApiProperty({ enum: ["CREATE", "LINK", "SKIP"] }) @IsIn(["CREATE", "LINK", "SKIP"]) decision!: "CREATE" | "LINK" | "SKIP";
  @ApiProperty({ required: false, description: "Needed to CREATE a row the planner called CONFLICT" }) @IsOptional() @IsBoolean() acknowledgeConflict?: boolean;
}

function parseDedupe(raw: string | undefined, fallback: DedupeMode | undefined): DedupeMode | undefined {
  if (!raw) return fallback;
  const m = raw.toUpperCase() as DedupeMode;
  if (!DEDUPE_MODES.includes(m)) throw new BadRequestException("dedupeMode must be SKIP, MERGE or REVIEW");
  return m;
}

function parseMapping(raw: string | undefined): Record<string, PatientMapTarget | null> | undefined {
  if (!raw) return undefined;
  let obj: unknown;
  try { obj = JSON.parse(raw); } catch { throw new BadRequestException("mapping must be JSON"); }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new BadRequestException("mapping must be an object of column to field");
  const out: Record<string, PatientMapTarget | null> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (v === null || v === "") { out[k] = null; continue; }
    if (typeof v !== "string" || !(PATIENT_MAP_TARGETS as readonly string[]).includes(v)) throw new BadRequestException(`mapping target for "${k.slice(0, 40)}" is invalid`);
    out[k] = v as PatientMapTarget;
  }
  return out;
}

@ApiTags("imports")
@ApiBearerAuth("bearer")
@Controller("imports")
@UseGuards(JwtAuthGuard)
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get("templates/:entity")
  @ApiOperation({ summary: "Download a CSV template with English or Arabic headers (ON-05)" })
  template(@CurrentUser() user: JwtUser, @Param("entity") entity: string, @Query("lang") lang: string | undefined, @Res() res: Response) {
    requireTenantId(user);
    const e = parseEntity(entity);
    const l = lang === "ar" ? "ar" : "en";
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="kiorly-${e.toLowerCase()}-template-${l}.csv"`);
    res.send(templateCsv(e, l));
  }

  @Get()
  @ApiOperation({ summary: "Recent import jobs" })
  list(@CurrentUser() user: JwtUser) {
    assertCanImport(user);
    return this.imports.list(requireTenantId(user));
  }

  @Post()
  @ApiOperation({ summary: "Upload xlsx/csv → validate → preview job (ON-05)" })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["file", "entity"],
      properties: {
        file: { type: "string", format: "binary" },
        entity: { type: "string", enum: Object.values(ImportEntity) },
        dedupeMode: { type: "string", enum: ["SKIP", "MERGE", "REVIEW"] },
        mapping: { type: "string", description: "Patients: JSON object { sourceHeader: field } confirmed in the mapping step (name, nameAr, nameEn, mobile, nationalId, dob, sex, email, passportNo, mrn, approxAge)" },
      },
    },
  })
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  upload(
    @CurrentUser() user: JwtUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body("entity") entity: string,
    @Body("dedupeMode") dedupeMode?: string,
    @Body("mapping") mapping?: string,
  ) {
    assertCanImport(user);
    if (!file?.buffer?.length) throw new BadRequestException("file is required");
    return this.imports.upload(
      { tenantId: requireTenantId(user), userId: user.userId },
      parseEntity(entity),
      file,
      parseDedupe(dedupeMode, "SKIP"),
      { mapping: parseMapping(mapping) },
    );
  }

  @Post("suggest-mapping")
  @HttpCode(200)
  @ApiOperation({ summary: "Patients: which field each column of the file looks like (Arabic and English headers), with sample rows. Nothing is stored." })
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  suggestMapping(@CurrentUser() user: JwtUser, @UploadedFile() file: Express.Multer.File | undefined) {
    assertCanImport(user);
    requireTenantId(user);
    if (!file?.buffer?.length) throw new BadRequestException("file is required");
    return this.imports.suggestMapping(file);
  }

  @Get(":id")
  get(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    assertCanImport(user);
    return this.imports.get(requireTenantId(user), id);
  }

  @Get(":id/error-report")
  @ApiOperation({ summary: "Download row errors as CSV" })
  async errorReport(@CurrentUser() user: JwtUser, @Param("id") id: string, @Res() res: Response) {
    assertCanImport(user);
    const report = await this.imports.errorReport(requireTenantId(user), id);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${report.fileName}"`);
    report.stream.pipe(res);
  }

  @Post(":id/commit")
  @HttpCode(202)
  @ApiOperation({ summary: "Commit valid rows in the background" })
  commit(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body("dedupeMode") dedupeMode?: string) {
    assertCanImport(user);
    return this.imports.commit(
      { tenantId: requireTenantId(user), userId: user.userId },
      id,
      parseDedupe(dedupeMode, undefined),
    );
  }

  @Post(":id/retry")
  @HttpCode(202)
  @ApiOperation({ summary: "Carry on a planned patient import that stopped part way (rows already written are not written again)" })
  retry(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    assertCanImport(user);
    return this.imports.retry({ tenantId: requireTenantId(user), userId: user.userId }, id);
  }

  @Get(":id/review")
  @ApiOperation({ summary: "Rows that need a staff decision (possible match or conflict). Masked identifiers." })
  listReview(@CurrentUser() user: JwtUser, @Param("id") id: string, @Query("status") status?: string) {
    assertCanImport(user);
    return this.imports.listReview(requireTenantId(user), id, status === "RESOLVED" ? "RESOLVED" : "PENDING_REVIEW");
  }

  @Post(":id/review/discard")
  @HttpCode(200)
  @ApiOperation({ summary: "Drop every row still waiting for review and delete the stored rows" })
  discardReview(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    assertCanImport(user);
    return this.imports.discardReview({ tenantId: requireTenantId(user), userId: user.userId }, id);
  }

  @Post(":id/review/:rowId/resolve")
  @HttpCode(200)
  @ApiOperation({ summary: "Decide one review row: CREATE a new patient, LINK to the existing patient (nothing changes on it) or SKIP" })
  resolveReview(@CurrentUser() user: JwtUser, @Param("id") id: string, @Param("rowId") rowId: string, @Body() body: ResolveImportReviewDto) {
    assertCanImport(user);
    return this.imports.resolveReview({ tenantId: requireTenantId(user), userId: user.userId }, id, rowId, { decision: body.decision, acknowledgeConflict: body.acknowledgeConflict === true });
  }

  @Post(":id/undo")
  @HttpCode(200)
  @ApiOperation({ summary: "Undo within 24h (deletes untouched rows created by the job)" })
  undo(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    assertCanImport(user);
    return this.imports.undo({ tenantId: requireTenantId(user), userId: user.userId }, id);
  }
}
