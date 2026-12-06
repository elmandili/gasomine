# Internal API contract

All paths are relative to `/api`; JSON success responses are direct objects/arrays (not an envelope). Errors: `{message, errors?}` with appropriate HTTP status. Fetch uses same-origin credentials. Mutating requests require JSON and `X-GSMS-Request: 1`, including `{}` for otherwise bodyless POST actions and backup downloads; cross-origin writes are rejected. Authenticated routes are mounted after `requireAuth`.

## Common representation

- `AuthUser`: id, stationId, username, email, fullName, role, isActive, mustChangePassword, employeeId, sessionVersion.
- API money fields use integers with `Minor` suffix. Quantities use integers `Ml`. Prices use `TenThousandths` suffix. Forms submit decimal **strings** (`amount`, `liters`, `price`, `openingCash`, `actualCash`, `cash`, etc.). Backend is authoritative.
- Employee lists include `user: {id, fullName, username, email, role, isActive, mustChangePassword}`; never password hashes.
- All lists are arrays; includes specified below. Mutations return the persisted object. Every module exports its router from `<module>.routes.ts`. Parent mounts e.g. `/attendance`, so routes use `/`, `/:id`.

## Auth and shared data

- POST `/auth/login` {login,password,remember:boolean} -> AuthUser; POST `/auth/logout`; GET `/auth/me` -> AuthUser.
- POST `/auth/change-password` {currentPassword,newPassword} -> AuthUser.
- GET `/settings/public` -> Station + `expenseCategories: string[]` (for any signed-in role).
- GET `/employees` -> Employee[] (manager/owner). GET `/employees/me` -> own Employee with user.
- GET `/employees/directory` -> {id,fullName,position}[] (all roles, no private data).
- POST `/employees` {fullName,username,email?,password,role,employeeCode,phone?,position,startDate,notes?}.
- PATCH `/employees/:id` same fields except password, all optional; POST `/:id/reset-password` {password}.
- Deactivation returns 409 while the employee is the designated incoming participant in a pending handover; resolve the confirmation first.
- GET `/employees/:id` -> {employee, stats, attendance, shifts, sales, incidents, tasks}.

## Attendance

- GET `/attendance` -> Attendance[] including employee.user (safe select), shift, breaks; employees restricted to self.
- Normal workflow: POST `/attendance/clock-in` {}; POST `/attendance/clock-out` {}. Timestamps are server-generated. Clock-out never requires a shift close or handover; duplicate/open-session guards still apply.
- For legacy integrations only, clock-in still accepts `{shiftId?}` with assignment/active-shift validation; `/attendance/break/start` and `/attendance/break/end` remain supported. Normal screens expose only clock-in/out.
- PATCH `/attendance/:id` {clockIn,clockOut?,reason} managers only; no owner employee changes by managers.
- GET `/attendance/requests` -> AttendanceRequest[] incl employee.user. POST `/attendance/requests` {type:ABSENCE|CORRECTION,startsAt,endsAt,reason}; PATCH `/attendance/requests/:id` {status:APPROVED|REJECTED,reviewNote?}. Corrections are requests, not silent changes.

## Historical shifts / legacy compatibility

- GET `/shifts` -> Shift[] incl assignments.employee.user, responsibleEmployee.user. Employees assigned only.
- POST `/shifts` {name,startsAt,endsAt,employeeIds:string[],notes?}; PATCH `/:id` scheduled shifts only same optional fields; POST `/:id/cancel` {reason}.
- POST `/:id/open` {openingCash}; POST `/:id/close` {actualCash,explanation?,confirm:true}; GET `/:id/summary` -> {shift,salesMinor,cashSalesMinor,cardSalesMinor,creditSalesMinor,otherSalesMinor,cashRefundsMinor,cashExpensesMinor,cashWithdrawalsMinor,expectedCashMinor,pendingExpenseCount,pendingExpenses}. The count includes all pending till expenses; detail records are self-only for employees and complete for management. Closure checks the total count, even when coworker details are hidden.
- POST `/:id/cash-withdrawal` {amount,reason} managers only. POST `/:id/explanation` {reason} managers for recorded discrepancies (audited).

## Tasks

