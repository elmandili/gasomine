-- Attendance is independent time tracking. New sales do not need a shift.
-- Rebuild only Sale's nullable relation; retain every original record and key.
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;

CREATE TABLE "new_Sale" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reference" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "shiftId" TEXT,
    "fuelTypeId" TEXT NOT NULL,
    "tankId" TEXT NOT NULL,
    "volumeMl" INTEGER NOT NULL,
    "unitPriceTenThousandths" INTEGER NOT NULL,
    "totalMinor" INTEGER NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "occurredAt" DATETIME NOT NULL,
    "customer" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Sale_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Sale_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Sale_fuelTypeId_fkey" FOREIGN KEY ("fuelTypeId") REFERENCES "FuelType" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Sale_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "FuelTank" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

INSERT INTO "new_Sale" ("id", "reference", "employeeId", "shiftId", "fuelTypeId", "tankId", "volumeMl", "unitPriceTenThousandths", "totalMinor", "paymentMethod", "occurredAt", "customer", "notes", "createdAt")
SELECT "id", "reference", "employeeId", "shiftId", "fuelTypeId", "tankId", "volumeMl", "unitPriceTenThousandths", "totalMinor", "paymentMethod", "occurredAt", "customer", "notes", "createdAt" FROM "Sale";

DROP TABLE "Sale";
ALTER TABLE "new_Sale" RENAME TO "Sale";
CREATE UNIQUE INDEX "Sale_reference_key" ON "Sale"("reference");
CREATE INDEX "Sale_shiftId_occurredAt_idx" ON "Sale"("shiftId", "occurredAt");
CREATE INDEX "Sale_fuelTypeId_occurredAt_idx" ON "Sale"("fuelTypeId", "occurredAt");
CREATE INDEX "Sale_employeeId_occurredAt_idx" ON "Sale"("employeeId", "occurredAt");

-- Rebuilding a table removes its triggers. Finalized sales remain immutable.
CREATE TRIGGER "Sale_no_update" BEFORE UPDATE ON "Sale" BEGIN SELECT RAISE(ABORT, 'Finalized sales are immutable; use a reversal'); END;
CREATE TRIGGER "Sale_no_delete" BEFORE DELETE ON "Sale" BEGIN SELECT RAISE(ABORT, 'Finalized sales cannot be deleted'); END;

COMMIT;
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
