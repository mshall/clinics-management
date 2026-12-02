import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class UserNavTabGrantResponseDto {
  @ApiPropertyOptional({
    description: "Saved tab keys, or null when the user follows role defaults",
    type: [String],
    nullable: true,
  })
  tabKeys!: string[] | null;

  @ApiPropertyOptional({
    description: "Stored per-tab token when saved on the user grant: read (view), edit (view & edit), write (full)",
    type: "object",
    additionalProperties: { type: "string", enum: ["read", "edit", "write"] },
    nullable: true,
  })
  tabAccessModes?: Record<string, "read" | "edit" | "write"> | null;

  @ApiPropertyOptional({
    description: "Access level per saved tab (view, edit, full); null when the user follows role defaults",
    type: "object",
    additionalProperties: { type: "string", enum: ["view", "edit", "full"] },
    nullable: true,
  })
  tabAccessLevels?: Record<string, "view" | "edit" | "full"> | null;

  @ApiPropertyOptional({ description: "user = saved per-user grant, role = role defaults", enum: ["user", "role"] })
  accessSource?: "user" | "role";

  @ApiPropertyOptional({
    description: "Effective role tab baseline for this user's primary role (for admin UI)",
    type: [String],
  })
  roleTabKeys?: string[] | null;
}
