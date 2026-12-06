-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_AttendanceRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "startsAt" DATETIME NOT NULL,
    "endsAt" DATETIME NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AttendanceRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AttendanceRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_AttendanceRequest" ("createdAt", "employeeId", "endsAt", "id", "reason", "reviewNote", "reviewedById", "startsAt", "status", "type", "updatedAt") SELECT "createdAt", "employeeId", "endsAt", "id", "reason", "reviewNote", "reviewedById", "startsAt", "status", "type", "updatedAt" FROM "AttendanceRequest";
DROP TABLE "AttendanceRequest";
ALTER TABLE "new_AttendanceRequest" RENAME TO "AttendanceRequest";
CREATE TABLE "new_CashMovement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shiftId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CashMovement_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_CashMovement" ("amountMinor", "createdAt", "id", "reason", "recordedById", "shiftId") SELECT "amountMinor", "createdAt", "id", "reason", "recordedById", "shiftId" FROM "CashMovement";
DROP TABLE "CashMovement";
ALTER TABLE "new_CashMovement" RENAME TO "CashMovement";
CREATE TABLE "new_ExpenseApproval" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expenseId" TEXT NOT NULL,
    "reviewedById" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "reviewedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExpenseApproval_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ExpenseApproval_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_ExpenseApproval" ("expenseId", "id", "reason", "reviewedAt", "reviewedById", "status") SELECT "expenseId", "id", "reason", "reviewedAt", "reviewedById", "status" FROM "ExpenseApproval";
DROP TABLE "ExpenseApproval";
ALTER TABLE "new_ExpenseApproval" RENAME TO "ExpenseApproval";
CREATE UNIQUE INDEX "ExpenseApproval_expenseId_key" ON "ExpenseApproval"("expenseId");
CREATE TABLE "new_FuelDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tankId" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "volumeMl" INTEGER NOT NULL,
    "costMinor" INTEGER NOT NULL,
    "deliveredAt" DATETIME NOT NULL,
    "recordedById" TEXT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FuelDelivery_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "FuelTank" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FuelDelivery_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_FuelDelivery" ("costMinor", "createdAt", "deliveredAt", "id", "notes", "recordedById", "supplier", "tankId", "volumeMl") SELECT "costMinor", "createdAt", "deliveredAt", "id", "notes", "recordedById", "supplier", "tankId", "volumeMl" FROM "FuelDelivery";
DROP TABLE "FuelDelivery";
ALTER TABLE "new_FuelDelivery" RENAME TO "FuelDelivery";
CREATE INDEX "FuelDelivery_tankId_deliveredAt_idx" ON "FuelDelivery"("tankId", "deliveredAt");
CREATE TABLE "new_FuelPriceHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fuelTypeId" TEXT NOT NULL,
    "priceTenThousandths" INTEGER NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FuelPriceHistory_fuelTypeId_fkey" FOREIGN KEY ("fuelTypeId") REFERENCES "FuelType" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FuelPriceHistory_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_FuelPriceHistory" ("changedById", "createdAt", "fuelTypeId", "id", "priceTenThousandths") SELECT "changedById", "createdAt", "fuelTypeId", "id", "priceTenThousandths" FROM "FuelPriceHistory";
DROP TABLE "FuelPriceHistory";
ALTER TABLE "new_FuelPriceHistory" RENAME TO "FuelPriceHistory";
CREATE INDEX "FuelPriceHistory_fuelTypeId_createdAt_idx" ON "FuelPriceHistory"("fuelTypeId", "createdAt");
CREATE TABLE "new_InventoryAdjustment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tankId" TEXT NOT NULL,
    "volumeMl" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InventoryAdjustment_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "FuelTank" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InventoryAdjustment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_InventoryAdjustment" ("createdAt", "id", "reason", "recordedById", "tankId", "volumeMl") SELECT "createdAt", "id", "reason", "recordedById", "tankId", "volumeMl" FROM "InventoryAdjustment";
DROP TABLE "InventoryAdjustment";
ALTER TABLE "new_InventoryAdjustment" RENAME TO "InventoryAdjustment";
CREATE TABLE "new_InventoryMeasurement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tankId" TEXT NOT NULL,
    "actualStockMl" INTEGER NOT NULL,
    "theoreticalStockMl" INTEGER NOT NULL,
    "discrepancyMl" INTEGER NOT NULL,
    "measuredAt" DATETIME NOT NULL,
    "recordedById" TEXT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InventoryMeasurement_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "FuelTank" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InventoryMeasurement_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_InventoryMeasurement" ("actualStockMl", "createdAt", "discrepancyMl", "id", "measuredAt", "notes", "recordedById", "tankId", "theoreticalStockMl") SELECT "actualStockMl", "createdAt", "discrepancyMl", "id", "measuredAt", "notes", "recordedById", "tankId", "theoreticalStockMl" FROM "InventoryMeasurement";
