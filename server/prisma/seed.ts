import 'dotenv/config';
import bcrypt from 'bcrypt';
import { pathToFileURL } from 'node:url';
import { prisma } from '../src/db.js';
import { saleTotal } from '../src/utils/precision.js';
import { dayKey, zonedMidnight } from '../src/utils/time.js';

export async function seed() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Demo seeding is disabled in production.');
  if (await prisma.station.count()) {
    console.log(
      'Database already contains a station. Seed skipped; use npm run db:reset for a fresh demo.',
    );
    return;
  }
  const now = new Date();
  const timezone = 'Africa/Casablanca';
  const today = dayKey(now, timezone);
  const midnight = zonedMidnight(today, timezone);
  const ownerHash = await bcrypt.hash('Admin123!', 12);
  const employeeHash = await bcrypt.hash('Employee123!', 12);
  await prisma.$transaction(
    async (tx) => {
      const station = await tx.station.create({
        data: {
          id: 'station-demo',
          name: 'Gasomine Station',
          address: 'Route de Casablanca, Marrakech',
          country: 'Morocco',
          currency: 'MAD',
          timezone,
        },
      });
      const owner = await tx.user.create({
        data: {
          id: 'user-owner',
          stationId: station.id,
          username: 'admin',
          fullName: 'Youssef El Amrani',
          email: 'owner@gasomine.local',
          role: 'OWNER',
          passwordHash: ownerHash,
          mustChangePassword: true,
          employee: {
            create: {
              id: 'employee-owner',
              stationId: station.id,
              employeeCode: 'OWN-001',
              position: 'Station owner',
              startDate: new Date('2023-01-01'),
            },
          },
        },
      });
      const people = [
        {
          id: 'employee-001',
          userId: 'user-001',
          code: 'EMP-001',
          username: 'employee001',
          name: 'Amine Benali',
          position: 'Senior station attendant',
        },
        {
          id: 'employee-002',
          userId: 'user-002',
          code: 'EMP-002',
          username: 'employee002',
          name: 'Sara El Idrissi',
          position: 'Station attendant',
        },
        {
          id: 'employee-003',
          userId: 'user-003',
          code: 'EMP-003',
          username: 'employee003',
          name: 'Omar Alaoui',
          position: 'Station attendant',
        },
      ];
      for (let i = 0; i < people.length; i++) {
        const p = people[i];
        await tx.user.create({
          data: {
            id: p.userId,
            stationId: station.id,
            username: p.username,
            fullName: p.name,
            passwordHash: employeeHash,
            role: 'EMPLOYEE',
            mustChangePassword: true,
            email: `${p.username}@gasomine.local`,
            employee: {
              create: {
                id: p.id,
                stationId: station.id,
                employeeCode: p.code,
                phone: `+212 6 12 34 56 0${i + 1}`,
                position: p.position,
                startDate: new Date(`2024-0${i + 2}-01`),
                notes: `Demo Employee 00${i + 1}`,
              },
            },
          },
        });
      }
      const fuel = [
        {
          id: 'fuel-diesel',
          name: 'Diesel',
          price: 124900,
          color: '#18a887',
          tank: 'tank-diesel',
          capacity: 60000000,
          opening: 32000000,
          minimum: 12000000,
        },
        {
          id: 'fuel-91',
          name: 'Gasoline 91',
          price: 139500,
          color: '#f5ad4c',
          tank: 'tank-91',
          capacity: 30000000,
          opening: 16000000,
          minimum: 6000000,
        },
        {
          id: 'fuel-95',
          name: 'Gasoline 95',
          price: 147900,
          color: '#7897da',
          tank: 'tank-95',
          capacity: 25000000,
          opening: 15000000,
          minimum: 13000000,
        },
      ];
      for (const [i, f] of fuel.entries()) {
        await tx.fuelType.create({
          data: {
            id: f.id,
            stationId: station.id,
            name: f.name,
            color: f.color,
            currentPriceTenThousandths: f.price,
            priceHistory: {
              create: {
                priceTenThousandths: f.price,
                changedById: owner.id,
                createdAt: new Date(midnight.getTime() - 60 * 86_400_000),
              },
            },
          },
        });
        await tx.fuelTank.create({
          data: {
            id: f.tank,
            stationId: station.id,
            fuelTypeId: f.id,
            name: `Tank 0${i + 1}`,
            capacityMl: f.capacity,
            openingStockMl: f.opening,
            minimumStockMl: f.minimum,
          },
        });
        for (const days of [30, 12]) {
          const volumeMl = i === 0 ? 12000000 : 5000000;
          await tx.fuelDelivery.create({
            data: {
              tankId: f.tank,
              supplier: 'Atlas Énergie Distribution',
              volumeMl,
              costMinor: saleTotal(volumeMl, f.price - 18000),
              deliveredAt: new Date(midnight.getTime() - days * 86_400_000 + 10 * 3_600_000),
              recordedById: owner.id,
              notes: 'Scheduled fuel replenishment — demo record',
            },
          });
        }
      }
      const checklist = [
        'Check fuel pump condition',
        'Clean station area',
        'Check toilets',
        'Check fire extinguishers',
        'Verify equipment condition',
        'Check cash register balance',
      ];
      const template = await tx.taskTemplate.create({
        data: {
          id: 'template-morning',
          stationId: station.id,
          name: 'Morning opening checklist',
          instructions: 'Complete a quick safety and readiness check before serving customers.',
          checklistJson: JSON.stringify(checklist),
          recurrence: 'DAILY',
          lastGeneratedAt: now,
        },
      });
      await tx.taskTemplate.create({
        data: {
          id: 'template-closing',
          stationId: station.id,
          name: 'End-of-shift checks',
          instructions: 'Leave the station ready for the next team.',
          checklistJson: JSON.stringify([
            'Clean work area',
            'Inspect pump nozzles',
            'Reconcile cash register',
          ]),
          recurrence: 'MANUAL',
        },
      });
      let saleNumber = 1000;
      for (let daysAgo = 41; daysAgo >= 1; daysAgo--) {
        for (let part = 0; part < 2; part++) {
          const employee = people[(daysAgo + part) % 3];
          const start = new Date(
            midnight.getTime() - daysAgo * 86_400_000 + (6 + part * 8) * 3_600_000,
          );
          const end = new Date(start.getTime() + 8 * 3_600_000);
          const shiftId = `shift-${daysAgo}-${part}`;
          let cashSales = 0;
          await tx.shift.create({
            data: {
              id: shiftId,
              stationId: station.id,
              name: part ? 'Afternoon shift' : 'Morning shift',
              startsAt: start,
              endsAt: end,
              status: 'ACTIVE',
              openingCashMinor: 100000,
              openedAt: start,
              responsibleEmployeeId: employee.id,
              assignments: { create: { employeeId: employee.id } },
            },
          });
          const attendance = await tx.attendance.create({
            data: {
              employeeId: employee.id,
              shiftId,
              clockIn: new Date(start.getTime() + (daysAgo % 9 === 0 ? 14 : 0) * 60_000),
              clockOut: end,
              workMinutes: 450,
              breakMinutes: 30,
              isLate: daysAgo % 9 === 0,
              breaks: {
                create: {
                  startsAt: new Date(start.getTime() + 4 * 3_600_000),
                  endsAt: new Date(start.getTime() + 4.5 * 3_600_000),
                },
              },
            },
          });
          void attendance;
          const n = 13 + (daysAgo % 7) * 2 + part * 2;
          for (let i = 0; i < n; i++) {
            const f = fuel[(i + daysAgo) % 5 < 3 ? 0 : (i % 2) + 1];
            const volumeMl = 18000 + ((i * 137 + daysAgo * 83) % 6300) * 10;
            const totalMinor = saleTotal(volumeMl, f.price);
            const method = i % 10 < 6 ? 'CASH' : i % 10 < 9 ? 'CARD' : 'CREDIT';
            if (method === 'CASH') cashSales += totalMinor;
            await tx.sale.create({
              data: {
                reference: `GS-${String(++saleNumber).padStart(6, '0')}`,
                employeeId: employee.id,
                shiftId,
                fuelTypeId: f.id,
                tankId: f.tank,
                volumeMl,
                unitPriceTenThousandths: f.price,
                totalMinor,
                paymentMethod: method,
                occurredAt: new Date(start.getTime() + (i + 1) * ((7 * 3_600_000) / (n + 1))),
                createdAt: start,
              },
            });
          }
          let expenseMinor = 0;
          if (daysAgo % 3 === 0 && part === 0) {
            expenseMinor = 3500 + daysAgo * 100;
            await tx.expense.create({
              data: {
                stationId: station.id,
                employeeId: employee.id,
                shiftId,
                category: daysAgo % 2 ? 'Maintenance' : 'Cleaning supplies',
                description:
                  daysAgo % 2
                    ? 'Pump nozzle inspection and supplies'
                    : 'Cleaning products and gloves',
                amountMinor: expenseMinor,
                paymentMethod: 'CASH',
                paidFromTill: true,
                spentAt: new Date(start.getTime() + 3_600_000),
                status: 'APPROVED',
                approval: {
                  create: { reviewedById: owner.id, status: 'APPROVED', reviewedAt: end },
                },
              },
            });
          }
          const discrepancyMinor = daysAgo % 11 === 0 ? -1500 : daysAgo % 13 === 0 ? 500 : 0;
          const expectedCashMinor = 100000 + cashSales - expenseMinor;
          await tx.shift.update({
            where: { id: shiftId },
            data: {
              status: 'COMPLETED',
              closedAt: end,
              expectedCashMinor,
              actualCashMinor: expectedCashMinor + discrepancyMinor,
              discrepancyMinor,
              discrepancyExplanation: discrepancyMinor
                ? 'Demo discrepancy recorded for manager review.'
                : null,
            },
          });
          if (daysAgo < 8) {
            const task = await tx.task.create({
              data: {
                stationId: station.id,
                title: part ? 'Inspect pump nozzles' : 'Morning opening checklist',
                instructions: 'Routine station safety inspection.',
                priority: 'MEDIUM',
                status: 'COMPLETED',
                dueAt: new Date(start.getTime() + 3_600_000),
                shiftId,
                templateId: part ? undefined : template.id,
                checklistJson: part ? '[]' : JSON.stringify(checklist),
                createdById: owner.id,
                assignments: { create: { employeeId: employee.id, status: 'COMPLETED' } },
                completions: {
                  create: {
                    employeeId: employee.id,
                    notes: 'All equipment checked and ready.',
                    checklistJson: part ? '[]' : JSON.stringify(checklist),
                    completedAt: new Date(start.getTime() + 30 * 60_000),
                  },
                },
              },
            });
            void task;
          }
        }
      }
      const activeStart = new Date(
        Math.max(midnight.getTime() + 60_000, now.getTime() - 2 * 3_600_000),
      );
      const activeEnd = new Date(now.getTime() + 6 * 3_600_000);
      await tx.shift.create({
        data: {
          id: 'shift-current',
          stationId: station.id,
          name: 'Morning shift',
          startsAt: activeStart,
          endsAt: activeEnd,
          status: 'ACTIVE',
          openingCashMinor: 100000,
          openedAt: activeStart,
          responsibleEmployeeId: people[0].id,
          assignments: { create: [{ employeeId: people[0].id }, { employeeId: people[1].id }] },
        },
      });
      for (const p of people.slice(0, 2))
        await tx.attendance.create({
          data: { employeeId: p.id, shiftId: 'shift-current', clockIn: activeStart },
        });
      await tx.shift.create({
        data: {
          id: 'shift-next',
          stationId: station.id,
          name: 'Afternoon shift',
          startsAt: activeEnd,
          endsAt: new Date(activeEnd.getTime() + 8 * 3_600_000),
          assignments: { create: { employeeId: people[2].id } },
        },
      });
      for (let day = 1; day <= 5; day++)
        await tx.shift.create({
          data: {
            stationId: station.id,
            name: 'Morning shift',
            startsAt: new Date(midnight.getTime() + day * 86_400_000 + 6 * 3_600_000),
            endsAt: new Date(midnight.getTime() + day * 86_400_000 + 14 * 3_600_000),
            assignments: { create: { employeeId: people[day % 3].id } },
          },
        });
      for (let i = 0; i < 32; i++) {
        const f = fuel[i % 5 < 3 ? 0 : (i % 2) + 1];
        const volumeMl = 22000 + ((i * 157) % 4300) * 10;
        const occurredAt = new Date(
          activeStart.getTime() + ((now.getTime() - activeStart.getTime()) * (i + 1)) / 33,
        );
        const employee = people[i % 2];
        await tx.sale.create({
          data: {
            reference: `GS-${String(++saleNumber).padStart(6, '0')}`,
            employeeId: employee.id,
            shiftId: 'shift-current',
            fuelTypeId: f.id,
            tankId: f.tank,
            volumeMl,
            unitPriceTenThousandths: f.price,
            totalMinor: saleTotal(volumeMl, f.price),
            paymentMethod: i % 10 < 6 ? 'CASH' : i % 10 < 9 ? 'CARD' : 'OTHER',
            occurredAt,
            createdAt: occurredAt,
          },
        });
      }
      const currentTasks = [
        {
          title: 'Morning opening checklist',
          priority: 'HIGH' as const,
          employee: people[0],
          checklist,
          due: 1,
          status: 'IN_PROGRESS' as const,
        },
        {
          title: 'Clean the forecourt and pump islands',
          priority: 'MEDIUM' as const,
          employee: people[1],
          checklist: [],
          due: 2,
          status: 'TODO' as const,
        },
        {
          title: 'Check fire extinguisher inspection dates',
          priority: 'HIGH' as const,
          employee: people[0],
          checklist: ['Check all inspection labels', 'Report expired equipment'],
          due: 3,
          status: 'TODO' as const,
        },
        {
          title: 'Restock cleaning supplies',
          priority: 'LOW' as const,
          employee: people[2],
          checklist: [],
          due: 8,
          status: 'TODO' as const,
        },
        {
          title: 'Inspect air compressor hose',
          priority: 'MEDIUM' as const,
          employee: people[1],
          checklist: [],
          due: -1,
          status: 'TODO' as const,
        },
      ];
      for (const [i, t] of currentTasks.entries())
        await tx.task.create({
          data: {
            id: `task-current-${i}`,
            stationId: station.id,
            title: t.title,
            instructions: 'Please complete the inspection, add notes, and report anything unusual.',
            priority: t.priority,
            status: t.status,
            dueAt: new Date(now.getTime() + t.due * 3_600_000),
            shiftId: i === 3 ? 'shift-next' : 'shift-current',
            checklistJson: JSON.stringify(t.checklist),
            createdById: owner.id,
            assignments: { create: { employeeId: t.employee.id, status: t.status } },
          },
        });
      await tx.expense.create({
        data: {
          id: 'expense-pending-1',
          stationId: station.id,
          employeeId: people[0].id,
          shiftId: 'shift-current',
          category: 'Cleaning supplies',
          description: 'Forecourt cleaning products and microfiber cloths',
          amountMinor: 18500,
          paymentMethod: 'CASH',
          paidFromTill: true,
          spentAt: new Date(now.getTime() - 25 * 60_000),
        },
      });
      await tx.expense.create({
        data: {
          id: 'expense-pending-2',
          stationId: station.id,
          employeeId: people[1].id,
          shiftId: 'shift-current',
          category: 'Maintenance',
          description: 'Replacement nozzle seals',
          amountMinor: 32000,
          paymentMethod: 'CARD',
          paidFromTill: false,
          spentAt: new Date(now.getTime() - 60 * 60_000),
        },
      });
      await tx.incident.create({
        data: {
          id: 'incident-pump',
          stationId: station.id,
          employeeId: people[1].id,
          assignedEmployeeId: people[0].id,
          shiftId: 'shift-current',
          category: 'Fuel pump malfunction',
          title: 'Pump 03 nozzle requires inspection',
          description:
            'Automatic cut-off is inconsistent. Pump marked out of service until checked.',
          priority: 'HIGH',
          status: 'IN_PROGRESS',
          occurredAt: new Date(now.getTime() - 40 * 60_000),
          comments: {
            create: {
              employeeId: people[0].id,
              comment: 'Pump isolated. Maintenance visit requested.',
            },
          },
        },
      });
      await tx.incident.create({
        data: {
          id: 'incident-compressor',
          stationId: station.id,
          employeeId: people[0].id,
          category: 'Equipment malfunction',
          title: 'Air compressor hose showing wear',
          description: 'Outer hose coating is worn near the connector. Replacement recommended.',
          priority: 'MEDIUM',
          occurredAt: new Date(now.getTime() - 86_400_000),
        },
      });
      const announcement = await tx.announcement.create({
        data: {
          stationId: station.id,
          authorId: owner.id,
          title: 'Safety first, every shift',
          message:
            'Please complete your opening checklist and keep pump 03 out of service until maintenance has cleared it. Thank you for keeping our station safe.',
          important: true,
        },
      });
      for (const p of people) {
        await tx.notification.create({
          data: {
            userId: p.userId,
            title: 'Welcome to Gasomine',
            message: 'Your station workspace is ready. Review your shifts and daily tasks.',
            link: '/',
          },
        });
        await tx.notification.create({
          data: {
            userId: p.userId,
            title: announcement.title,
            message: 'An important station announcement needs your acknowledgement.',
            link: '/announcements',
          },
        });
      }
      for (const [title, message, link] of [
        [
          '2 expenses awaiting review',
          'Amine and Sara submitted operational expenses.',
          '/expenses',
        ],
        ['Pump 03 needs attention', 'A fuel pump incident is currently in progress.', '/incidents'],
        ['Morning shift is active', 'Amine and Sara are currently on duty.', '/shifts'],
      ])
        await tx.notification.create({ data: { userId: owner.id, title, message, link } });
      await tx.attendanceRequest.create({
        data: {
          employeeId: people[2].id,
          type: 'ABSENCE',
          startsAt: new Date(midnight.getTime() + 4 * 86_400_000),
          endsAt: new Date(midnight.getTime() + 5 * 86_400_000),
          reason: 'Personal appointment; requesting one day of leave.',
        },
      });
      await tx.appSetting.create({
        data: {
          stationId: station.id,
          key: 'expenseCategories',
          value: JSON.stringify([
            'Cleaning supplies',
            'Maintenance',
            'Equipment',
            'Transportation',
            'Other',
          ]),
        },
      });
      for (const f of fuel) {
        const [sales, deliveries] = await Promise.all([
          tx.sale.aggregate({ where: { tankId: f.tank }, _sum: { volumeMl: true } }),
          tx.fuelDelivery.aggregate({ where: { tankId: f.tank }, _sum: { volumeMl: true } }),
        ]);
        const theoreticalStockMl =
          f.opening + (deliveries._sum.volumeMl || 0) - (sales._sum.volumeMl || 0);
        const discrepancyMl = f.id === 'fuel-diesel' ? -85000 : f.id === 'fuel-91' ? 24000 : -37000;
        await tx.inventoryMeasurement.create({
          data: {
            tankId: f.tank,
            actualStockMl: theoreticalStockMl + discrepancyMl,
            theoreticalStockMl,
            discrepancyMl,
            measuredAt: now,
            recordedById: owner.id,
            notes: 'Manual dip measurement — demonstration data',
          },
        });
      }
      for (const [action, entityType, entityId, ago] of [
        ['SHIFT_OPENED', 'Shift', 'shift-current', 120],
        ['CLOCK_IN', 'Attendance', 'employee-001', 118],
        ['INCIDENT_CREATED', 'Incident', 'incident-pump', 40],
        ['EXPENSE_SUBMITTED', 'Expense', 'expense-pending-1', 25],
        ['SALE_CREATED', 'Sale', `GS-${saleNumber}`, 3],
      ] as const)
        await tx.auditLog.create({
          data: {
            stationId: station.id,
            userId: ago === 118 || ago === 25 ? people[0].userId : owner.id,
            action,
            entityType,
            entityId,
            createdAt: new Date(now.getTime() - ago * 60_000),
          },
        });
    },
    { timeout: 120_000 },
  );
  console.log(
    'Demo station seeded: owner admin / Admin123!; employee001–003 / Employee123!. Temporary passwords must be changed on first sign-in.',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed()
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