- GET `/tasks` -> Task[] incl assignments.employee.user, completions, shift; employees only assigned, own assignment/completion.
- POST `/tasks` {title,instructions?,priority,dueAt?,employeeIds:string[],shiftId?,checklist:string[],referenceImage?}; PATCH `/:id` {status?,employeeIds?,title?,instructions?,priority?,dueAt?} managers.
- POST `/:id/progress` {status:IN_PROGRESS|COMPLETED,comment?,notes?,checklist:string[],evidenceImage?}; employees update own assignment; completion validates required checklist items. Partial progress persists in `assignments[].checklistJson` and the parsed `assignments[].checklist` field.
- PATCH `/tasks/:id` also accepts `{shiftId,employeeIds?,dueAt?}` for an audited transfer of unfinished tasks. Managers can cancel unfinished historical tasks without modifying completed evidence or a financial snapshot.
- GET `/tasks/templates` -> TaskTemplate[]; POST `/tasks/templates` {name,instructions?,checklist:string[],recurrence:MANUAL|DAILY|WEEKLY}; PATCH `/tasks/templates/:id` optional same fields + isActive.
- POST `/tasks/templates/:id/assign` {employeeIds:string[],shiftId?,dueAt?}.

## Historical handovers / legacy compatibility

- GET `/handovers` -> Handover[] incl shift, outgoingEmployee.user, incomingEmployee.user, confirmations (self participants only for employees).
- GET `/handovers/eligible?shiftId=...` -> `{employee,sameShift,shift}[]`; incoming employees must be assigned to the same shift or an adjacent successor within 12 hours.
- POST `/handovers` {shiftId,incomingEmployeeId,cash,notes,pendingTasks?,unresolvedIssues?,equipmentProblems?}. Sets shift HANDOVER_PENDING; outgoing is responsible employee.
- POST `/:id/confirm` {accepted:boolean,cash,notes?}, only designated incoming; no edits after acceptance.
- POST `/:id/retire` {reason}, owner/manager only: retire an obsolete unconfirmed `PENDING` handover whose shift is `HANDOVER_PENDING`. Sets handover `REJECTED` and legacy shift `ACTIVE`, audits both transitions, notifies participants, preserves cash amounts, and creates no employee confirmation. Refuses foreign-station, accepted/completed handover, and closed-shift records. This archive-only administrative action can unblock incoming-employee deactivation without restoring a daily handover requirement.

## Fuel / inventory

- GET `/fuel-types` -> FuelType[] (all roles); POST `/fuel-types` {name,price,color?}; PATCH `/:id` {name?,price?,color?,isActive?} owner price administration, manager read only.
- GET `/sales` -> Sale[] incl fuelType, employee.user, nullable shift, reversal; own for employees; filters from,to,employeeId,shiftId,fuelTypeId,paymentMethod,search. GET `/sales/export` CSV managers. All sales, including those without shifts, are station-scoped directly through employee/fuel/tank and included in dashboard, sales reports, search, and exports.
- POST `/sales/preview` {fuelTypeId,liters} -> {volumeMl,unitPriceTenThousandths,totalMinor}.
- POST `/sales` {fuelTypeId,tankId?,liters,paymentMethod,occurredAt?,customer?,notes?,expectedPriceTenThousandths?}; server assigns price and actor. No shift or clock-in required; positive quantity, exact total, non-future timestamp, price and stock checks remain. Returns `shiftId: null, shift: null`. Legacy clients may optionally provide `shiftId`, in which case the original assigned/open-shift and timestamp checks still apply.
- POST `/sales/:id/reverse` {reason}; managers/owner only. Standalone sales can be reversed without attendance or a shift; original row, reason and audit persist, stock is restored, and net revenue excludes the sale. `refundFromShiftId` is null for standalone sales; this does not process an external refund. Historical shift-linked sales require an active original shift and sufficient till cash; completed snapshots remain immutable.
- GET `/inventory` -> tank[] incl fuelType, theoreticalStockMl, latestMeasurement, deliveries, adjustments.
- POST `/inventory/tanks` {name,fuelTypeId,capacity,openingStock,minimumStock} liters strings.
- PATCH `/inventory/tanks/:id` {name?,capacity?,minimumStock?,isActive?}; manager/owner only, bounds-checked and audited. Opening inventory and fuel type cannot be silently rewritten.
- POST `/inventory/deliveries` {tankId,supplier,liters,cost,deliveredAt,notes?}.
- POST `/inventory/measurements` {tankId,liters,measuredAt,notes?}.
- POST `/inventory/adjustments` {tankId,liters:signed decimal string,reason}.