DROP TABLE "InventoryMeasurement";
ALTER TABLE "new_InventoryMeasurement" RENAME TO "InventoryMeasurement";
CREATE INDEX "InventoryMeasurement_tankId_measuredAt_idx" ON "InventoryMeasurement"("tankId", "measuredAt");
CREATE TABLE "new_SaleReversal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "saleId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "reversedById" TEXT NOT NULL,
    "refundFromShiftId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SaleReversal_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleReversal_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleReversal_refundFromShiftId_fkey" FOREIGN KEY ("refundFromShiftId") REFERENCES "Shift" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_SaleReversal" ("createdAt", "id", "reason", "refundFromShiftId", "reversedById", "saleId") SELECT "createdAt", "id", "reason", "refundFromShiftId", "reversedById", "saleId" FROM "SaleReversal";
DROP TABLE "SaleReversal";
ALTER TABLE "new_SaleReversal" RENAME TO "SaleReversal";
CREATE UNIQUE INDEX "SaleReversal_saleId_key" ON "SaleReversal"("saleId");
CREATE TABLE "new_Task" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "stationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "instructions" TEXT NOT NULL DEFAULT '',
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "dueAt" DATETIME,
    "shiftId" TEXT,
    "templateId" TEXT,
    "checklistJson" TEXT NOT NULL DEFAULT '[]',
    "referenceImage" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Task_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "Station" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Task_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Task_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "TaskTemplate" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Task_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Task" ("checklistJson", "createdAt", "createdById", "dueAt", "id", "instructions", "priority", "referenceImage", "shiftId", "stationId", "status", "templateId", "title", "updatedAt") SELECT "checklistJson", "createdAt", "createdById", "dueAt", "id", "instructions", "priority", "referenceImage", "shiftId", "stationId", "status", "templateId", "title", "updatedAt" FROM "Task";
DROP TABLE "Task";
ALTER TABLE "new_Task" RENAME TO "Task";
CREATE INDEX "Task_stationId_status_dueAt_idx" ON "Task"("stationId", "status", "dueAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- Table redefinition removes its attached triggers; restore immutable reversal guards.
CREATE TRIGGER "SaleReversal_no_update" BEFORE UPDATE ON "SaleReversal" BEGIN SELECT RAISE(ABORT, 'Sale reversals are immutable'); END;
CREATE TRIGGER "SaleReversal_no_delete" BEFORE DELETE ON "SaleReversal" BEGIN SELECT RAISE(ABORT, 'Sale reversals cannot be deleted'); END;
CREATE TRIGGER "FuelPriceHistory_no_update" BEFORE UPDATE ON "FuelPriceHistory" BEGIN SELECT RAISE(ABORT, 'Historical prices are immutable'); END;
CREATE TRIGGER "FuelPriceHistory_no_delete" BEFORE DELETE ON "FuelPriceHistory" BEGIN SELECT RAISE(ABORT, 'Historical prices cannot be deleted'); END;
CREATE TRIGGER "ExpenseApproval_no_update" BEFORE UPDATE ON "ExpenseApproval" BEGIN SELECT RAISE(ABORT, 'Expense approvals are immutable'); END;
CREATE TRIGGER "ExpenseApproval_no_delete" BEFORE DELETE ON "ExpenseApproval" BEGIN SELECT RAISE(ABORT, 'Expense approvals cannot be deleted'); END;

CREATE TRIGGER "Shift_completed_financial_guard" BEFORE UPDATE ON "Shift"
WHEN OLD."status" = 'COMPLETED' AND (
  OLD."status" IS NOT NEW."status" OR OLD."stationId" IS NOT NEW."stationId" OR
  OLD."openingCashMinor" IS NOT NEW."openingCashMinor" OR OLD."expectedCashMinor" IS NOT NEW."expectedCashMinor" OR
  OLD."actualCashMinor" IS NOT NEW."actualCashMinor" OR OLD."discrepancyMinor" IS NOT NEW."discrepancyMinor" OR
  OLD."openedAt" IS NOT NEW."openedAt" OR OLD."closedAt" IS NOT NEW."closedAt" OR
  OLD."responsibleEmployeeId" IS NOT NEW."responsibleEmployeeId" OR OLD."startsAt" IS NOT NEW."startsAt" OR OLD."endsAt" IS NOT NEW."endsAt")
BEGIN SELECT RAISE(ABORT, 'Completed shift financial snapshots are immutable'); END;
