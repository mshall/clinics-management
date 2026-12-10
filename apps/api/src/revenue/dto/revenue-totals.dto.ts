import { ApiProperty } from "@nestjs/swagger";
import { CurrencyRevenueTotalsDto } from "../../common/dto/currency-totals.dto";

export class RevenueTotalsDto {
  @ApiProperty({ type: Number, nullable: true, description: "null when the period has more than one currency: use byCurrency" })
  grossTotal!: number | null;

  @ApiProperty({ type: Number, nullable: true, description: "null when the period has more than one currency: use byCurrency" })
  netTotal!: number | null;

  @ApiProperty({ type: [CurrencyRevenueTotalsDto] })
  byCurrency!: CurrencyRevenueTotalsDto[];
}
