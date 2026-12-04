import { Module } from "@nestjs/common";
import { InvoicesController } from "./invoices.controller";
import { InvoicesService } from "./invoices.service";
import { InvoiceStatementService } from "./invoice-statement.service";

@Module({
  controllers: [InvoicesController],
  providers: [InvoicesService, InvoiceStatementService],
  exports: [InvoicesService],
})
export class InvoicesModule {}
