import { useState } from 'react';
import { CalendarDays, CircleCheck, Wallet } from 'lucide-react';
import { useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { Shift, ShiftSummary } from '../lib/types';
import { Button } from '../components/ui/button';
import { StatusBadge } from '../components/ui/badge';
import { Card } from '../components/ui/card';
import { Modal } from '../components/ui/dialog';
import {
  DataTable,
  DetailList,
  Notice,
  PageHeader,
  Person,
  QueryState,
  SectionLink,
  StatusFilter,
} from '../components/shared';

function ShiftDetails({ shift }: { shift: Shift }) {
  const [open, setOpen] = useState(false);
  const fmt = useFormat();
  const query = useApi<ShiftSummary>(`/shifts/${shift.id}/summary`, open);
  const summary = query.data;
  const expectedCashMinor =
    shift.status === 'COMPLETED'
      ? (shift.expectedCashMinor ?? summary?.expectedCashMinor)
      : summary?.expectedCashMinor;
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        View record
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={shift.name}
        description="Historical shift record. New attendance and sales do not require a shift."
      >
        <QueryState
          pending={query.isPending}
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        >
          {summary && (
            <>
              <DetailList
                items={[
                  ['Status', <StatusBadge status={shift.status} />],
                  ['Start', `${fmt.date(shift.startsAt)} · ${fmt.time(shift.startsAt)}`],
                  ['End', `${fmt.date(shift.endsAt)} · ${fmt.time(shift.endsAt)}`],
                  ['Responsible', shift.responsibleEmployee?.user.fullName || 'Not opened'],
                  ['Opening float', fmt.money(shift.openingCashMinor)],
                  ['Total sales', fmt.money(summary.salesMinor)],
                  ['Cash sales', fmt.money(summary.cashSalesMinor)],
                  ['Card sales', fmt.money(summary.cardSalesMinor)],
                  [
                    'Credit / other sales',
                    fmt.money(summary.creditSalesMinor + summary.otherSalesMinor),
                  ],
                  ['Cash refunds', fmt.money(summary.cashRefundsMinor)],
                  ['Approved till expenses', fmt.money(summary.cashExpensesMinor)],
                  ['Cash withdrawals', fmt.money(summary.cashWithdrawalsMinor)],
                  ['Expected cash', <strong>{fmt.money(expectedCashMinor)}</strong>],
                  [
                    'Counted cash',
                    shift.actualCashMinor == null
                      ? 'Not recorded'
                      : fmt.money(shift.actualCashMinor),
                  ],
                  [
                    'Discrepancy',
                    shift.discrepancyMinor == null
                      ? 'Not recorded'
                      : fmt.money(shift.discrepancyMinor),
                  ],
                  ['Explanation', shift.discrepancyExplanation || 'None recorded'],
                ]}
              />
              {!!summary.pendingExpenseCount && (
                <Notice title="Historical pending expenses">
                  {summary.pendingExpenseCount} till expense records were pending for this shift.
                </Notice>
              )}
              {shift.notes && <Notice title="Recorded notes">{shift.notes}</Notice>}
            </>
          )}
        </QueryState>
      </Modal>
    </>
  );
}

export function ShiftsPage() {
  const fmt = useFormat();
  const query = useApi<Shift[]>('/shifts');
  const [status, setStatus] = useState('');
  const rows = (query.data || []).filter((shift) => !status || shift.status === status);
  return (
    <>
      <PageHeader
        eyebrow="ARCHIVE"
        title="Historical shifts"
        description="Previous schedules and cash records are preserved for reference. Daily work now uses clock-in and clock-out attendance."
        actions={<SectionLink to="/attendance">View attendance</SectionLink>}
      />
      <div className="mini-stats">
        <Card>
          <span>
            <CalendarDays size={15} />
            Scheduled records
          </span>
          <strong>{query.data?.filter((shift) => shift.status === 'SCHEDULED').length || 0}</strong>
        </Card>
        <Card>
          <span>
            <Wallet size={15} />
            Unclosed records
          </span>
          <strong>
            {query.data?.filter((shift) => ['ACTIVE', 'HANDOVER_PENDING'].includes(shift.status))
              .length || 0}
          </strong>
        </Card>
        <Card>
          <span>
            <CircleCheck size={15} />
            Completed records
          </span>
          <strong>{query.data?.filter((shift) => shift.status === 'COMPLETED').length || 0}</strong>
        </Card>
      </div>
      <QueryState
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      >
        <DataTable
          rows={rows}
          keyOf={(shift) => shift.id}
          searchText={(shift) =>
            `${shift.name} ${shift.assignments.map((assignment) => assignment.employee.user.fullName).join(' ')}`
          }
          placeholder="Search historical shifts…"
          filters={
            <StatusFilter
              value={status}
              onChange={setStatus}
              options={['SCHEDULED', 'ACTIVE', 'HANDOVER_PENDING', 'COMPLETED', 'CANCELLED']}
            />
          }
          columns={[
            {
              key: 'name',
              label: 'Shift',
              render: (shift) => (
                <span className="stacked-cell font-medium">
                  {shift.name}
                  <small>{fmt.date(shift.startsAt)}</small>
                </span>
              ),
            },
            {
              key: 'time',
              label: 'Recorded schedule',
              render: (shift) => (
                <span className="stacked-cell">
                  {fmt.date(shift.startsAt)} · {fmt.time(shift.startsAt)}
                  <small>
                    to {fmt.date(shift.endsAt)} · {fmt.time(shift.endsAt)}
                  </small>
                </span>
              ),
            },
            {
              key: 'team',
              label: 'Assigned team',
              render: (shift) => (
                <div className="assigned-names">
                  {shift.assignments
                    .map((assignment) => assignment.employee.user.fullName)
                    .join(', ')}
                </div>
              ),
            },
            {
              key: 'responsible',
              label: 'Responsible',
              render: (shift) =>
                shift.responsibleEmployee ? (
                  <Person name={shift.responsibleEmployee.user.fullName} />
                ) : (
                  <span className="muted">Not opened</span>
                ),
            },
            {
              key: 'status',
              label: 'Recorded status',
              render: (shift) => <StatusBadge status={shift.status} />,
            },
            { key: 'actions', label: '', render: (shift) => <ShiftDetails shift={shift} /> },
          ]}
        />
      </QueryState>
    </>
  );
}