## Expenses / incidents

- GET `/expenses` -> Expense[] incl employee.user, shift, approval. Own for employee.
- POST `/expenses` {category,description,amount,paymentMethod,paidFromTill:boolean,spentAt,shiftId?,receiptImage?}; actor employee required; ordinary submissions use `paidFromTill: false` without `shiftId`. Legacy till-only submissions require CASH and an active assigned shift.
- POST `/:id/review` {status:APPROVED|REJECTED,reason?}; manager, cannot self-approve, reject needs reason; approved till expense forbidden after close.
- GET `/incidents` -> Incident[] incl employee.user, assignedEmployee.user, shift, comments; employees own or assigned.
- POST `/incidents` {category,title,description,priority,occurredAt,shiftId?,image?}.
- PATCH `/:id` {status?,assignedEmployeeId?,resolution?} managers; POST `/:id/comments` {comment} participants/managers.

## Management

- GET `/dashboard?period=week|month&date=YYYY-MM-DD` -> {station, date, stats:{revenueMinor,volumeMl,transactions,activeEmployees,onShift,pendingTasks,pendingExpenses,openIncidents,discrepancyMinor,cashMinor,cardMinor,otherMinor,creditMinor,expensesMinor},previous:{revenueMinor,volumeMl,transactions},revenueTrend:[{date,label,revenueMinor,volumeMl,expensesMinor}],fuelSales:[{id,name,color,revenueMinor,volumeMl,percentage}],payments:[{name,valueMinor,count}],inventory:[...tank with theoreticalStockMl],recentSales:[...],onDuty:[...attendance with employee.user,shift],recentActivity:[...audit with user safe],alerts:[{title,message,priority,link}],upcomingShifts:[...]} managers only.
- GET `/reports?type=daily|weekly|monthly|fuel|attendance|shifts|cash|expenses|inventory|incidents|tasks&from=&to=` -> {title,columns:[{key,label}],rows:Record<string,string|number>[],summary:{revenueMinor,operatingExpensesMinor,fuelPurchasesMinor,grossProfitMinor:null,netProfitMinor:null},note}. GET `/reports/export` same params CSV.
- GET `/audit?search=&from=&to=` -> AuditLog[] incl safe user; owner only.
- GET `/settings` -> Station + expenseCategories + taskTemplates; PATCH `/settings` {name,address,country,currency,timezone,lateGraceMinutes,dailyWorkMinutes,cashDiscrepancyThresholdMinor,expenseCategories:string[]} owner only.
- GET `/notifications`; POST `/notifications/read-all`; POST `/notifications/:id/read`.
- GET `/announcements` -> Announcement[] + acknowledged:boolean; POST `/announcements` {title,message,important,targetRole?,targetUserIds?:string[]}; POST `/:id/acknowledge`.
- POST `/uploads` {dataUrl:string} -> {path:string}; max 2 MB jpeg/png/webp, access-controlled image GET `/uploads/:name`.
- POST `/admin/backup` -> SQLite download (owner); restore is offline CLI only.
- GET `/search?q=` -> {label,description,link}[] role scoped.

## Shared backend modules

`db.ts`: prisma, Db, transaction(callback) serializes local writes and runs a Prisma transaction. `types.ts`: AuthUser, Request.user augmentation. `middleware/auth.ts`: requireAuth, requireRole. `utils/errors.ts`: assert(condition,message,status=400), AppError(status,message). `utils/precision.ts`: scaled(str,digits,allowNegative=false), money(str), liters(str,allowNegative=false), unitPrice(str), saleTotal(ml,price), decimal(integer,digits). `utils/audit.ts`: audit(tx,actor,action,entityType,entityId,before?,after?,reason?), notify(tx,userId,title,message,link?), notifyManagers(tx,stationId,title,message,link?). `utils/validation.ts`: id,text,reason,decimalInput,isoDate,paymentMethod,priority. Use `.js` relative imports (NodeNext).
