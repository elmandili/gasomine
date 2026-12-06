import { useState } from 'react';
import { CalendarDays, LoaderCircle, LogIn, LogOut, Timer } from 'lucide-react';
import { useAuth, useFormat, useStation } from '../contexts/auth';
import { useAction, useApi } from '../lib/api';
import type { Attendance, AttendanceRequest } from '../lib/types';
import { attendanceDuration, attendanceMinutes } from '../lib/attendance';
import { zonedInput } from '../lib/utils';
import { ActionDialog } from '../components/forms';
import { Badge, StatusBadge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input, Select } from '../components/ui/input';
import { DataTable, Notice, PageHeader, Person, QueryState } from '../components/shared';

export function ClockActions({
  attendance,
  prominent = false,
  disabled = false,
}: {
  attendance: Attendance[];
  prominent?: boolean;
  disabled?: boolean;
}) {
  const { user } = useAuth();
  const current = attendance.find(
    (record) => record.employeeId === user?.employeeId && !record.clockOut,
  );
  const action = useAction(current ? 'Departure recorded' : 'Arrival recorded');
  if (!user?.employeeId) return null;
  return (
    <div className={`clock-actions ${prominent ? 'clock-prominent' : ''}`}>
      {current && (
        <Badge tone="green">
          <span className="live-dot" />
          Clocked in
        </Badge>
      )}
      <Button
        disabled={disabled || action.isPending}
        onClick={() =>
          action.mutate({ path: current ? '/attendance/clock-out' : '/attendance/clock-in' })
        }
      >
        {action.isPending ? (
          <LoaderCircle size={16} className="animate-spin" />
        ) : current ? (
          <LogOut size={16} />
        ) : (
          <LogIn size={16} />
        )}
        {current ? 'Clock out' : 'Clock in'}
      </Button>
    </div>
  );
}
export function AttendancePage() {
  const { user } = useAuth();
  const fmt = useFormat();
  const station = useStation();
  const management = user?.role !== 'EMPLOYEE';
  const query = useApi<Attendance[]>('/attendance');
  const [employeeId, setEmployeeId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState('');
  const timezone = station?.timezone || 'Africa/Casablanca';
  const records = [...(query.data || [])].sort((a, b) => b.clockIn.localeCompare(a.clockIn));
  const open = records.filter((record) => !record.clockOut);
  const employees = [
    ...new Map(records.map((record) => [record.employeeId, record.employee])).values(),
  ].sort((a, b) => a.user.fullName.localeCompare(b.user.fullName));
  const filtered = records.filter((record) => {
    const day = zonedInput(record.clockIn, timezone).slice(0, 10);
    return (
      (!employeeId || record.employeeId === employeeId) &&
      (!from || day >= from) &&
      (!to || day <= to) &&
      (!status || (status === 'OPEN' ? !record.clockOut : !!record.clockOut))
    );
  });
  return (
    <>
      <PageHeader
        eyebrow="OPERATIONS"
        title={management ? 'Attendance' : 'My attendance'}
        description="Clock in when you arrive and clock out when you leave. Both times are recorded automatically."
        actions={<ClockActions attendance={records} disabled={query.isPending || !!query.error} />}
      />
      <div className="mini-stats">
        <Card>
          <span>
            <Timer size={15} />
            Currently clocked in
          </span>
          <strong>{open.length}</strong>
        </Card>
        <Card>
          <span>
            <CalendarDays size={15} />
            Attendance records
          </span>
          <strong>{records.length}</strong>
        </Card>
        <Card>
          <span>
            <LogOut size={15} />
            Completed attendance
          </span>
          <strong>
            {(records.reduce((sum, record) => sum + attendanceMinutes(record), 0) / 60).toFixed(1)}{' '}
            h
          </strong>
        </Card>
      </div>
      <div className="section-heading">
        <div>
          <h2>Attendance history</h2>
          <p className="muted small">
            Arrival and departure are shown in station time · {timezone}.
          </p>
        </div>
      </div>
      <QueryState
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      >
        <DataTable
          rows={filtered}
          keyOf={(record) => record.id}
          searchText={(record) =>
            `${record.employee.user.fullName} ${record.employee.employeeCode} ${fmt.date(record.clockIn)} ${record.clockOut ? fmt.date(record.clockOut) : ''} ${zonedInput(record.clockIn, timezone).slice(0, 10)}`
          }
          placeholder={management ? 'Search employee or date…' : 'Search attendance dates…'}
          emptyTitle={records.length ? 'No attendance records match' : 'No attendance records yet'}
          filters={
            <>
              {management && (
                <Select
                  aria-label="Filter by employee"
                  value={employeeId}
                  onChange={(event) => setEmployeeId(event.target.value)}
                >
                  <option value="">All employees</option>
                  {employees.map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.user.fullName}
                    </option>
                  ))}
                </Select>
              )}
              <label className="row-actions muted small">
                From
                <Input
                  type="date"
                  aria-label="Arrival date from"
                  value={from}
                  max={to || undefined}
                  onChange={(event) => setFrom(event.target.value)}
                />
              </label>
              <label className="row-actions muted small">
                To
                <Input
                  type="date"
                  aria-label="Arrival date to"
                  value={to}
                  min={from || undefined}
                  onChange={(event) => setTo(event.target.value)}
                />
              </label>
              <Select
                aria-label="Filter attendance status"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="">All attendance</option>
                <option value="OPEN">Clocked in</option>
                <option value="CLOSED">Completed</option>
              </Select>
              {(employeeId || from || to || status) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEmployeeId('');
                    setFrom('');
                    setTo('');
                    setStatus('');
                  }}
                >
                  Clear filters
                </Button>
              )}
            </>
          }
          columns={[
            ...(management
              ? [
                  {
                    key: 'employee',
                    label: 'Team member',
                    render: (record: Attendance) => (
                      <Person
                        name={record.employee.user.fullName}
                        detail={record.employee.employeeCode}
                      />
                    ),
                  },
                ]
              : []),
            {
              key: 'date',
              label: 'Date',
              render: (record) => fmt.date(record.clockIn),
            },
            {
              key: 'in',
              label: 'Arrival',
              render: (record) => (
                <span className="stacked-cell">
                  {fmt.time(record.clockIn)}
                  <small>{fmt.date(record.clockIn)}</small>
                </span>
              ),
            },
            {
              key: 'out',
              label: 'Departure',
              render: (record) =>
                record.clockOut ? (
                  <span className="stacked-cell">
                    {fmt.time(record.clockOut)}
                    <small>{fmt.date(record.clockOut)}</small>
                  </span>
                ) : (
                  <Badge tone="green">Clocked in</Badge>
                ),
            },
            {
              key: 'work',
              label: 'Duration',
              render: attendanceDuration,
            },
            {
              key: 'action',
              label: '',
              render: (record) =>
                management && (user?.role === 'OWNER' || record.employee.user.role !== 'OWNER') ? (
                  <ActionDialog
                    title="Correct attendance"
                    trigger="Correct"
                    variant="ghost"
                    size="sm"
                    endpoint={`/attendance/${record.id}`}
                    method="PATCH"
                    fields={[
                      {
                        name: 'clockIn',
                        label: 'Clock in',
                        type: 'datetime-local',
                        required: true,
                        defaultValue: record.clockIn,
                      },
                      {
                        name: 'clockOut',
                        label: 'Clock out',
                        type: 'datetime-local',
                        defaultValue: record.clockOut || '',
                      },
                      {
                        name: 'reason',
                        label: 'Reason for correction',
                        type: 'textarea',
                        required: true,
                        minLength: 3,
                      },
                    ]}
                    description="Corrections require a reason and are permanently recorded in the audit trail."
                  />
                ) : null,
            },
          ]}
        />
      </QueryState>
      {management && <HistoricalAttendanceRequests />}
    </>
  );
}

