import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';

it('makes sales independent without changing historical sales, reversals, attendance or cash snapshots', () => {
  const db = new Database(':memory:');
  const migration = (name: string) =>
    readFileSync(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8');
  try {
    for (const name of [
      '20261206074834_init',
      '20261206080749_task_checklist_progress',
      '20261206081102_actor_foreign_keys',
    ])
      db.exec(migration(name));

    db.exec(`
      INSERT INTO Station (id, name, updatedAt) VALUES ('station', 'History', CURRENT_TIMESTAMP);
      INSERT INTO User (id, stationId, username, fullName, passwordHash, role, updatedAt)
        VALUES ('owner', 'station', 'history-owner', 'Owner', 'test-hash', 'OWNER', CURRENT_TIMESTAMP);
      INSERT INTO Employee (id, stationId, userId, employeeCode, updatedAt)
        VALUES ('employee', 'station', 'owner', 'HISTORY', CURRENT_TIMESTAMP);
      INSERT INTO FuelType (id, stationId, name, currentPriceTenThousandths, updatedAt)
        VALUES ('fuel', 'station', 'Diesel', 125000, CURRENT_TIMESTAMP);
      INSERT INTO FuelTank (id, stationId, fuelTypeId, name, capacityMl, openingStockMl, minimumStockMl, updatedAt)
        VALUES ('tank', 'station', 'fuel', 'Tank', 100000, 50000, 1000, CURRENT_TIMESTAMP);
      INSERT INTO Shift (id, stationId, name, startsAt, endsAt, status, openingCashMinor, expectedCashMinor, actualCashMinor, discrepancyMinor, closedAt, updatedAt)
        VALUES ('shift', 'station', 'Closed history', '2026-01-01 08:00:00', '2026-01-01 16:00:00', 'COMPLETED', 10000, 10000, 10000, 0, '2026-01-01 16:00:00', CURRENT_TIMESTAMP);
      INSERT INTO Sale (id, reference, employeeId, shiftId, fuelTypeId, tankId, volumeMl, unitPriceTenThousandths, totalMinor, paymentMethod, occurredAt)
        VALUES ('sale', 'HISTORICAL-SALE', 'employee', 'shift', 'fuel', 'tank', 1000, 125000, 1250, 'CASH', '2026-01-01 10:00:00');
      INSERT INTO SaleReversal (id, saleId, reason, reversedById, refundFromShiftId)
        VALUES ('reversal', 'sale', 'Historical correction', 'owner', 'shift');
      INSERT INTO Attendance (id, employeeId, shiftId, clockIn, clockOut, workMinutes, updatedAt)
        VALUES ('attendance', 'employee', 'shift', '2026-01-01 08:00:00', '2026-01-01 16:00:00', 480, CURRENT_TIMESTAMP);
      INSERT INTO AuditLog (id, stationId, userId, action, entityType, entityId)
        VALUES ('audit', 'station', 'owner', 'CREATE', 'Sale', 'sale');
    `);
    const tables = ['Sale', 'SaleReversal', 'Shift', 'Attendance', 'AuditLog'];
    const before = tables.map((name) => db.prepare(`SELECT * FROM "${name}"`).all());
    db.exec(migration('20261206110000_independent_sales'));
    expect(tables.map((name) => db.prepare(`SELECT * FROM "${name}"`).all())).toEqual(before);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    expect(() => db.exec("UPDATE Sale SET totalMinor = 1 WHERE id = 'sale'")).toThrow(/immutable/);
    expect(() => db.exec("DELETE FROM Sale WHERE id = 'sale'")).toThrow(/cannot be deleted/);
    expect(() => db.exec("UPDATE Shift SET actualCashMinor = 1 WHERE id = 'shift'")).toThrow(
      /immutable/,
    );
    expect(() => db.exec("DELETE FROM SaleReversal WHERE id = 'reversal'")).toThrow(
      /cannot be deleted/,
    );
    db.exec(`INSERT INTO Sale (id, reference, employeeId, fuelTypeId, tankId, volumeMl, unitPriceTenThousandths, totalMinor, paymentMethod, occurredAt)
      VALUES ('independent', 'NEW-SALE', 'employee', 'fuel', 'tank', 1000, 125000, 1250, 'CARD', CURRENT_TIMESTAMP)`);
    expect(db.prepare("SELECT shiftId FROM Sale WHERE id = 'independent'").get()).toEqual({
      shiftId: null,
    });
    expect(() => db.exec("UPDATE Sale SET notes = 'changed' WHERE id = 'independent'")).toThrow(
      /immutable/,
    );
  } finally {
    db.close();
  }
});
