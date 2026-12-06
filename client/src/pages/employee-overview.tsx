import { Link } from 'react-router';
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Fuel,
  Plus,
  Receipt,
  Siren,
  TrendingUp,
} from 'lucide-react';
import { useAuth, useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { Announcement, Attendance, Sale, Task } from '../lib/types';
import { attendanceDuration, attendanceMinutes } from '../lib/attendance';
import { Button } from '../components/ui/button';
import { Badge, StatusBadge } from '../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import {
  Avatar,
  EmptyState,
  FuelLabel,
  PageHeader,
  QueryState,
  SectionLink,
} from '../components/shared';
import { ClockActions } from './attendance';

export function EmployeeOverviewPage() {
  const { user } = useAuth();
  const fmt = useFormat();
  const attendance = useApi<Attendance[]>('/attendance');
  const tasks = useApi<Task[]>('/tasks');
  const sales = useApi<Sale[]>('/sales');
  const announcements = useApi<Announcement[]>('/announcements');
  const ownAttendance = (attendance.data || []).filter(
    (record) => record.employeeId === user?.employeeId,
  );
  const current = ownAttendance.find((record) => !record.clockOut);
  const today = fmt.date(new Date().toISOString());
  const todaySales =
    sales.data?.filter((sale) => !sale.reversal && fmt.date(sale.occurredAt) === today) || [];
  const pendingTasks =
    tasks.data?.filter(
      (task) =>
        !['CANCELLED', 'COMPLETED'].includes(task.status) &&
        (!(task.shiftId || task.shift) ||
          ['ACTIVE', 'HANDOVER_PENDING'].includes(task.shift?.status || '')) &&
        task.assignments.some(
          (a) =>
            a.employeeId === user?.employeeId && !['COMPLETED', 'CANCELLED'].includes(a.status),
        ),
    ) || [];
  const recentAttendance = [...ownAttendance].sort((a, b) => b.clockIn.localeCompare(a.clockIn));

  return (
    <>
      <PageHeader
        eyebrow="YOUR WORKDAY, SIMPLIFIED"
        title={`Hi ${user?.fullName.split(' ')[0] || 'there'}, let’s make it a good day.`}
        description="Clock in on arrival, record your sales, and clock out when you leave."
        actions={
          <Button asChild>
            <Link to="/sales/new">
              <Plus size={17} />
              Record a sale
            </Link>
          </Button>
        }
      />
      <QueryState
        pending={attendance.isPending}
        error={attendance.error}
        retry={() => {
          void attendance.refetch();
        }}
      >
        <Card className="employee-status-card">
          <div className="employee-status-person">
            <Avatar name={user?.fullName || 'User'} size="lg" />
            <div>
              <span className="eyebrow">
                {current ? 'YOU’RE ON THE CLOCK' : 'READY WHEN YOU ARE'}
              </span>
              <h2>{current ? 'Your workday is underway' : 'Start your day with a clock-in'}</h2>
              <p>
                {current
                  ? `Arrived ${fmt.date(current.clockIn)} at ${fmt.time(current.clockIn)}. Clock out when you leave.`
                  : 'Arrival and departure are recorded automatically. No shift setup needed.'}
              </p>
            </div>
          </div>
          <ClockActions prominent attendance={ownAttendance} />
        </Card>
      </QueryState>
      <QueryState
        pending={tasks.isPending || sales.isPending}
        error={tasks.error || sales.error}
        retry={() => {
          void tasks.refetch();
          void sales.refetch();
        }}
      >
        <div className="stats-grid employee-stats">
          <Card className="stat-card">
            <div className="stat-heading">
              <span>My sales today</span>
              <TrendingUp size={18} />
            </div>
            <div className="stat-value">
              {fmt.money(
                todaySales.reduce((sum, sale) => sum + sale.totalMinor, 0),
                0,
              )}
            </div>
            <span className="muted small">{todaySales.length} recorded transactions</span>
          </Card>
          <Card className="stat-card">
            <div className="stat-heading">
              <span>Fuel sold today</span>
              <Fuel size={18} />
            </div>
            <div className="stat-value">
              {fmt.liters(todaySales.reduce((sum, sale) => sum + sale.volumeMl, 0))}
            </div>
            <span className="muted small">Every fill-up counts</span>
          </Card>
          <Card className="stat-card">
            <div className="stat-heading">
              <span>Tasks to complete</span>
              <ClipboardCheck size={18} />
            </div>
            <div className="stat-value">{pendingTasks.length}</div>
            <Link className="section-link" to="/tasks">
              View my tasks
              <ArrowRight size={14} />
            </Link>
          </Card>
          <Card className="stat-card">
            <div className="stat-heading">
              <span>My attendance hours</span>
              <Clock3 size={18} />
            </div>
            <div className="stat-value">
              {(
                ownAttendance.reduce((sum, record) => sum + attendanceMinutes(record), 0) / 60
              ).toFixed(1)}
              <span className="stat-denominator">h</span>
            </div>
            <span className="muted small">Completed arrival-to-departure records</span>
          </Card>
        </div>
        <div className="quick-action-grid">
          {[
            { to: '/sales/new', icon: Fuel, title: 'New sale', detail: 'Record a fill-up' },
            {
              to: '/attendance',
              icon: Clock3,
              title: 'My attendance',
              detail: 'View arrivals & departures',
            },
            {
              to: '/expenses',
              icon: Receipt,
              title: 'Submit expense',
              detail: 'Keep a reliable record',
            },
            {
              to: '/incidents',
              icon: Siren,
              title: 'Report incident',
              detail: 'Keep your team safe',
            },
          ].map((item) => (
            <Link key={item.to} to={item.to} className="quick-action">
              <span>
                <item.icon size={22} />
              </span>
              <div>
                <strong>{item.title}</strong>
                <small>{item.detail}</small>
              </div>
              <ArrowRight size={16} />
            </Link>
          ))}
        </div>
        <div className="employee-overview-grid">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>My recent attendance</CardTitle>
                <p className="muted small">Your arrival and departure history.</p>
              </div>
              <SectionLink to="/attendance">View history</SectionLink>
            </CardHeader>
            <CardContent>
              {recentAttendance.length ? (
                recentAttendance.slice(0, 4).map((record) => (
                  <div className="employee-shift" key={record.id}>
                    <span className="shift-date">
                      <strong>{fmt.date(record.clockIn, { day: 'numeric' })}</strong>
                      <small>{fmt.date(record.clockIn, { month: 'short' })}</small>
                    </span>
                    <div>
                      <strong>
                        Arrived {fmt.date(record.clockIn)} · {fmt.time(record.clockIn)}
                      </strong>
                      <p>
                        {record.clockOut
                          ? `Left ${fmt.date(record.clockOut)} · ${fmt.time(record.clockOut)}`
                          : 'Departure not recorded yet'}
                      </p>
                      <Badge tone={record.clockOut ? 'neutral' : 'green'}>
                        {attendanceDuration(record)}
                      </Badge>
                    </div>
                  </div>
                ))
              ) : (
                <EmptyState
                  title="No attendance recorded yet"
                  description="Clock in when you arrive. Your records will appear here."
                />
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>My task list</CardTitle>
                <p className="muted small">A little progress goes a long way.</p>
              </div>
              <Badge tone="green">{pendingTasks.length} remaining</Badge>
            </CardHeader>
            <CardContent>
              {pendingTasks.length ? (
                <div className="employee-task-list">
                  {pendingTasks.slice(0, 5).map((task) => (
                    <Link to="/tasks" key={task.id}>
                      <span className="task-check-circle">
                        <CheckCircle2 size={18} />
                      </span>
                      <div>
                        <strong>{task.title}</strong>
                        <small>
                          {task.dueAt ? `Due ${fmt.dateTime(task.dueAt)}` : 'No due date'}
                        </small>
                      </div>
                      <StatusBadge status={task.priority} />
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="All clear for now"
                  description="You’ve got no outstanding tasks. Nice work."
                />
              )}
              <SectionLink to="/tasks">Open my tasks</SectionLink>
            </CardContent>
          </Card>
        </div>
        <div className="employee-overview-grid">
          <Card>
            <CardHeader>
              <CardTitle>My latest sales</CardTitle>
              <SectionLink to="/sales">All my sales</SectionLink>
            </CardHeader>
            <CardContent>
              {sales.data?.length ? (
                sales.data.slice(0, 5).map((sale) => (
                  <div key={sale.id} className="employee-sale-row">
                    <FuelLabel name={sale.fuelType.name} color={sale.fuelType.color} />
                    <span>{fmt.liters(sale.volumeMl)}</span>
                    <strong>{fmt.money(sale.totalMinor)}</strong>
                    <small>{fmt.time(sale.occurredAt)}</small>
                  </div>
                ))
              ) : (
                <EmptyState
                  title="Ready for your first sale"
                  description="Your recent transactions will appear here."
                />
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>From your station</CardTitle>
              <SectionLink to="/announcements">All updates</SectionLink>
            </CardHeader>
            <CardContent>
              {announcements.data?.length ? (
                announcements.data.slice(0, 3).map((item) => (
                  <Link to="/announcements" key={item.id} className="employee-announcement">
                    <span>{item.important ? '📌' : '↗'}</span>
                    <div>
                      <strong>{item.title}</strong>
                      <p>
                        {item.message.slice(0, 130)}
                        {item.message.length > 130 ? '…' : ''}
                      </p>
                      <small>{fmt.dateTime(item.createdAt)}</small>
                    </div>
                  </Link>
                ))
              ) : (
                <EmptyState
                  title="No new updates"
                  description="Station announcements will appear here."
                />
              )}
            </CardContent>
          </Card>
        </div>
      </QueryState>
      <div className="employee-day-note">
        <CalendarDays size={15} />
        {today} · One team. One station. A great workday.
      </div>
    </>
  );
}
