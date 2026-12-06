import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { money, liters, saleTotal } from '../src/utils/precision.js';

const owner = request.agent(app);
const employee = request.agent(app);
const second = request.agent(app);
const third = request.agent(app);
const manager = request.agent(app);
const headers = { 'X-GSMS-Request': '1' };
const now = () => new Date().toISOString();
const later = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
let managerEmployeeId: string;

async function loginAndChange(
  agent: ReturnType<typeof request.agent>,
  login: string,
  password: string,
  newPassword: string,
) {
  const signed = await agent
    .post('/api/auth/login')
    .set(headers)
    .send({ login, password, remember: false });
  expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  const changed = await agent
    .post('/api/auth/change-password')
    .set(headers)
    .send({ currentPassword: password, newPassword });
  expect(changed.status, JSON.stringify(changed.body)).toBe(200);
}

beforeAll(async () => {
  await loginAndChange(owner, 'admin', 'Admin123!', 'OwnerTesting123!');
  await loginAndChange(employee, 'employee001', 'Employee123!', 'EmployeeTesting123!');
  await loginAndChange(second, 'employee002', 'Employee123!', 'EmployeeTesting123!');
  await loginAndChange(third, 'employee003', 'Employee123!', 'EmployeeTesting123!');
  const created = await owner.post('/api/employees').set(headers).send({
    fullName: 'Test Manager',
    username: 'manager',
    password: 'ManagerTesting123!',
    employeeCode: 'MGR-001',
    role: 'MANAGER',
    position: 'Operations manager',
    startDate: now(),
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  managerEmployeeId = created.body.id;
  await loginAndChange(manager, 'manager', 'ManagerTesting123!', 'ManagerChanged123!');
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe('Authentication and authorization', { concurrent: false }, () => {
  it('rejects bad credentials and unauthenticated access', async () => {
    expect(
      (
        await request(app)
          .post('/api/auth/login')
          .set(headers)
          .send({ login: 'admin', password: 'wrong' })
      ).status,
    ).toBe(401);
    expect((await request(app).get('/api/dashboard')).status).toBe(401);
  });
  it('forces default-password change before business access', async () => {
    const user = await prisma.user.create({
      data: {
        stationId: 'station-demo',
        username: 'forced-user',
        fullName: 'Temporary User',
        passwordHash: (await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } }))
          .passwordHash,
        role: 'EMPLOYEE',
        mustChangePassword: true,
      },
    });
    const temporary = request.agent(app);
    await temporary
      .post('/api/auth/login')
      .set(headers)
      .send({ login: 'forced-user', password: 'OwnerTesting123!' })
      .expect(200);
    expect((await temporary.get('/api/sales')).status).toBe(403);
    expect(user.mustChangePassword).toBe(true);
  });
  it('enforces employee privacy and owner-only administration server-side', async () => {
    for (const path of [
      '/api/dashboard',
      '/api/employees',
      '/api/settings',
      '/api/audit',
      '/api/reports',
    ])
      expect((await employee.get(path)).status, path).toBe(403);
    const ownSales = await employee.get('/api/sales').expect(200);
    expect(
      ownSales.body.every((s: { employeeId: string }) => s.employeeId === 'employee-001'),
    ).toBe(true);
    expect(
      (await employee.patch('/api/employees/employee-002').set(headers).send({ phone: '123' }))
        .status,
    ).toBe(403);
    expect(
      (await manager.patch('/api/employees/employee-owner').set(headers).send({ role: 'EMPLOYEE' }))
        .status,
    ).toBe(403);
    expect(
      (
        await manager.post('/api/employees').set(headers).send({
          fullName: 'Bad Owner',
          username: 'bad-owner',
          password: 'InvalidOwner123!',
          employeeCode: 'BAD-1',
          role: 'OWNER',
          position: 'Owner',
          startDate: now(),
        })
      ).status,
    ).toBe(403);
    expect(
      (await manager.patch('/api/fuel-types/fuel-diesel').set(headers).send({ price: '1.00' }))
        .status,
    ).toBe(403);
  });
  it('does not disclose co-worker private profile data through nested operational records', async () => {
    const shifts = await employee.get('/api/shifts').expect(200);
    const current = shifts.body.find((s: { id: string }) => s.id === 'shift-current');
    const coworker = current.assignments.find(
      (a: { employeeId: string }) => a.employeeId === 'employee-002',
    ).employee;
    expect(coworker.phone).toBeUndefined();
    expect(coworker.notes).toBeUndefined();
    expect(coworker.user.email).toBeUndefined();
    expect(coworker.user.username).toBeUndefined();
    expect(coworker.user.fullName).toBe('Sara El Idrissi');
  });
  it('counts all pending till claims while restricting employee summaries to their own expenses', async () => {
    const otherEmployeeSummary = await second.get('/api/shifts/shift-current/summary').expect(200);
    expect(otherEmployeeSummary.body.pendingExpenseCount).toBe(1);
    expect(otherEmployeeSummary.body.pendingExpenses).toEqual([]);
    expect(JSON.stringify(otherEmployeeSummary.body)).not.toContain('expense-pending-1');
    expect(JSON.stringify(otherEmployeeSummary.body)).not.toContain(
      'Forecourt cleaning products and microfiber cloths',
    );
    const ownSummary = await employee.get('/api/shifts/shift-current/summary').expect(200);
    expect(ownSummary.body.pendingExpenseCount).toBe(1);
    expect(ownSummary.body.pendingExpenses).toHaveLength(1);
    expect(ownSummary.body.pendingExpenses[0].id).toBe('expense-pending-1');
    for (const administrator of [owner, manager]) {
      const summary = await administrator.get('/api/shifts/shift-current/summary').expect(200);
      expect(summary.body.pendingExpenseCount).toBe(1);
      expect(summary.body.pendingExpenses).toHaveLength(1);
      expect(summary.body.pendingExpenses[0]).toMatchObject({
        id: 'expense-pending-1',
        employeeId: 'employee-001',
        description: 'Forecourt cleaning products and microfiber cloths',
        amountMinor: 18500,
      });
    }
  });
  it('rejects writes without request verification and foreign origins', async () => {
    expect((await owner.post('/api/attendance/clock-in').send({})).status).toBe(403);
    expect(
      (
        await owner
          .post('/api/attendance/clock-in')
          .set(headers)
          .set('Origin', 'https://malicious.example')
          .send({})
      ).status,
    ).toBe(403);
  });
  it('rejects unrecognized hostnames instead of exposing the local server to DNS rebinding', async () => {
    expect((await request(app).get('/api/health').set('Host', 'attacker.example')).status).toBe(
      403,
    );
  });
  it('invalidates sessions on deactivation and administrative password reset', async () => {
    const created = await owner
      .post('/api/employees')
      .set(headers)
      .send({
        fullName: 'Session Security Test',
        username: 'session-test',
        password: 'SessionTesting123!',
        employeeCode: 'SEC-001',
        role: 'EMPLOYEE',
        position: 'Test attendant',
        startDate: now(),
      })
      .expect(201);
    const actor = request.agent(app);
    await loginAndChange(actor, 'session-test', 'SessionTesting123!', 'SessionChanged123!');
    await owner
      .patch(`/api/employees/${created.body.id}`)
      .set(headers)
      .send({ isActive: false })
      .expect(200);
    expect((await actor.get('/api/auth/me')).status).toBe(401);
    expect(
      (
        await actor
          .post('/api/auth/login')
          .set(headers)
          .send({ login: 'session-test', password: 'SessionChanged123!' })
      ).status,
    ).toBe(401);
    await owner
      .patch(`/api/employees/${created.body.id}`)
      .set(headers)
      .send({ isActive: true })
      .expect(200);
    await actor
      .post('/api/auth/login')
      .set(headers)
      .send({ login: 'session-test', password: 'SessionChanged123!' })
      .expect(200);
    await owner
      .post(`/api/employees/${created.body.id}/reset-password`)
      .set(headers)
      .send({ password: 'SessionReset123!' })
      .expect(200);
    expect((await actor.get('/api/auth/me')).status).toBe(401);
    const temporary = await actor
      .post('/api/auth/login')
      .set(headers)
      .send({ login: 'session-test', password: 'SessionReset123!' })
      .expect(200);
    expect(temporary.body.mustChangePassword).toBe(true);
  });
  it('blocks incoming-employee deactivation until their pending handover is accepted or rejected', async () => {
    async function participant(name: string) {
      const username = `handover-guard-${name}`;
      const created = await owner
        .post('/api/employees')
        .set(headers)
        .send({
          fullName: `Handover guard ${name}`,
          username,
          password: 'HandoverGuard123!',
          employeeCode: `HANDOVER-GUARD-${name}`,
          role: 'EMPLOYEE',
          position: 'Test attendant',
          startDate: now(),
        })
        .expect(201);
      const agent = request.agent(app);
      await loginAndChange(agent, username, 'HandoverGuard123!', 'HandoverChanged123!');
      return { id: String(created.body.id), username, agent };
    }
    const outgoing = await participant('outgoing');
    const incoming = await participant('incoming');
    for (const accepted of [false, true]) {
      const administrator = accepted ? manager : owner;
      const scheduled = await owner
        .post('/api/shifts')
        .set(headers)
        .send({
          name: `Handover deactivation guard (${accepted ? 'accept' : 'reject'})`,
          startsAt: later(-0.25),
          endsAt: later(3),
          employeeIds: [outgoing.id, incoming.id],
        })
        .expect(201);
      const id = scheduled.body.id;
      await outgoing.agent
        .post(`/api/shifts/${id}/open`)
        .set(headers)
        .send({ openingCash: '0' })
        .expect(200);
      const pending = await outgoing.agent
        .post('/api/handovers')
        .set(headers)
        .send({
          shiftId: id,
          incomingEmployeeId: incoming.id,
          cash: '0',
          notes: 'Count the till before accepting responsibility.',
        })
        .expect(201);
      const before = await prisma.employee.findUniqueOrThrow({
        where: { id: incoming.id },
        include: { user: true },
      });
      const beforeLogs = await prisma.auditLog.count({ where: { entityId: incoming.id } });
      const blocked = await administrator
        .patch(`/api/employees/${incoming.id}`)
        .set(headers)
        .send({ isActive: false, phone: 'MUST_NOT_BE_PERSISTED' })
        .expect(409);
      expect(blocked.body.message).toContain('pending incoming handovers');
      expect(
        await prisma.employee.findUniqueOrThrow({
          where: { id: incoming.id },
          include: { user: true },
        }),
      ).toEqual(before);
      expect(await prisma.auditLog.count({ where: { entityId: incoming.id } })).toBe(beforeLogs);
      await incoming.agent.get('/api/auth/me').expect(200);
      const confirmed = await incoming.agent
        .post(`/api/handovers/${pending.body.id}/confirm`)
        .set(headers)
        .send({ accepted, cash: '0', notes: accepted ? 'Count accepted.' : 'Please recount.' })
        .expect(200);
      expect(confirmed.body.status).toBe(accepted ? 'ACCEPTED' : 'REJECTED');
      await administrator
        .patch(`/api/employees/${incoming.id}`)
        .set(headers)
        .send({ isActive: false })
        .expect(200);
      await incoming.agent.get('/api/auth/me').expect(401);
      await outgoing.agent
        .post(`/api/shifts/${id}/close`)
        .set(headers)
        .send({ actualCash: '0', confirm: true })
        .expect(200);
      if (!accepted) {
        await owner
          .patch(`/api/employees/${incoming.id}`)
          .set(headers)
          .send({ isActive: true })
          .expect(200);
        await incoming.agent
          .post('/api/auth/login')
          .set(headers)
          .send({ login: incoming.username, password: 'HandoverChanged123!' })
          .expect(200);
      }
    }
  });
  it('expires persisted sessions', async () => {
    const agent = request.agent(app);
    await agent
      .post('/api/auth/login')
      .set(headers)
      .send({ login: 'employee003', password: 'EmployeeTesting123!' })
      .expect(200);
    const rows = await prisma.session.findMany();
    for (const row of rows.filter((r) => JSON.parse(r.data).userId === 'user-003'))
      await prisma.session.update({
        where: { id: row.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    await third
      .post('/api/auth/login')
      .set(headers)
      .send({ login: 'employee003', password: 'EmployeeTesting123!' })
      .expect(200);
  });
});

describe('Attendance', { concurrent: false }, () => {
  it('prevents duplicate clock-ins and unstarted clock-outs', async () => {
    expect([400, 409]).toContain(
      (
        await employee
          .post('/api/attendance/clock-in')
          .set(headers)
          .send({ shiftId: 'shift-current' })
      ).status,
    );
    await employee.post('/api/attendance/clock-out').set(headers).send({}).expect(200);
    expect([400, 409]).toContain(
      (await employee.post('/api/attendance/clock-out').set(headers).send({})).status,
    );
  });
  it('clocks in, tracks breaks, and clocks out exactly once', async () => {
    const clocked = await employee
      .post('/api/attendance/clock-in')
      .set(headers)
      .send({ shiftId: 'shift-current' });
    expect([200, 201], JSON.stringify(clocked.body)).toContain(clocked.status);
    const start = await employee.post('/api/attendance/break/start').set(headers).send({});
    expect([200, 201], JSON.stringify(start.body)).toContain(start.status);
    expect([400, 409]).toContain(
      (await employee.post('/api/attendance/break/start').set(headers).send({})).status,
    );
    await employee.post('/api/attendance/break/end').set(headers).send({}).expect(200);
    expect([400, 409]).toContain(
      (await employee.post('/api/attendance/break/end').set(headers).send({})).status,
    );
    await employee.post('/api/attendance/clock-out').set(headers).send({}).expect(200);
    await employee.post('/api/attendance/clock-in').set(headers).send({ shiftId: 'shift-current' });
  });
  it('restricts attendance corrections and audits authorized changes', async () => {
    const record = await prisma.attendance.findFirstOrThrow({
      where: { employeeId: 'employee-001', clockOut: { not: null } },
      orderBy: { clockIn: 'asc' },
    });
    const input = {
      clockIn: record.clockIn.toISOString(),
      clockOut: record.clockOut!.toISOString(),
      reason: 'Corrected timestamp after reviewing station log.',
    };
    expect(
      (await employee.patch(`/api/attendance/${record.id}`).set(headers).send(input)).status,
    ).toBe(403);
    await owner.patch(`/api/attendance/${record.id}`).set(headers).send(input).expect(200);
    expect(await prisma.auditLog.count({ where: { entityId: record.id } })).toBeGreaterThan(0);
  });
  it('submits and reviews an absence request', async () => {
    const created = await employee
      .post('/api/attendance/requests')
      .set(headers)
      .send({
        type: 'ABSENCE',
        startsAt: later(240),
        endsAt: later(264),
        reason: 'Medical appointment.',
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(
      (
        await employee
          .patch(`/api/attendance/requests/${created.body.id}`)
          .set(headers)
          .send({ status: 'APPROVED' })
      ).status,
    ).toBe(403);
    await manager
      .patch(`/api/attendance/requests/${created.body.id}`)
      .set(headers)
      .send({ status: 'APPROVED', reviewNote: 'Approved.' })
      .expect(200);
  });
});

describe('Sales and precision', { concurrent: false }, () => {
  let saleId: string;
  let originalPrice: number;
  it('calculates decimal-safe totals and records historical prices', async () => {
    expect(money('0.29')).toBe(29);
    expect(liters('12.345')).toBe(12345);
    expect(() => liters('1.0001')).toThrow();
    const preview = await employee
      .post('/api/sales/preview')
      .set(headers)
      .send({ fuelTypeId: 'fuel-diesel', liters: '12.345' })
      .expect(200);
    originalPrice = preview.body.unitPriceTenThousandths;
    expect(preview.body.totalMinor).toBe(saleTotal(12345, originalPrice));
    const sale = await employee.post('/api/sales').set(headers).send({
      fuelTypeId: 'fuel-diesel',
      liters: '12.345',
      shiftId: 'shift-current',
      paymentMethod: 'CASH',
      expectedPriceTenThousandths: originalPrice,
      notes: 'Integration sale',
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    saleId = sale.body.id;
    expect(sale.body.totalMinor).toBe(preview.body.totalMinor);
    await owner
      .patch('/api/fuel-types/fuel-diesel')
      .set(headers)
      .send({ price: '12.99' })
      .expect(200);
    expect(
      (await prisma.sale.findUniqueOrThrow({ where: { id: saleId } })).unitPriceTenThousandths,
    ).toBe(originalPrice);
    expect(
      (
        await employee.post('/api/sales').set(headers).send({
          fuelTypeId: 'fuel-diesel',
          liters: '1',
          shiftId: 'shift-current',
          paymentMethod: 'CASH',
          expectedPriceTenThousandths: originalPrice,
        })
      ).status,
    ).toBe(409);
    await owner
      .patch('/api/fuel-types/fuel-diesel')
      .set(headers)
      .send({ price: '12.49' })
      .expect(200);
  });
  it('rejects invalid quantities, completed and unauthorized shifts', async () => {
    for (const amount of ['0', '-1', 'abc', '0.0001'])
      expect(
        (
          await employee.post('/api/sales').set(headers).send({
            fuelTypeId: 'fuel-diesel',
            liters: amount,
            shiftId: 'shift-current',
            paymentMethod: 'CASH',
          })
        ).status,
      ).toBe(400);
    expect([400, 403, 409]).toContain(
      (
        await third.post('/api/sales').set(headers).send({
          fuelTypeId: 'fuel-diesel',
          liters: '2',
          shiftId: 'shift-current',
          paymentMethod: 'CARD',
        })
      ).status,
    );
    expect([400, 403, 409]).toContain(
      (
        await employee.post('/api/sales').set(headers).send({
          fuelTypeId: 'fuel-diesel',
          liters: '2',
          shiftId: 'shift-1-0',
          paymentMethod: 'CARD',
        })
      ).status,
    );
  });
  it('reverses rather than deletes and requires an audit reason', async () => {
    expect(
      (await employee.post(`/api/sales/${saleId}/reverse`).set(headers).send({ reason: 'Mistake' }))
        .status,
    ).toBe(403);
    expect(
      (await owner.post(`/api/sales/${saleId}/reverse`).set(headers).send({ reason: '' })).status,
    ).toBe(400);
    const reversed = await owner
      .post(`/api/sales/${saleId}/reverse`)
      .set(headers)
      .send({ reason: 'Incorrect manual entry; fully refunded.' });
    expect([200, 201], JSON.stringify(reversed.body)).toContain(reversed.status);
    expect([400, 409]).toContain(
      (
        await owner
          .post(`/api/sales/${saleId}/reverse`)
          .set(headers)
          .send({ reason: 'Duplicate reversal' })
      ).status,
    );
    expect(await prisma.sale.count({ where: { id: saleId } })).toBe(1);
    expect(await prisma.saleReversal.count({ where: { saleId } })).toBe(1);
  });
  it('database guards prevent finalized transaction and audit mutation', async () => {
    await expect(
      prisma.sale.update({ where: { id: saleId }, data: { totalMinor: 1 } }),
    ).rejects.toThrow();
    const log = await prisma.auditLog.findFirstOrThrow();
    await expect(prisma.auditLog.delete({ where: { id: log.id } })).rejects.toThrow();
  });
});

describe('Inventory', { concurrent: false }, () => {
  let tankId: string;
  it('creates tanks and records deliveries with theoretical stock', async () => {
    const tank = await owner.post('/api/inventory/tanks').set(headers).send({
      name: 'Integration test tank',
      fuelTypeId: 'fuel-diesel',
      capacity: '1000',
      openingStock: '200',
      minimumStock: '100',
    });
    expect(tank.status, JSON.stringify(tank.body)).toBe(201);
    tankId = tank.body.id;
    const delivery = await manager.post('/api/inventory/deliveries').set(headers).send({
      tankId,
      supplier: 'Test Supplier',
      liters: '100',
      cost: '1000.00',
      deliveredAt: now(),
    });
    expect(delivery.status, JSON.stringify(delivery.body)).toBe(201);
    const tanks = await owner.get('/api/inventory').expect(200);
    expect(tanks.body.find((t: { id: string }) => t.id === tankId).theoreticalStockMl).toBe(300000);
    expect([400, 409]).toContain(
      (
        await owner
          .post('/api/inventory/deliveries')
          .set(headers)
          .send({ tankId, supplier: 'Overflow', liters: '900', cost: '1000', deliveredAt: now() })
      ).status,
    );
  });
  it('requires explained adjustments and calculates measurement discrepancies', async () => {
    expect(
      (
        await owner
          .post('/api/inventory/adjustments')
          .set(headers)
          .send({ tankId, liters: '-10', reason: '' })
      ).status,
    ).toBe(400);
    await owner
      .post('/api/inventory/adjustments')
      .set(headers)
      .send({ tankId, liters: '-10', reason: 'Verified evaporation adjustment.' })
      .expect(201);
    const measured = await owner
      .post('/api/inventory/measurements')
      .set(headers)
      .send({ tankId, liters: '285', measuredAt: now() })
      .expect(201);
    expect(measured.body.theoreticalStockMl).toBe(290000);
    expect(measured.body.discrepancyMl).toBe(-5000);
    expect(
      (
        await employee
          .post('/api/inventory/adjustments')
          .set(headers)
          .send({ tankId, liters: '1', reason: 'Not allowed' })
      ).status,
    ).toBe(403);
  });
});

describe('Expenses', { concurrent: false }, () => {
  it('submits, approves, and rejects; employees cannot approve', async () => {
    const created = await employee
      .post('/api/expenses')
      .set(headers)
      .send({
        category: 'Cleaning supplies',
        description: 'Test supplies purchased personally',
        amount: '50.00',
        paymentMethod: 'CARD',
        paidFromTill: false,
        spentAt: now(),
        shiftId: 'shift-current',
      })
      .expect(201);
    expect(
      (
        await employee
          .post(`/api/expenses/${created.body.id}/review`)
          .set(headers)
          .send({ status: 'APPROVED' })
      ).status,
    ).toBe(403);
    const approved = await manager
      .post(`/api/expenses/${created.body.id}/review`)
      .set(headers)
      .send({ status: 'APPROVED' })
      .expect(200);
    expect(approved.body.status).toBe('APPROVED');
    const rejected = await employee
      .post('/api/expenses')
      .set(headers)
      .send({
        category: 'Other',
        description: 'Missing receipt',
        amount: '20',
        paymentMethod: 'CASH',
        paidFromTill: false,
        spentAt: now(),
      })
      .expect(201);
    expect(
      (
        await owner
          .post(`/api/expenses/${rejected.body.id}/review`)
          .set(headers)
          .send({ status: 'REJECTED', reason: 'Receipt required before reimbursement.' })
      ).body.status,
    ).toBe('REJECTED');
  });
  it('prevents a manager approving their own expense', async () => {
    const created = await manager
      .post('/api/expenses')
      .set(headers)
      .send({
        category: 'Other',
        description: 'Manager personal outlay',
        amount: '10',
        paymentMethod: 'CARD',
        paidFromTill: false,
        spentAt: now(),
      })
      .expect(201);
    expect(created.body.employeeId).toBe(managerEmployeeId);
    expect(
      (
        await manager
          .post(`/api/expenses/${created.body.id}/review`)
          .set(headers)
          .send({ status: 'APPROVED' })
      ).status,
    ).toBe(403);
    await owner
      .post(`/api/expenses/${created.body.id}/review`)
      .set(headers)
      .send({ status: 'REJECTED', reason: 'Duplicate test record.' })
      .expect(200);
  });
});

describe('Tasks', { concurrent: false }, () => {
  let taskId: string;
  it('assigns a checklist and restricts completion to assignees', async () => {
    const task = await manager
      .post('/api/tasks')
      .set(headers)
      .send({
        title: 'Integration safety checklist',
        instructions: 'Check the marked items.',
        priority: 'HIGH',
        dueAt: later(1),
        employeeIds: ['employee-001'],
        checklist: ['Check pump', 'Check extinguisher'],
      })
      .expect(201);
    taskId = task.body.id;
    expect([403, 404]).toContain(
      (
        await third
          .post(`/api/tasks/${taskId}/progress`)
          .set(headers)
          .send({ status: 'COMPLETED', checklist: ['Check pump', 'Check extinguisher'] })
      ).status,
    );
    expect(
      (
        await employee
          .post(`/api/tasks/${taskId}/progress`)
          .set(headers)
          .send({ status: 'COMPLETED', checklist: ['Check pump'] })
      ).status,
    ).toBe(400);
    await employee
      .post(`/api/tasks/${taskId}/progress`)
      .set(headers)
      .send({ status: 'IN_PROGRESS', checklist: [], comment: 'Started the inspection.' })
      .expect(200);
    await employee
      .post(`/api/tasks/${taskId}/progress`)
      .set(headers)
      .send({
        status: 'COMPLETED',
        checklist: ['Check pump', 'Check extinguisher'],
        notes: 'Both checked and safe.',
      })
      .expect(200);
    expect(
      await prisma.taskCompletion.count({ where: { taskId, employeeId: 'employee-001' } }),
    ).toBe(1);
  });
  it('detects overdue assignments', async () => {
    const task = await owner
      .post('/api/tasks')
      .set(headers)
      .send({
        title: 'Overdue integration task',
        priority: 'LOW',
        dueAt: later(-1),
        employeeIds: ['employee-001'],
        checklist: [],
      })
      .expect(201);
    const tasks = await employee.get('/api/tasks').expect(200);
    const found = tasks.body.find((t: { id: string }) => t.id === task.body.id);
    expect(
      found.status === 'OVERDUE' ||
        found.assignments.some((a: { status: string }) => a.status === 'OVERDUE'),
    ).toBe(true);
  });
});

describe('Shift reconciliation and handover', { concurrent: false }, () => {
  let shiftId: string;
  let expectedMinor: number;
  let handoverId: string;
  it('creates, verifies assignments and opens a shift', async () => {
    const seededCurrent = await prisma.shift.findUniqueOrThrow({ where: { id: 'shift-current' } });
    const shift = await owner
      .post('/api/shifts')
      .set(headers)
      .send({
        name: 'Integration shift',
        startsAt: later(-0.5),
        endsAt: seededCurrent.endsAt.toISOString(),
        employeeIds: ['employee-003'],
        notes: 'Cash rules test',
      });
    expect(shift.status, JSON.stringify(shift.body)).toBe(201);
    shiftId = shift.body.id;
    expect([400, 403, 404]).toContain(
      (
        await employee
          .post(`/api/shifts/${shiftId}/open`)
          .set(headers)
          .send({ openingCash: '1000' })
      ).status,
    );
    await third.post('/api/attendance/clock-in').set(headers).send({ shiftId });
    const opened = await third
      .post(`/api/shifts/${shiftId}/open`)
      .set(headers)
      .send({ openingCash: '1000.00' });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body.status).toBe('ACTIVE');
  });
  it('excludes card sales and non-till expenses from physical cash', async () => {
    const sale = await third
      .post('/api/sales')
      .set(headers)
      .send({ fuelTypeId: 'fuel-diesel', liters: '10', shiftId, paymentMethod: 'CASH' })
      .expect(201);
    await third
      .post('/api/sales')
      .set(headers)
      .send({ fuelTypeId: 'fuel-diesel', liters: '20', shiftId, paymentMethod: 'CARD' })
      .expect(201);
    const cashExpense = await third
      .post('/api/expenses')
      .set(headers)
      .send({
        category: 'Other',
        description: 'Till-paid operational expense',
        amount: '10',
        paymentMethod: 'CASH',
        paidFromTill: true,
        spentAt: now(),
        shiftId,
      })
      .expect(201);
    const cardExpense = await third
      .post('/api/expenses')
      .set(headers)
      .send({
        category: 'Other',
        description: 'Card expense',
        amount: '30',
        paymentMethod: 'CARD',
        paidFromTill: false,
        spentAt: now(),
        shiftId,
      })
      .expect(201);
    expect([400, 409]).toContain(
      (
        await third
          .post(`/api/shifts/${shiftId}/close`)
          .set(headers)
          .send({ actualCash: '0', explanation: 'Test close with pending expense', confirm: true })
      ).status,
    );
    await owner
      .post(`/api/expenses/${cashExpense.body.id}/review`)
      .set(headers)
      .send({ status: 'APPROVED' })
      .expect(200);
    await owner
      .post(`/api/expenses/${cardExpense.body.id}/review`)
      .set(headers)
      .send({ status: 'APPROVED' })
      .expect(200);
    const withdrawal = await owner
      .post(`/api/shifts/${shiftId}/cash-withdrawal`)
      .set(headers)
      .send({ amount: '20', reason: 'Secure cash drop.' });
    expect([200, 201], JSON.stringify(withdrawal.body)).toContain(withdrawal.status);
    expectedMinor = 100000 + sale.body.totalMinor - 1000 - 2000;
    const summary = await third.get(`/api/shifts/${shiftId}/summary`).expect(200);
    expect(summary.body.expectedCashMinor).toBe(expectedMinor);
    expect(summary.body.cardSalesMinor).toBeGreaterThan(0);
  });
  it('stores outgoing and incoming handover confirmations', async () => {
    const outgoing = await prisma.shift.findUniqueOrThrow({ where: { id: shiftId } });
    await owner
      .post('/api/shifts')
      .set(headers)
      .send({
        name: 'Integration successor shift',
        startsAt: outgoing.endsAt.toISOString(),
        endsAt: new Date(outgoing.endsAt.getTime() + 8 * 3_600_000).toISOString(),
        employeeIds: ['employee-001'],
      })
      .expect(201);
    const handover = await third
      .post('/api/handovers')
      .set(headers)
      .send({
        shiftId,
        incomingEmployeeId: 'employee-001',
        cash: ((expectedMinor - 100) / 100).toFixed(2),
        notes: 'Everything checked. Cash is one dirham short; recounted twice.',
        pendingTasks: 'Inspect hose',
        unresolvedIssues: 'Pump 03 maintenance',
        equipmentProblems: 'Compressor hose',
      });
    expect(handover.status, JSON.stringify(handover.body)).toBe(201);
    handoverId = handover.body.id;
    expect((await prisma.shift.findUniqueOrThrow({ where: { id: shiftId } })).status).toBe(
      'HANDOVER_PENDING',
    );
    expect([403, 404]).toContain(
      (
        await second
          .post(`/api/handovers/${handoverId}/confirm`)
          .set(headers)
          .send({ accepted: true, cash: (expectedMinor / 100).toFixed(2) })
      ).status,
    );
    const accepted = await employee
      .post(`/api/handovers/${handoverId}/confirm`)
      .set(headers)
      .send({
        accepted: true,
        cash: ((expectedMinor - 100) / 100).toFixed(2),
        notes: 'Cash and discrepancy reviewed.',
      });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.status).toBe('ACCEPTED');
    expect(await prisma.handoverConfirmation.count({ where: { handoverId } })).toBe(2);
    expect([400, 409]).toContain(
      (
        await employee
          .post(`/api/handovers/${handoverId}/confirm`)
          .set(headers)
          .send({ accepted: true, cash: '0' })
      ).status,
    );
  });
  it('requires confirmation, records discrepancies, and locks completed shifts', async () => {
    expect(
      (
        await third
          .post(`/api/shifts/${shiftId}/close`)
          .set(headers)
          .send({ actualCash: (expectedMinor / 100).toFixed(2), confirm: false })
      ).status,
    ).toBe(400);
    const closed = await third
      .post(`/api/shifts/${shiftId}/close`)
      .set(headers)
      .send({
        actualCash: ((expectedMinor - 100) / 100).toFixed(2),
        explanation: 'One dirham short after recount.',
        confirm: true,
      });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.discrepancyMinor).toBe(-100);
    expect(closed.body.expectedCashMinor).toBe(expectedMinor);
    expect(closed.body.status).toBe('COMPLETED');
    expect((await prisma.handover.findUniqueOrThrow({ where: { id: handoverId } })).status).toBe(
      'COMPLETED',
    );
    expect([400, 409]).toContain(
      (await third.post(`/api/shifts/${shiftId}/open`).set(headers).send({ openingCash: '0' }))
        .status,
    );
    expect([400, 409]).toContain(
      (
        await third
          .post('/api/sales')
          .set(headers)
          .send({ fuelTypeId: 'fuel-diesel', liters: '1', shiftId, paymentMethod: 'CASH' })
      ).status,
    );
    expect([400, 409]).toContain(
      (await owner.patch(`/api/shifts/${shiftId}`).set(headers).send({ name: 'Silently changed' }))
        .status,
    );
  });
});

describe('Physical cash underflow prevention', { concurrent: false }, () => {
  it('rejects unfunded till expenses and cash refunds atomically', async () => {
    const scheduled = await owner
      .post('/api/shifts')
      .set(headers)
      .send({
        name: 'Cash availability test',
        startsAt: later(-0.25),
        endsAt: later(3),
        employeeIds: [managerEmployeeId],
      })
      .expect(201);
    const id = scheduled.body.id;
    await manager.post('/api/attendance/clock-in').set(headers).send({ shiftId: id });
    await manager
      .post(`/api/shifts/${id}/open`)
      .set(headers)
      .send({ openingCash: '100' })
      .expect(200);
    const expense = await manager
      .post('/api/expenses')
      .set(headers)
      .send({
        category: 'Other',
        description: 'Unfunded till expense',
        amount: '200',
        paymentMethod: 'CASH',
        paidFromTill: true,
        spentAt: now(),
        shiftId: id,
      })
      .expect(201);
    expect(
      (
        await owner
          .post(`/api/expenses/${expense.body.id}/review`)
          .set(headers)
          .send({ status: 'APPROVED' })
      ).status,
    ).toBe(409);
    expect(
      (await prisma.expense.findUniqueOrThrow({ where: { id: expense.body.id } })).status,
    ).toBe('PENDING');
    expect(await prisma.expenseApproval.count({ where: { expenseId: expense.body.id } })).toBe(0);
    await owner
      .post(`/api/expenses/${expense.body.id}/review`)
      .set(headers)
      .send({
        status: 'REJECTED',
        reason: 'Insufficient physical cash; use another funding source.',
      })
      .expect(200);
    const sale = await manager
      .post('/api/sales')
      .set(headers)
      .send({ fuelTypeId: 'fuel-diesel', liters: '1', shiftId: id, paymentMethod: 'CASH' })
      .expect(201);
    const available = 10000 + sale.body.totalMinor;
    await owner
      .post(`/api/shifts/${id}/cash-withdrawal`)
      .set(headers)
      .send({
        amount: (available / 100).toFixed(2),
        reason: 'Transfer all counted cash to the safe.',
      })
      .expect(201);
    expect(
      (
        await owner
          .post(`/api/sales/${sale.body.id}/reverse`)
          .set(headers)
          .send({ reason: 'Attempt refund after cash withdrawal.' })
      ).status,
    ).toBe(409);
    expect(await prisma.saleReversal.count({ where: { saleId: sale.body.id } })).toBe(0);
    const summary = await manager.get(`/api/shifts/${id}/summary`).expect(200);
    expect(summary.body.expectedCashMinor).toBe(0);
    const closed = await manager
      .post(`/api/shifts/${id}/close`)
      .set(headers)
      .send({ actualCash: '0', confirm: true });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
  });
});

describe('Management and persistent reports', () => {
  it('reports and resolves incidents with comments and audit history', async () => {
    const incident = await employee
      .post('/api/incidents')
      .set(headers)
      .send({
        category: 'Safety issue',
        title: 'Test safety inspection',
        description: 'A marked area needs checking.',
        priority: 'CRITICAL',
        occurredAt: now(),
        shiftId: 'shift-current',
      })
      .expect(201);
    expect(incident.body.isCritical).toBe(true);
    expect(
      (
        await third
          .patch(`/api/incidents/${incident.body.id}`)
          .set(headers)
          .send({ status: 'CLOSED', resolution: 'Not authorized' })
      ).status,
    ).toBe(403);
    await manager
      .patch(`/api/incidents/${incident.body.id}`)
      .set(headers)
      .send({ status: 'IN_PROGRESS', assignedEmployeeId: 'employee-002' })
      .expect(200);
    await second
      .post(`/api/incidents/${incident.body.id}/comments`)
      .set(headers)
      .send({ comment: 'Area inspected; issue identified.' })
      .expect(201);
    expect(
      (
        await manager
          .patch(`/api/incidents/${incident.body.id}`)
          .set(headers)
          .send({ status: 'RESOLVED' })
      ).status,
    ).toBe(400);
    const resolved = await manager
      .patch(`/api/incidents/${incident.body.id}`)
      .set(headers)
      .send({ status: 'RESOLVED', resolution: 'Area inspected, cleaned, and verified safe.' })
      .expect(200);
    expect(resolved.body.resolution).toContain('verified safe');
    expect(await prisma.auditLog.count({ where: { entityId: incident.body.id } })).toBeGreaterThan(
      1,
    );
  });
  it('persists secure local images and rejects unrelated employee access', async () => {
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK7sAAAAASUVORK5CYII=';
    const upload = await employee
      .post('/api/uploads')
      .set(headers)
      .send({ dataUrl: png })
      .expect(201);
    await employee.get(upload.body.path).expect(200);
    await owner.get(upload.body.path).expect(200);
    expect((await third.get(upload.body.path)).status).toBe(403);
    expect(
      (
        await employee
          .post('/api/uploads')
          .set(headers)
          .send({ dataUrl: 'data:image/png;base64,dGhpcyBpcyBub3QgYW4gaW1hZ2U=' })
      ).status,
    ).toBe(400);
  });
  it('derives dashboard figures from persisted sales', async () => {
    const dash = await owner.get('/api/dashboard').expect(200);
    expect(dash.body.stats.revenueMinor).toBeGreaterThan(0);
    expect(dash.body.revenueTrend).toHaveLength(7);
    expect(
      dash.body.payments.reduce((sum: number, p: { valueMinor: number }) => sum + p.valueMinor, 0),
    ).toBe(dash.body.stats.revenueMinor);
    expect(
      dash.body.inventory.every(
        (t: { theoreticalStockMl: number }) => typeof t.theoreticalStockMl === 'number',
      ),
    ).toBe(true);
  });
  it('produces all reports and safe CSV exports without pretending revenue is profit', async () => {
    for (const type of [
      'daily',
      'weekly',
      'monthly',
      'fuel',
      'attendance',
      'shifts',
      'cash',
      'expenses',
      'inventory',
      'incidents',
      'tasks',
    ]) {
      const report = await owner.get(`/api/reports?type=${type}`).expect(200);
      expect(report.body.columns.length, type).toBeGreaterThan(0);
      expect(Array.isArray(report.body.rows)).toBe(true);
      expect(report.body.summary.grossProfitMinor).toBeNull();
      expect(report.body.summary.netProfitMinor).toBeNull();
    }
    const csv = await owner.get('/api/reports/export?type=daily').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Revenue');
  });
  it('creates notifications and important acknowledgement records', async () => {
    const a = await owner
      .post('/api/announcements')
      .set(headers)
      .send({
        title: 'Test announcement',
        message: 'Check all equipment today.',
        important: true,
        targetRole: 'EMPLOYEE',
      })
      .expect(201);
    await employee
      .post(`/api/announcements/${a.body.id}/acknowledge`)
      .set(headers)
      .send({})
      .expect(200);
    const all = await employee.get('/api/announcements').expect(200);
    expect(all.body.find((item: { id: string }) => item.id === a.body.id).acknowledged).toBe(true);
    expect((await employee.get('/api/notifications')).body.length).toBeGreaterThan(0);
  });
  it('rejects currency changes once accounting history exists', async () => {
    const settings = await owner.get('/api/settings').expect(200);
    expect(
      (
        await owner
          .patch('/api/settings')
          .set(headers)
          .send({ ...settings.body, currency: 'EUR' })
      ).status,
    ).toBe(409);
  });
  it('serves a genuine consistent SQLite backup only to owners', async () => {
    expect((await employee.post('/api/admin/backup').set(headers).send({})).status).toBe(403);
    const backup = await owner.post('/api/admin/backup').set(headers).send({}).expect(200);
    expect(backup.headers['content-disposition']).toContain('.db');
    expect(backup.headers['content-type']).toContain('application/octet-stream');
  });
  it('does not grant a station owner a full-file download of multiple stations', async () => {
    const other = await prisma.station.create({ data: { name: 'Isolated additional station' } });
    try {
      expect((await owner.post('/api/admin/backup').set(headers).send({})).status).toBe(409);
    } finally {
      await prisma.station.delete({ where: { id: other.id } });
    }
  });
});

describe('Simple clocking and independent sales', { concurrent: false }, () => {
  const attendant = request.agent(app);
  let employeeId: string;
  let independentSaleId: string;
  let standaloneTotal: number;
  let revenueBefore: number;
  let stockBefore: number;
  let tankId: string;

  beforeAll(async () => {
    const created = await owner
      .post('/api/employees')
      .set(headers)
      .send({
        fullName: 'Simple Attendance Test',
        username: 'simple-attendance',
        password: 'SimpleClocking123!',
        employeeCode: 'SIMPLE-CLOCKING',
        role: 'EMPLOYEE',
        position: 'Station attendant',
        startDate: now(),
      })
      .expect(201);
    employeeId = created.body.id;
    await loginAndChange(attendant, 'simple-attendance', 'SimpleClocking123!', 'SimpleChanged123!');
  });

  it('records sales without attendance or any assigned shift and includes them everywhere', async () => {
    expect(await prisma.shiftAssignment.count({ where: { employeeId } })).toBe(0);
    expect(await prisma.attendance.count({ where: { employeeId } })).toBe(0);
    const initialDashboard = await owner.get('/api/dashboard').expect(200);
    revenueBefore = initialDashboard.body.stats.revenueMinor;
    const initialInventory = await owner.get('/api/inventory').expect(200);
    const tank = initialInventory.body.find(
      (record: { fuelTypeId: string }) => record.fuelTypeId === 'fuel-diesel',
    );
    tankId = tank.id;
    stockBefore = tank.theoreticalStockMl;
    const sale = await attendant
      .post('/api/sales')
      .set(headers)
      .send({
        fuelTypeId: 'fuel-diesel',
        tankId,
        liters: '1.234',
        paymentMethod: 'CASH',
        notes: 'Independent sale without a shift or attendance',
      })
      .expect(201);
    independentSaleId = sale.body.id;
    standaloneTotal = sale.body.totalMinor;
    expect(sale.body.employeeId).toBe(employeeId);
    expect(sale.body.shiftId).toBeNull();
    expect(sale.body.shift).toBeNull();
    expect(sale.body.volumeMl).toBe(1234);
    expect(
      (await attendant.get('/api/sales').expect(200)).body.map(
        (record: { id: string }) => record.id,
      ),
    ).toContain(independentSaleId);
    expect(
      (await employee.get('/api/sales').expect(200)).body.map(
        (record: { id: string }) => record.id,
      ),
    ).not.toContain(independentSaleId);
    expect((await owner.get('/api/dashboard').expect(200)).body.stats.revenueMinor).toBe(
      revenueBefore + standaloneTotal,
    );
    const reports = await owner.get('/api/reports?type=daily').expect(200);
    expect(reports.body.summary.revenueMinor).toBe(
      (
        await prisma.sale.aggregate({
          where: { employee: { stationId: 'station-demo' }, reversal: null },
          _sum: { totalMinor: true },
        })
      )._sum.totalMinor,
    );
    const search = await attendant
      .get(`/api/search?q=${encodeURIComponent(sale.body.reference)}`)
      .expect(200);
    expect(
      search.body.some((record: { label: string }) => record.label === sale.body.reference),
    ).toBe(true);
    const csv = await owner
      .get(`/api/sales/export?search=${encodeURIComponent(sale.body.reference)}`)
      .expect(200);
    expect(csv.text).toContain(sale.body.reference);
    expect(csv.text).toContain('"1.234"');
    expect(
      (await owner.get('/api/inventory').expect(200)).body.find(
        (record: { id: string }) => record.id === tankId,
      ).theoreticalStockMl,
    ).toBe(stockBefore - 1234);
    expect(await prisma.attendance.count({ where: { employeeId } })).toBe(0);
    expect(await prisma.shiftAssignment.count({ where: { employeeId } })).toBe(0);
  });

  it('reverses standalone sales with an audited reason without inventing a shift cash ledger', async () => {
    await attendant
      .post(`/api/sales/${independentSaleId}/reverse`)
      .set(headers)
      .send({ reason: 'Wrong entry' })
      .expect(403);
    const reversed = await owner
      .post(`/api/sales/${independentSaleId}/reverse`)
      .set(headers)
      .send({ reason: 'Independent entry correction' })
      .expect(200);
    expect(reversed.body.reversal.refundFromShiftId).toBeNull();
    expect(await prisma.sale.count({ where: { id: independentSaleId } })).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: {
          entityId: independentSaleId,
          action: 'REVERSE',
          reason: 'Independent entry correction',
        },
      }),
    ).toBe(1);
    expect((await owner.get('/api/dashboard').expect(200)).body.stats.revenueMinor).toBe(
      revenueBefore,
    );
    expect(
      (await owner.get('/api/inventory').expect(200)).body.find(
        (record: { id: string }) => record.id === tankId,
      ).theoreticalStockMl,
    ).toBe(stockBefore);
    await owner
      .post(`/api/sales/${independentSaleId}/reverse`)
      .set(headers)
      .send({ reason: 'Second correction' })
      .expect(409);
    await expect(
      prisma.sale.update({ where: { id: independentSaleId }, data: { totalMinor: 1 } }),
    ).rejects.toThrow();
  });

  it('records arrival and departure with server timestamps and owner-visible private history', async () => {
    await attendant.post('/api/attendance/clock-out').set(headers).send({}).expect(409);
    await attendant
      .post('/api/attendance/clock-in')
      .set(headers)
      .send({ clockIn: '2020-01-01T00:00:00Z' })
      .expect(400);
    const before = Date.now();
    const arrival = await attendant
      .post('/api/attendance/clock-in')
      .set(headers)
      .send({})
      .expect(201);
    expect(arrival.body.shiftId).toBeNull();
    expect(new Date(arrival.body.clockIn).getTime()).toBeGreaterThanOrEqual(before);
    await attendant.post('/api/attendance/clock-in').set(headers).send({}).expect(409);
    const departure = await attendant
      .post('/api/attendance/clock-out')
      .set(headers)
      .send({})
      .expect(200);
    expect(new Date(departure.body.clockOut).getTime()).toBeGreaterThanOrEqual(
      new Date(arrival.body.clockIn).getTime(),
    );
    expect(departure.body.breaks).toEqual([]);
    const ownerHistory = await owner.get('/api/attendance').expect(200);
    expect(
      ownerHistory.body.find((record: { id: string }) => record.id === arrival.body.id),
    ).toMatchObject({
      employeeId,
      clockIn: arrival.body.clockIn,
      clockOut: departure.body.clockOut,
    });
    const privateHistory = await employee.get('/api/attendance').expect(200);
    expect(
      privateHistory.body.some(
        (record: { employeeId: string }) => record.employeeId === employeeId,
      ),
    ).toBe(false);
    await attendant.post('/api/attendance/clock-out').set(headers).send({}).expect(409);
  });

  it('allows clock-out regardless of an old linked shift status', async () => {
    for (const status of ['HANDOVER_PENDING', 'COMPLETED', 'CANCELLED'] as const) {
      const shift = await prisma.shift.create({
        data: {
          stationId: 'station-demo',
          name: `Legacy ${status}`,
          startsAt: later(-2),
          endsAt: later(2),
          openedAt: later(-1),
          status,
        },
      });
      const arrival = await prisma.attendance.create({
        data: {
          employeeId,
          shiftId: shift.id,
          clockIn: now(),
        },
      });
      const departure = await attendant
        .post('/api/attendance/clock-out')
        .set(headers)
        .send({})
        .expect(200);
      expect(departure.body.id).toBe(arrival.id);
      expect(departure.body.clockOut).toBeTruthy();
      expect((await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } })).status).toBe(
        status,
      );
    }
  });

  it('lets management retire obsolete pending handovers without forging cash confirmations', async () => {
    const shift = await prisma.shift.create({
      data: {
        stationId: 'station-demo',
        name: 'Archived pending transition',
        startsAt: later(-2),
        endsAt: later(2),
        openedAt: later(-1),
        status: 'HANDOVER_PENDING',
        openingCashMinor: 10000,
      },
    });
    const handover = await prisma.handover.create({
      data: {
        shiftId: shift.id,
        outgoingEmployeeId: 'employee-owner',
        incomingEmployeeId: employeeId,
        cashMinor: 10000,
        notes: 'Old unresolved handover retained for transition',
      },
    });
    await owner
      .patch(`/api/employees/${employeeId}`)
      .set(headers)
      .send({ isActive: false })
      .expect(409);
    await attendant
      .post(`/api/handovers/${handover.id}/retire`)
      .set(headers)
      .send({ reason: 'No employee override' })
      .expect(403);
    await owner.post(`/api/handovers/${handover.id}/retire`).set(headers).send({}).expect(400);
    const retired = await owner
      .post(`/api/handovers/${handover.id}/retire`)
      .set(headers)
      .send({ reason: 'Station now uses attendance-only clocking' })
      .expect(200);
    expect(retired.body.status).toBe('REJECTED');
    expect(retired.body.confirmations).toEqual([]);
    expect(retired.body.cashMinor).toBe(10000);
    expect(
      await prisma.auditLog.count({
        where: {
          entityId: handover.id,
          action: 'HANDOVER_RETIRE',
          reason: 'Station now uses attendance-only clocking',
        },
      }),
    ).toBe(1);
    expect(
      (await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } })).openingCashMinor,
    ).toBe(10000);
    await owner
      .post(`/api/handovers/${handover.id}/retire`)
      .set(headers)
      .send({ reason: 'Duplicate retirement' })
      .expect(409);
    await owner
      .patch(`/api/employees/${employeeId}`)
      .set(headers)
      .send({ isActive: false })
      .expect(200);
  });
});
