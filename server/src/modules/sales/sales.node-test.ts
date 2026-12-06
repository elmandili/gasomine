import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import express, { type ErrorRequestHandler } from 'express';
import request from 'supertest';
import { ZodError } from 'zod';
import type { AuthUser } from '../../types.js';

// Run with: npx tsx --test src/modules/sales/sales.node-test.ts
// Uses an online, read-only backup of the existing migrated database. Never migrates,
// resets, seeds, or writes the development database. All test writes stay in a temp copy.
test('fuel and finance API on an isolated SQLite snapshot', async (t) => {
  const tempRoot = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'Temp', 'opencode')
    : tmpdir();
  await mkdir(tempRoot, { recursive: true });
  const directory = await mkdtemp(path.join(tempRoot, 'gsms-finance-'));
  const destination = path.join(directory, 'test.db');
  const configuredSource = process.env.DATABASE_URL?.startsWith('file:')
    ? path.resolve(
        fileURLToPath(new URL('../../../prisma/', import.meta.url)),
        process.env.DATABASE_URL.slice(5),
      )
    : fileURLToPath(new URL('../../../prisma/dev.db', import.meta.url));
  const source = new Database(configuredSource, {
    readonly: true,
    fileMustExist: true,
  });
  try {
    await source.backup(destination);
  } finally {
    source.close();
  }
  const priorUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${destination.replaceAll('\\', '/')}`;
  const { prisma, serverRoot } = await import('../../db.js');
  const uploadedFiles: string[] = [];
  try {
    const { publicUser } = await import('../../middleware/auth.js');
    const { fuelTypesRouter } = await import('../fuel-types/fuel-types.routes.js');
    const { salesRouter } = await import('./sales.routes.js');
    const { inventoryRouter } = await import('../inventory/inventory.routes.js');
    const { expensesRouter } = await import('../expenses/expenses.routes.js');
    const { incidentsRouter } = await import('../incidents/incidents.routes.js');
    const { uploadsRouter } = await import('../uploads/uploads.routes.js');
    const { searchRouter } = await import('../search/search.routes.js');
    const { handoversRouter } = await import('../handovers/handovers.routes.js');
    const { inventorySnapshot } = await import('../inventory/inventory.service.js');
    const { csvCell } = await import('./sales.service.js');
    const station = await prisma.station.create({ data: { name: 'Isolated finance tests' } });
    const otherStation = await prisma.station.create({ data: { name: 'Isolated other station' } });
    const makeActor = async (role: AuthUser['role'], key: string, stationId = station.id) => {
      const user = await prisma.user.create({
        data: {
          station: { connect: { id: stationId } },
          username: `finance-${station.id}-${key}`,
          email: `finance-${station.id}-${key}@example.invalid`,
          fullName: `Finance ${key}`,
          role,
          passwordHash: 'NEVER_EXPOSE_THIS_HASH',
          mustChangePassword: false,
          employee: {
            create: {
              station: { connect: { id: stationId } },
              employeeCode: key,
              phone: '+212 600 123 456',
              notes: 'PRIVATE_PERSONNEL_NOTES',
              startDate: new Date('2020-01-02T00:00:00Z'),
            },
          },
        },
        include: { employee: true },
      });
      return publicUser(user);
    };
    const owner = await makeActor('OWNER', 'owner');
    const manager = await makeActor('MANAGER', 'manager');
    const employee = await makeActor('EMPLOYEE', 'employee');
    const unassigned = await makeActor('EMPLOYEE', 'unassigned');
    const outsider = await makeActor('OWNER', 'outsider', otherStation.id);
    const actors = new Map(
      [owner, manager, employee, unassigned, outsider].map((actor) => [actor.id, actor]),
    );
    const now = Date.now();
    const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
    const shift = await prisma.shift.create({
      data: {
        stationId: station.id,
        name: 'Finance active shift',
        startsAt: at(-120),
        endsAt: at(120),
        openedAt: at(-60),
        status: 'ACTIVE',
        assignments: {
          create: [owner, manager, employee].map((actor) => ({ employeeId: actor.employeeId! })),
        },
      },
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = actors.get(req.get('X-Test-User') ?? owner.id);
      next();
    });
    app.use('/fuel-types', fuelTypesRouter);
    app.use('/sales', salesRouter);
    app.use('/inventory', inventoryRouter);
    app.use('/expenses', expensesRouter);
    app.use('/incidents', incidentsRouter);
    app.use('/uploads', uploadsRouter);
    app.use('/search', searchRouter);
    app.use('/handovers', handoversRouter);
    const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
      res
        .status(error instanceof ZodError ? 400 : (error.status ?? 500))
        .json({ message: error.message });
    };
    app.use(errorHandler);
    const post = (url: string, actor = owner) =>
      request(app).post(url).set('X-Test-User', actor.id);
    const get = (url: string, actor = owner) => request(app).get(url).set('X-Test-User', actor.id);
    const assertIdentity = (person: Record<string, unknown>) => {
      assert.deepEqual(Object.keys(person).sort(), [
        'employeeCode',
        'id',
        'position',
        'user',
        'userId',
      ]);
      const user = person.user as Record<string, unknown>;
      assert.deepEqual(Object.keys(user).sort(), ['fullName', 'id', 'isActive', 'role']);
      assert.equal(typeof user.fullName, 'string');
    };
    let fuelId: string;
    let mainTankId: string;
    let saleId: string;
    let closedSaleId: string;
    let tillExpenseId: string;
    let incidentId: string;

    await t.test('owner-only fuel administration appends immutable price history', async () => {
      await post('/fuel-types', manager).send({ name: 'Diesel', price: '12.3456' }).expect(403);
      const created = await post('/fuel-types')
        .send({ name: 'Diesel', price: '12.3456', color: '#14b8a6' })
        .expect(201);
      fuelId = created.body.id;
      assert.equal(created.body.currentPriceTenThousandths, 123456);
      assert.equal(created.body.priceHistory.length, 1);
      const changed = await request(app)
        .patch(`/fuel-types/${fuelId}`)
        .send({ price: '12.5000' })
        .expect(200);
      assert.equal(changed.body.priceHistory.length, 2);
      assert.deepEqual(
        changed.body.priceHistory
          .map((entry: { priceTenThousandths: number }) => entry.priceTenThousandths)
          .sort(),
        [123456, 125000],
      );
      await post('/fuel-types').send({ name: 'Diesel', price: '12.50' }).expect(409);
      await post('/fuel-types').send({ name: 'Invalid', price: '1.00001' }).expect(400);
      await request(app)
        .patch(`/fuel-types/${fuelId}`)
        .set('X-Test-User', outsider.id)
        .send({ price: '1.00' })
        .expect(404);
    });

    await t.test('inventory validates capacity and marks all balances theoretical', async () => {
      await post('/inventory/tanks', employee)
        .send({
          name: 'A Main',
          fuelTypeId: fuelId,
          capacity: '100',
          openingStock: '50',
          minimumStock: '5',
        })
        .expect(403);
      await post('/inventory/tanks')
        .send({
          name: 'Invalid',
          fuelTypeId: fuelId,
          capacity: '10',
          openingStock: '11',
          minimumStock: '2',
        })
        .expect(400);
      const tank = await post('/inventory/tanks')
        .send({
          name: 'A Main',
          fuelTypeId: fuelId,
          capacity: '100',
          openingStock: '50',
          minimumStock: '5',
        })
        .expect(201);
      mainTankId = tank.body.id;
      assert.equal(tank.body.theoreticalStockMl, 50_000);
      assert.equal(tank.body.stockType, 'THEORETICAL');
      await post('/inventory/tanks')
        .send({
          name: 'B Secondary',
          fuelTypeId: fuelId,
          capacity: '100',
          openingStock: '30',
          minimumStock: '5',
        })
        .expect(201);
      await post('/inventory/tanks', outsider)
        .send({
          name: 'Other',
          fuelTypeId: fuelId,
          capacity: '10',
          openingStock: '0',
          minimumStock: '1',
        })
        .expect(404);
    });

    await t.test('preview rounds exactly; sale uses server price and assigned actor', async () => {
      const preview = await post('/sales/preview', employee)
        .send({ fuelTypeId: fuelId, liters: '2.555' })
        .expect(200);
      assert.deepEqual(preview.body, {
        volumeMl: 2555,
        unitPriceTenThousandths: 125000,
        totalMinor: 3194,
      });
      await post('/sales/preview', employee)
        .send({ fuelTypeId: fuelId, liters: 2.555 })
        .expect(400);
      await post('/sales/preview', employee).send({ fuelTypeId: fuelId, liters: '0' }).expect(400);
      await post('/sales', employee)
        .send({
          fuelTypeId: fuelId,
          liters: '5',
          shiftId: shift.id,
          paymentMethod: 'CASH',
          expectedPriceTenThousandths: 123456,
        })
        .expect(409);
      const sale = await post('/sales', employee)
        .send({
          fuelTypeId: fuelId,
          liters: '5',
          shiftId: shift.id,
          paymentMethod: 'CASH',
          expectedPriceTenThousandths: 125000,
          employeeId: owner.employeeId,
          unitPriceTenThousandths: 1,
          totalMinor: 1,
          customer: '=HYPERLINK("https://example.invalid")',
        })
        .expect(201);
      saleId = sale.body.id;
      assert.equal(sale.body.employeeId, employee.employeeId);
      assert.equal(sale.body.tankId, mainTankId);
      assert.equal(sale.body.totalMinor, 6250);
      assert.equal(sale.body.unitPriceTenThousandths, 125000);
      assert.ok(!JSON.stringify(sale.body).includes('NEVER_EXPOSE_THIS_HASH'));
      const second = await post('/sales', employee)
        .send({ fuelTypeId: fuelId, liters: '1', shiftId: shift.id, paymentMethod: 'CARD' })
        .expect(201);
      closedSaleId = second.body.id;
    });

    await t.test(
      'sales reject unassigned shifts, invalid timestamps, and single-tank underflow',
      async () => {
        const input = { fuelTypeId: fuelId, liters: '1', shiftId: shift.id, paymentMethod: 'CASH' };
        await post('/sales', unassigned).send(input).expect(403);
        await post('/sales', outsider).send(input).expect(404);
        await post('/sales', employee)
          .send({ ...input, occurredAt: at(30) })
          .expect(400);
        await post('/sales', employee)
          .send({ ...input, occurredAt: at(-90) })
          .expect(400);
        await post('/sales', employee)
          .send({ ...input, liters: '60' })
          .expect(409);
        await post('/sales', employee)
          .send({ ...input, liters: '1.0001' })
          .expect(400);
        await post('/sales', employee)
          .send({ ...input, liters: '9999999999' })
          .expect(400);
      },
    );

    await t.test('serialized concurrent sales cannot oversell the same tank', async () => {
      const tank = await post('/inventory/tanks')
        .send({
          name: 'C Concurrent',
          fuelTypeId: fuelId,
          capacity: '10',
          openingStock: '5',
          minimumStock: '1',
        })
        .expect(201);
      const input = {
        fuelTypeId: fuelId,
        tankId: tank.body.id,
        liters: '4',
        shiftId: shift.id,
        paymentMethod: 'CASH',
      };
      const results = await Promise.all([
        post('/sales', employee).send(input),
        post('/sales', employee).send(input),
      ]);
      assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
      const snapshot = await inventorySnapshot(prisma, station.id);
      assert.equal(snapshot.find((entry) => entry.id === tank.body.id)?.theoreticalStockMl, 1000);
    });

    await t.test(
      'reversals require managers and reasons, return stock, and are one-time',
      async () => {
        await post(`/sales/${saleId}/reverse`, employee)
          .send({ reason: 'Entry mistake' })
          .expect(403);
        await post(`/sales/${saleId}/reverse`, manager).send({ reason: '' }).expect(400);
        const reversed = await post(`/sales/${saleId}/reverse`, manager)
          .send({ reason: 'Wrong pump entry' })
          .expect(200);
        assert.equal(reversed.body.volumeMl, 5000);
        assert.equal(reversed.body.reversal.reason, 'Wrong pump entry');
        assert.equal(reversed.body.reversal.refundFromShiftId, shift.id);
        await post(`/sales/${saleId}/reverse`, manager)
          .send({ reason: 'Second attempt' })
          .expect(409);
        const tank = (await inventorySnapshot(prisma, station.id)).find(
          (entry) => entry.id === mainTankId,
        )!;
        assert.equal(tank.theoreticalStockMl, 49_000);
        assert.equal(tank.soldMl, 6000);
        assert.equal(tank.reversedMl, 5000);
      },
    );

    await t.test(
      'delivery, measurement, and adjustment keep a separate audited ledger',
      async () => {
        await post('/inventory/deliveries', manager)
          .send({
            tankId: mainTankId,
            supplier: 'Supplier',
            liters: '60',
            cost: '500.50',
            deliveredAt: at(-20),
          })
          .expect(409);
        const delivery = await post('/inventory/deliveries', manager)
          .send({
            tankId: mainTankId,
            supplier: 'Supplier',
            liters: '10',
            cost: '500.50',
            deliveredAt: at(-20),
          })
          .expect(201);
        assert.equal(delivery.body.costMinor, 50050);
        const measurement = await post('/inventory/measurements', manager)
          .send({ tankId: mainTankId, liters: '58.500', measuredAt: new Date().toISOString() })
          .expect(201);
        assert.equal(measurement.body.theoreticalStockMl, 59_000);
        assert.equal(measurement.body.discrepancyMl, -500);
        const adjusted = await post('/inventory/adjustments', manager)
          .send({ tankId: mainTankId, liters: '-0.500', reason: 'Confirmed measurement loss' })
          .expect(201);
        assert.equal(adjusted.body.theoreticalStockMl, 58_500);
        await post('/inventory/adjustments', manager)
          .send({ tankId: mainTankId, liters: '-99', reason: 'Excess loss' })
          .expect(409);
        const inventory = await get('/inventory', employee).expect(200);
        const tank = inventory.body.find((entry: { id: string }) => entry.id === mainTankId);
        assert.equal(tank.deliveredMl, 10_000);
        assert.equal(tank.adjustedMl, -500);
        assert.equal(tank.latestMeasurement.actualStockMl, 58_500);
        assert.equal(tank.theoreticalStockMl, 58_500);
        assert.equal(tank.stockIsTheoretical, true);
      },
    );

    await t.test('backdated deliveries cannot overflow historical capacity', async () => {
      const tank = await post('/inventory/tanks')
        .send({
          name: 'D History',
          fuelTypeId: fuelId,
          capacity: '10',
          openingStock: '10',
          minimumStock: '1',
        })
        .expect(201);
      await post('/sales', employee)
        .send({
          fuelTypeId: fuelId,
          tankId: tank.body.id,
          liters: '8',
          shiftId: shift.id,
          paymentMethod: 'CASH',
          occurredAt: at(-10),
        })
        .expect(201);
      await post('/inventory/deliveries')
        .send({
          tankId: tank.body.id,
          supplier: 'Supplier',
          liters: '5',
          cost: '50',
          deliveredAt: at(-20),
        })
        .expect(409);
    });

    await t.test(
      'tank configuration is scoped, audited, exact, and preserves historical ledger bounds',
      async () => {
        const tank = await post('/inventory/tanks', manager)
          .send({
            name: 'Z Configuration',
            fuelTypeId: fuelId,
            capacity: '100',
            openingStock: '80',
            minimumStock: '5',
          })
          .expect(201);
        const id = tank.body.id;
        const patch = (actor = manager) =>
          request(app).patch(`/inventory/tanks/${id}`).set('X-Test-User', actor.id);
        await patch(employee).send({ name: 'Forbidden employee update' }).expect(403);
        await patch(outsider).send({ name: 'Forbidden station update' }).expect(404);
        await patch().send({}).expect(400);
        await patch().send({ openingStock: '20' }).expect(400);
        await patch().send({ fuelTypeId: fuelId }).expect(400);
        await patch().send({ capacity: 100 }).expect(400);
        await patch().send({ capacity: '0' }).expect(400);
        await patch().send({ capacity: '-1' }).expect(400);
        await patch().send({ capacity: '100.0001' }).expect(400);
        await patch().send({ capacity: '2147483.648' }).expect(400);
        await patch().send({ minimumStock: '101' }).expect(400);
        await patch().send({ name: 'B Secondary' }).expect(409);
        const initialAudits = await prisma.auditLog.count({
          where: { entityType: 'FuelTank', entityId: id },
        });
        await patch().send({ capacity: '79.999' }).expect(409);
        assert.equal(
          await prisma.auditLog.count({ where: { entityType: 'FuelTank', entityId: id } }),
          initialAudits,
        );
        await post('/inventory/adjustments', manager)
          .send({ tankId: id, liters: '-70', reason: 'Verified physical stock reduction' })
          .expect(201);
        // Current stock is only 10 L, but reducing capacity below the 80 L opening balance
        // would falsify the preserved historical bounds and must still be rejected.
        const historical = await patch().send({ capacity: '50' }).expect(409);
        assert.match(historical.body.message, /historical inventory ledger bounds/i);
        assert.equal(
          (await prisma.fuelTank.findUniqueOrThrow({ where: { id } })).capacityMl,
          100_000,
        );
        const saleBefore = await prisma.sale.findUniqueOrThrow({ where: { id: closedSaleId } });
        const adjustmentsBefore = await prisma.inventoryAdjustment.findMany({
          where: { tankId: id },
        });
        const updated = await patch()
          .send({
            name: 'Z Configured tank',
            capacity: '120.125',
            minimumStock: '6.500',
            isActive: false,
          })
          .expect(200);
        assert.equal(updated.body.name, 'Z Configured tank');
        assert.equal(updated.body.capacityMl, 120_125);
        assert.equal(updated.body.minimumStockMl, 6500);
        assert.equal(updated.body.isActive, false);
        assert.equal(updated.body.openingStockMl, 80_000);
        assert.equal(updated.body.fuelTypeId, fuelId);
        assert.equal(updated.body.theoreticalStockMl, 10_000);
        assert.equal(updated.body.stockIsTheoretical, true);
        assert.equal(updated.body.stockType, 'THEORETICAL');
        await post('/sales', employee)
          .send({
            fuelTypeId: fuelId,
            tankId: id,
            liters: '1',
            shiftId: shift.id,
            paymentMethod: 'CARD',
          })
          .expect(409);
        const reactivated = await patch(owner).send({ isActive: true }).expect(200);
        assert.equal(reactivated.body.isActive, true);
        assert.equal(reactivated.body.capacityMl, 120_125);
        assert.deepEqual(
          await prisma.sale.findUniqueOrThrow({ where: { id: closedSaleId } }),
          saleBefore,
        );
        assert.deepEqual(
          await prisma.inventoryAdjustment.findMany({ where: { tankId: id } }),
          adjustmentsBefore,
        );
        const audits = await prisma.auditLog.findMany({
          where: { entityId: id, action: 'UPDATE_CONFIG' },
          orderBy: { createdAt: 'asc' },
        });
        assert.equal(audits.length, 2);
        assert.equal(JSON.parse(audits[0].previousValues!).capacityMl, 100_000);
        assert.equal(JSON.parse(audits[0].newValues!).capacityMl, 120_125);
      },
    );

    await t.test(
      'expense submission validates configured categories, till rules, and safe attachments',
      async () => {
        const input = {
          category: 'Maintenance',
          description: 'Repair pump hose',
          amount: '25.50',
          paymentMethod: 'CASH',
          paidFromTill: true,
          spentAt: new Date().toISOString(),
          shiftId: shift.id,
        };
        await post('/expenses', employee)
          .send({ ...input, category: 'Unconfigured' })
          .expect(400);
        await post('/expenses', employee)
          .send({ ...input, paymentMethod: 'CARD' })
          .expect(400);
        await post('/expenses', employee)
          .send({ ...input, shiftId: undefined })
          .expect(400);
        await post('/expenses', unassigned).send(input).expect(403);
        await post('/expenses', employee)
          .send({ ...input, receiptImage: 'https://evil.invalid/image.png' })
          .expect(400);
        await post('/expenses', employee)
          .send({ ...input, receiptImage: `/api/uploads/${station.id}--${owner.id}--image.png` })
          .expect(403);
        const expense = await post('/expenses', employee).send(input).expect(201);
        tillExpenseId = expense.body.id;
        assert.equal(expense.body.amountMinor, 2550);
        assert.equal(expense.body.status, 'PENDING');
        await prisma.appSetting.create({
          data: { stationId: station.id, key: 'expenseCategories', value: '["Custom category"]' },
        });
        await post('/expenses', employee)
          .send({ ...input, paidFromTill: false })
          .expect(400);
        const custom = await post('/expenses', employee)
          .send({ ...input, category: 'Custom category', paidFromTill: false })
          .expect(201);
        await post(`/expenses/${custom.body.id}/review`, manager)
          .send({ status: 'REJECTED' })
          .expect(400);
        await post(`/expenses/${custom.body.id}/review`, manager)
          .send({ status: 'REJECTED', reason: 'Missing receipt' })
          .expect(200);
      },
    );

    await t.test(
      'managers cannot self-approve; reviews notify the submitting employee',
      async () => {
        const ownExpense = await post('/expenses', manager)
          .send({
            category: 'Custom category',
            description: 'Manager transport',
            amount: '10',
            paymentMethod: 'CASH',
            paidFromTill: false,
            spentAt: new Date().toISOString(),
          })
          .expect(201);
        await post(`/expenses/${ownExpense.body.id}/review`, manager)
          .send({ status: 'APPROVED' })
          .expect(403);
        await post(`/expenses/${ownExpense.body.id}/review`, employee)
          .send({ status: 'APPROVED' })
          .expect(403);
        await post(`/expenses/${ownExpense.body.id}/review`, owner)
          .send({ status: 'APPROVED' })
          .expect(200);
        await post(`/expenses/${ownExpense.body.id}/review`, owner)
          .send({ status: 'APPROVED' })
          .expect(409);
        assert.ok(
          await prisma.notification.count({
            where: { userId: manager.id, title: 'Expense approved' },
          }),
        );
      },
    );

    await t.test(
      'incident categories, assignment, participant comments, and resolution are enforced',
      async () => {
        const input = {
          category: 'SAFETY',
          title: 'Critical pump leak',
          description: 'Pump isolated pending inspection',
          priority: 'CRITICAL',
          occurredAt: new Date().toISOString(),
          shiftId: shift.id,
        };
        await post('/incidents', employee)
          .send({ ...input, category: 'not-an-enum' })
          .expect(400);
        const incident = await post('/incidents', employee).send(input).expect(201);
        incidentId = incident.body.id;
        assert.equal(incident.body.priority, 'CRITICAL');
        assert.equal(incident.body.isCritical, true);
        assert.equal(incident.body.employeeId, employee.employeeId);
        await post(`/incidents/${incidentId}/comments`, unassigned)
          .send({ comment: 'Not a participant' })
          .expect(403);
        await request(app)
          .patch(`/incidents/${incidentId}`)
          .set('X-Test-User', employee.id)
          .send({ status: 'RESOLVED', resolution: 'Attempted employee review' })
          .expect(403);
        await request(app)
          .patch(`/incidents/${incidentId}`)
          .send({ assignedEmployeeId: outsider.employeeId })
          .expect(404);
        await request(app)
          .patch(`/incidents/${incidentId}`)
          .send({ assignedEmployeeId: unassigned.employeeId, status: 'IN_PROGRESS' })
          .expect(200);
        await post(`/incidents/${incidentId}/comments`, unassigned)
          .send({ comment: 'Inspection in progress' })
          .expect(201);
        await request(app)
          .patch(`/incidents/${incidentId}`)
          .send({ status: 'RESOLVED' })
          .expect(400);
        await request(app)
          .patch(`/incidents/${incidentId}`)
          .send({ status: 'RESOLVED', resolution: 'Pump hose replaced and tested' })
          .expect(200);
        assert.ok(
          await prisma.notification.count({
            where: { userId: employee.id, title: 'Incident updated' },
          }),
        );
      },
    );

    await t.test(
      'lists stay station/employee scoped and never expose password hashes',
      async () => {
        for (const route of ['/sales', '/expenses', '/incidents']) {
          const own = await get(route, employee).expect(200);
          assert.ok(Array.isArray(own.body));
          assert.ok(
            own.body.every(
              (entry: { employeeId: string }) => entry.employeeId === employee.employeeId,
            ),
          );
          assert.ok(!JSON.stringify(own.body).includes('passwordHash'));
          const other = await get(route, outsider).expect(200);
          assert.deepEqual(other.body, []);
        }
        const assignedIncidents = await get('/incidents', unassigned).expect(200);
        assert.equal(assignedIncidents.body.length, 1);
        await get(`/sales?employeeId=${owner.employeeId}`, employee).expect(403);
        await get(`/expenses?employeeId=${owner.employeeId}`, employee).expect(403);
      },
    );

    await t.test(
      'all nested finance identities are minimal without responsePrivacy middleware',
      async () => {
        for (const actor of [employee, manager, owner]) {
          for (const route of ['/sales', '/expenses', '/incidents']) {
            const response = await get(route, actor).expect(200);
            assert.ok(response.body.length > 0);
            for (const row of response.body) {
              assertIdentity(row.employee);
              if (row.assignedEmployee) assertIdentity(row.assignedEmployee);
              for (const comment of row.comments ?? []) assertIdentity(comment.employee);
            }
            assert.ok(!JSON.stringify(response.body).includes('PRIVATE_PERSONNEL_NOTES'));
            assert.ok(!JSON.stringify(response.body).includes('passwordHash'));
          }
        }
        const comment = await post(`/incidents/${incidentId}/comments`, unassigned)
          .send({ comment: 'Identity projection verified' })
          .expect(201);
        assertIdentity(comment.body.employee);
      },
    );

    await t.test(
      'station-local date filters and CSV respect both DST transition day boundaries',
      async () => {
        const zonedStation = await prisma.station.create({
          data: { name: 'New York timezone tests', timezone: 'America/New_York' },
        });
        const zonedEmployee = await makeActor('EMPLOYEE', 'zoned-employee', zonedStation.id);
        const zonedOwner = await makeActor('OWNER', 'zoned-owner', zonedStation.id);
        actors.set(zonedEmployee.id, zonedEmployee);
        actors.set(zonedOwner.id, zonedOwner);
        const fuel = await prisma.fuelType.create({
          data: {
            stationId: zonedStation.id,
            name: 'Zoned fuel',
            currentPriceTenThousandths: 10000,
          },
        });
        const tank = await prisma.fuelTank.create({
          data: {
            stationId: zonedStation.id,
            fuelTypeId: fuel.id,
            name: 'Zoned tank',
            capacityMl: 100_000,
            openingStockMl: 50_000,
            minimumStockMl: 1000,
          },
        });
        const days = [
          {
            day: '2026-03-08',
            start: '2026-03-08T05:00:00.000Z',
            end: '2026-03-09T04:00:00.000Z',
            hours: 23,
          },
          {
            day: '2026-11-01',
            start: '2026-11-01T04:00:00.000Z',
            end: '2026-11-02T05:00:00.000Z',
            hours: 25,
          },
        ];
        for (const day of days) {
          const start = new Date(day.start);
          const end = new Date(day.end);
          assert.equal((end.getTime() - start.getTime()) / 3_600_000, day.hours);
          const times = [new Date(start.getTime() - 1), start, new Date(end.getTime() - 1), end];
          const historical = await prisma.shift.create({
            data: {
              stationId: zonedStation.id,
              name: `DST fixture ${day.day}`,
              status: 'COMPLETED',
              startsAt: new Date(start.getTime() - 3_600_000),
              endsAt: new Date(end.getTime() + 3_600_000),
              openedAt: new Date(start.getTime() - 3_600_000),
              closedAt: new Date(end.getTime() + 3_600_000),
              assignments: { create: { employeeId: zonedEmployee.employeeId! } },
            },
          });
          const ids: Record<'sales' | 'expenses' | 'incidents', string[]> = {
            sales: [],
            expenses: [],
            incidents: [],
          };
          for (const [index, time] of times.entries()) {
            const sale = await prisma.sale.create({
              data: {
                reference: `TZ-${zonedStation.id}-${day.day}-${index}`,
                employeeId: zonedEmployee.employeeId!,
                shiftId: historical.id,
                fuelTypeId: fuel.id,
                tankId: tank.id,
                volumeMl: 1000,
                unitPriceTenThousandths: 10000,
                totalMinor: 100,
                paymentMethod: 'CARD',
                occurredAt: time,
              },
            });
            const expense = await prisma.expense.create({
              data: {
                stationId: zonedStation.id,
                employeeId: zonedEmployee.employeeId!,
                shiftId: historical.id,
                category: 'Other',
                description: `Timezone expense ${index}`,
                amountMinor: 100,
                paymentMethod: 'CARD',
                spentAt: time,
              },
            });
            const incident = await prisma.incident.create({
              data: {
                stationId: zonedStation.id,
                employeeId: zonedEmployee.employeeId!,
                shiftId: historical.id,
                category: 'Safety issue',
                title: `Timezone incident ${index}`,
                description: 'Timezone boundary fixture',
                priority: 'LOW',
                occurredAt: time,
              },
            });
            ids.sales.push(sale.id);
            ids.expenses.push(expense.id);
            ids.incidents.push(incident.id);
          }
          for (const route of ['sales', 'expenses', 'incidents'] as const) {
            const expected = ids[route].slice(1, 3).sort();
            const local = await get(
              `/${route}?from=${day.day}&to=${day.day}`,
              zonedEmployee,
            ).expect(200);
            assert.deepEqual(
              local.body.map((row: { id: string }) => row.id).sort(),
              expected,
              `${route} local ${day.day}`,
            );
            const utc = await get(
              `/${route}?from=${encodeURIComponent(day.start)}&to=${encodeURIComponent(day.end)}`,
              zonedEmployee,
            ).expect(200);
            assert.deepEqual(
              utc.body.map((row: { id: string }) => row.id).sort(),
              expected,
              `${route} UTC ${day.day}`,
            );
          }
          const csv = await get(`/sales/export?from=${day.day}&to=${day.day}`, zonedOwner).expect(
            200,
          );
          assert.equal(csv.text.trim().split('\r\n').length, 3, `CSV local ${day.day}`);
        }
      },
    );

    await t.test(
      'date filters reject non-string, impossible, reversed, and timezone-less values',
      async () => {
        const invalidQueries = [
          'from=not-a-date',
          'from=2026-02-30',
          'to=2026-02-30',
          'from=2026-03-08T12%3A00%3A00',
          'from=2026-03-08T24%3A00%3A00Z',
          'from=2026-03-08&from=2026-03-09',
          'from=2026-03-09&to=2026-03-08',
        ];
        for (const route of ['/sales', '/expenses', '/incidents']) {
          for (const query of invalidQueries) await get(`${route}?${query}`, owner).expect(400);
        }
      },
    );

    await t.test(
      'missing own uploads are rejected; real uploads work for expense and incident attachments',
      async () => {
        const missingPath = `/api/uploads/${station.id}--${employee.id}--missing.png`;
        const expense = {
          category: 'Custom category',
          description: 'Attachment validation',
          amount: '1.00',
          paymentMethod: 'CARD',
          paidFromTill: false,
          spentAt: new Date().toISOString(),
        };
        const incident = {
          category: 'Equipment malfunction',
          title: 'Attachment fixture',
          description: 'Check secure upload existence',
          priority: 'LOW',
          occurredAt: new Date().toISOString(),
        };
        await post('/expenses', employee)
          .send({ ...expense, receiptImage: missingPath })
          .expect(400);
        await post('/incidents', employee)
          .send({ ...incident, image: missingPath })
          .expect(400);
        const uploaded = await post('/uploads', employee)
          .send({
            dataUrl:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=',
          })
          .expect(201);
        uploadedFiles.push(path.join(serverRoot, 'uploads', path.basename(uploaded.body.path)));
        await post('/expenses', employee)
          .send({ ...expense, receiptImage: uploaded.body.path })
          .expect(201);
        await post('/incidents', employee)
          .send({ ...incident, image: uploaded.body.path })
          .expect(201);
        await post('/expenses', manager)
          .send({ ...expense, receiptImage: uploaded.body.path })
          .expect(403);
        await unlink(uploadedFiles[uploadedFiles.length - 1]);
        await post('/expenses', employee)
          .send({ ...expense, receiptImage: uploaded.body.path })
          .expect(400);
      },
    );

    await t.test(
      'till approvals and cash reversals never spend unavailable cash or partially write',
      async () => {
        const { cashBalance } = await import('../../utils/cash.js');
        const cashShift = await prisma.shift.create({
          data: {
            stationId: station.id,
            name: 'Cash safety test shift',
            startsAt: at(-120),
            endsAt: at(120),
            openedAt: at(-60),
            status: 'ACTIVE',
            openingCashMinor: 1000,
            assignments: {
              create: [owner, manager, employee].map((actor) => ({
                employeeId: actor.employeeId!,
              })),
            },
          },
        });
        const claim = await post('/expenses', employee)
          .send({
            category: 'Custom category',
            description: 'Cash reserve check',
            amount: '10.01',
            paymentMethod: 'CASH',
            paidFromTill: true,
            shiftId: cashShift.id,
            spentAt: new Date().toISOString(),
          })
          .expect(201);
        const auditsBefore = await prisma.auditLog.count({ where: { stationId: station.id } });
        const notificationsBefore = await prisma.notification.count({
          where: { user: { stationId: station.id } },
        });
        const denied = await post(`/expenses/${claim.body.id}/review`, manager)
          .send({ status: 'APPROVED' })
          .expect(409);
        assert.match(denied.body.message, /insufficient available cash/i);
        assert.equal(
          (await prisma.expense.findUniqueOrThrow({ where: { id: claim.body.id } })).status,
          'PENDING',
        );
        assert.equal(
          await prisma.expenseApproval.count({ where: { expenseId: claim.body.id } }),
          0,
        );
        assert.equal(
          await prisma.auditLog.count({ where: { stationId: station.id } }),
          auditsBefore,
        );
        assert.equal(
          await prisma.notification.count({ where: { user: { stationId: station.id } } }),
          notificationsBefore,
        );
        const exact = await post('/expenses', employee)
          .send({
            category: 'Custom category',
            description: 'Exact cash spend',
            amount: '10.00',
            paymentMethod: 'CASH',
            paidFromTill: true,
            shiftId: cashShift.id,
            spentAt: new Date().toISOString(),
          })
          .expect(201);
        await post(`/expenses/${exact.body.id}/review`, manager)
          .send({ status: 'APPROVED' })
          .expect(200);
        assert.equal(await cashBalance(prisma, cashShift.id), 0);
        const original = await post('/sales', employee)
          .send({
            fuelTypeId: fuelId,
            tankId: mainTankId,
            liters: '1',
            shiftId: cashShift.id,
            paymentMethod: 'CASH',
          })
          .expect(201);
        await prisma.cashMovement.create({
          data: {
            shiftId: cashShift.id,
            amountMinor: original.body.totalMinor,
            reason: 'Cash deposited outside till',
            recordedById: manager.id,
          },
        });
        const auditCount = await prisma.auditLog.count({ where: { stationId: station.id } });
        const notificationCount = await prisma.notification.count({
          where: { user: { stationId: station.id } },
        });
        const reversal = await post(`/sales/${original.body.id}/reverse`, manager)
          .send({ reason: 'Cash already withdrawn' })
          .expect(409);
        assert.match(reversal.body.message, /insufficient available cash/i);
        assert.equal(await prisma.saleReversal.count({ where: { saleId: original.body.id } }), 0);
        assert.equal(await prisma.auditLog.count({ where: { stationId: station.id } }), auditCount);
        assert.equal(
          await prisma.notification.count({ where: { user: { stationId: station.id } } }),
          notificationCount,
        );
        const card = await post('/sales', employee)
          .send({
            fuelTypeId: fuelId,
            tankId: mainTankId,
            liters: '1',
            shiftId: cashShift.id,
            paymentMethod: 'CARD',
          })
          .expect(201);
        await post(`/sales/${card.body.id}/reverse`, manager)
          .send({ reason: 'Card sale cancellation' })
          .expect(200);
        assert.equal(await cashBalance(prisma, cashShift.id), 0);
        const replenishment = await post('/sales', employee)
          .send({
            fuelTypeId: fuelId,
            tankId: mainTankId,
            liters: '1',
            shiftId: cashShift.id,
            paymentMethod: 'CASH',
          })
          .expect(201);
        assert.equal(replenishment.body.totalMinor, original.body.totalMinor);
        await post(`/sales/${original.body.id}/reverse`, manager)
          .send({ reason: 'Cash is available from later sale' })
          .expect(200);
        assert.equal(await cashBalance(prisma, cashShift.id), 0);
      },
    );

    await t.test('CSV export is manager-only and neutralizes spreadsheet injection', async () => {
      await get('/sales/export', employee).expect(403);
      const csv = await get('/sales/export', manager)
        .expect(200)
        .expect('Content-Type', /text\/csv/);
      assert.ok(csv.text.includes("'=HYPERLINK"));
      assert.ok(csv.text.includes('REVERSED'));
      for (const input of ['=1+1', '+cmd', '-cmd', '@SUM(A1)', '  =1+1', '\t=1+1', '\r=1+1']) {
        assert.ok(csvCell(input).startsWith('"\''));
      }
      assert.equal(csvCell('safe,"quoted"'), '"safe,""quoted"""');
    });

    await t.test('closed shifts reject reversal, new sales, and late till approval', async () => {
      await prisma.shift.update({
        where: { id: shift.id },
        data: { status: 'COMPLETED', closedAt: new Date() },
      });
      await post(`/sales/${closedSaleId}/reverse`, manager)
        .send({ reason: 'After-close correction' })
        .expect(409);
      await post('/sales', employee)
        .send({ fuelTypeId: fuelId, liters: '1', shiftId: shift.id, paymentMethod: 'CASH' })
        .expect(409);
      await post(`/expenses/${tillExpenseId}/review`, manager)
        .send({ status: 'APPROVED' })
        .expect(409);
      await post(`/expenses/${tillExpenseId}/review`, manager)
        .send({ status: 'REJECTED', reason: 'Shift closed without approval' })
        .expect(200);
    });

    await t.test(
      'standalone sales and reversals remain private across stations without any shift',
      async () => {
        const tank = await post('/inventory/tanks')
          .send({
            name: 'Independent tank',
            fuelTypeId: fuelId,
            capacity: '10',
            openingStock: '5',
            minimumStock: '1',
          })
          .expect(201);
        assert.equal(
          await prisma.attendance.count({ where: { employeeId: unassigned.employeeId! } }),
          0,
        );
        assert.equal(
          await prisma.shiftAssignment.count({ where: { employeeId: unassigned.employeeId! } }),
          0,
        );
        const input = {
          fuelTypeId: fuelId,
          tankId: tank.body.id,
          liters: '0.123',
          paymentMethod: 'CASH',
        };
        await post('/sales', outsider).send(input).expect(404);
        const sale = await post('/sales', unassigned).send(input).expect(201);
        assert.equal(sale.body.shiftId, null);
        assert.equal(sale.body.shift, null);
        assert.equal(sale.body.employeeId, unassigned.employeeId);
        await post(`/sales/${sale.body.id}/reverse`, outsider)
          .send({ reason: 'Foreign correction' })
          .expect(404);
        assert.deepEqual((await get('/sales', outsider).expect(200)).body, []);
        assert.ok(
          !(await get('/sales/export', outsider).expect(200)).text.includes(sale.body.reference),
        );
        assert.deepEqual(
          (await get(`/search?q=${sale.body.reference}`, outsider).expect(200)).body,
          [],
        );
        assert.ok(
          (await get(`/search?q=${sale.body.reference}`, unassigned).expect(200)).body.some(
            (row: { label: string }) => row.label === sale.body.reference,
          ),
        );
        assert.ok(
          (await get('/sales/export', manager).expect(200)).text.includes(sale.body.reference),
        );
        const reversed = await post(`/sales/${sale.body.id}/reverse`, owner)
          .send({ reason: 'Independent correction' })
          .expect(200);
        assert.equal(reversed.body.reversal.refundFromShiftId, null);
        assert.equal(
          await prisma.shiftAssignment.count({ where: { employeeId: unassigned.employeeId! } }),
          0,
        );
      },
    );

    await t.test(
      'archive retirement is station-scoped, manager-authorized and cannot alter closed snapshots',
      async () => {
        const beforeShift = await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } });
        const closed = await prisma.handover.create({
          data: {
            shiftId: shift.id,
            outgoingEmployeeId: employee.employeeId!,
            incomingEmployeeId: unassigned.employeeId!,
            cashMinor: 1000,
            notes: 'Old pending archive entry',
          },
        });
        const auditsBefore = await prisma.auditLog.count({ where: { action: 'HANDOVER_RETIRE' } });
        await post(`/handovers/${closed.id}/retire`, outsider)
          .send({ reason: 'Foreign archive' })
          .expect(404);
        await post(`/handovers/${closed.id}/retire`, employee)
          .send({ reason: 'Not management' })
          .expect(403);
        await post(`/handovers/${closed.id}/retire`, owner)
          .send({ reason: 'Cannot change a closed financial record' })
          .expect(409);
        assert.deepEqual(
          await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } }),
          beforeShift,
        );
        assert.equal(
          (await prisma.handover.findUniqueOrThrow({ where: { id: closed.id } })).status,
          'PENDING',
        );
        for (const status of ['ACCEPTED', 'COMPLETED'] as const) {
          const finalized = await prisma.handover.create({
            data: {
              shiftId: shift.id,
              outgoingEmployeeId: employee.employeeId!,
              incomingEmployeeId: unassigned.employeeId!,
              cashMinor: 1000,
              notes: 'Finalized historical handoff',
              status,
            },
          });
          await post(`/handovers/${finalized.id}/retire`, owner)
            .send({ reason: 'Must not alter finalized records' })
            .expect(409);
          assert.deepEqual(
            await prisma.handover.findUniqueOrThrow({ where: { id: finalized.id } }),
            finalized,
          );
        }
        assert.equal(
          await prisma.auditLog.count({ where: { action: 'HANDOVER_RETIRE' } }),
          auditsBefore,
        );
        const pendingShift = await prisma.shift.create({
          data: {
            stationId: station.id,
            name: 'Archived pending shift',
            startsAt: at(-120),
            endsAt: at(120),
            openedAt: at(-60),
            status: 'HANDOVER_PENDING',
            openingCashMinor: 1000,
          },
        });
        const pending = await prisma.handover.create({
          data: {
            shiftId: pendingShift.id,
            outgoingEmployeeId: employee.employeeId!,
            incomingEmployeeId: unassigned.employeeId!,
            cashMinor: 1000,
            notes: 'Retire a superseded handoff',
          },
        });
        const retired = await post(`/handovers/${pending.id}/retire`, manager)
          .send({ reason: 'Retired after attendance-only transition' })
          .expect(200);
        assert.equal(retired.body.status, 'REJECTED');
        assert.equal(retired.body.shift.status, 'ACTIVE');
        assert.equal(retired.body.cashMinor, 1000);
        assert.deepEqual(retired.body.confirmations, []);
        const afterShift = await prisma.shift.findUniqueOrThrow({ where: { id: pendingShift.id } });
        assert.equal(afterShift.status, 'ACTIVE');
        assert.equal(afterShift.openingCashMinor, 1000);
        assert.equal(afterShift.expectedCashMinor, null);
        assert.equal(
          await prisma.handoverConfirmation.count({ where: { handoverId: pending.id } }),
          0,
        );
      },
    );

    await t.test(
      'mutations leave durable audits and manager alerts in the same database',
      async () => {
        const actions = await prisma.auditLog.findMany({
          where: { stationId: station.id },
          select: { action: true, entityType: true, previousValues: true, newValues: true },
        });
        for (const action of [
          'PRICE_CHANGE',
          'REVERSE',
          'DELIVERY',
          'MEASUREMENT',
          'ADJUSTMENT',
          'APPROVE',
          'REJECT',
          'COMMENT',
        ]) {
          assert.ok(
            actions.some((entry) => entry.action === action),
            `Missing audit: ${action}`,
          );
        }
        assert.ok(!JSON.stringify(actions).includes('NEVER_EXPOSE_THIS_HASH'));
        assert.ok(
          await prisma.notification.count({
            where: { userId: manager.id, title: 'CRITICAL incident reported' },
          }),
        );
      },
    );
  } finally {
    await prisma.$disconnect();
    for (const file of uploadedFiles) await rm(file, { force: true });
    if (priorUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = priorUrl;
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