function HistoricalAttendanceRequests() {
  const fmt = useFormat();
  const [expanded, setExpanded] = useState(false);
  const requests = useApi<AttendanceRequest[]>('/attendance/requests', expanded);
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="subheading">Historical absence & correction requests</summary>
      {expanded && (
        <QueryState pending={requests.isPending} error={requests.error}>
          <DataTable
            rows={requests.data || []}
            keyOf={(request) => request.id}
            columns={[
              {
                key: 'employee',
                label: 'Team member',
                render: (request) => request.employee.user.fullName,
              },
              { key: 'type', label: 'Type', render: (request) => <Badge>{request.type}</Badge> },
              {
                key: 'period',
                label: 'Requested period',
                render: (request) => (
                  <span className="stacked-cell">
                    {fmt.dateTime(request.startsAt)}
                    <small>to {fmt.dateTime(request.endsAt)}</small>
                  </span>
                ),
              },
              {
                key: 'reason',
                label: 'Reason',
                render: (request) => <span className="wrap-cell">{request.reason}</span>,
              },
              {
                key: 'status',
                label: 'Status',
                render: (request) => (
                  <span className="stacked-cell">
                    <StatusBadge status={request.status} />
                    {request.reviewNote && <small>{request.reviewNote}</small>}
                  </span>
                ),
              },
              {
                key: 'review',
                label: '',
                render: (request) =>
                  request.status === 'PENDING' ? (
                    <ActionDialog
                      title="Review attendance request"
                      trigger="Review"
                      variant="outline"
                      size="sm"
                      endpoint={`/attendance/requests/${request.id}`}
                      method="PATCH"
                      fields={[
                        {
                          name: 'status',
                          label: 'Decision',
                          type: 'select',
                          required: true,
                          options: [
                            { value: 'APPROVED', label: 'Approve' },
                            { value: 'REJECTED', label: 'Reject' },
                          ],
                        },
                        { name: 'reviewNote', label: 'Review note', type: 'textarea' },
                      ]}
                    >
                      <Notice>
                        {request.employee.user.fullName}: {request.reason}
                      </Notice>
                    </ActionDialog>
                  ) : null,
              },
            ]}
          />
        </QueryState>
      )}
    </details>
  );
}
