import { Link, useParams } from 'react-router';
import { ArrowRight, KeyRound, ShieldCheck, UserRound } from 'lucide-react';
import { useAuth, useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { Attendance, Employee, Incident, Sale, Shift, Task } from '../lib/types';
import { attendanceDuration } from '../lib/attendance';
import { dateInput, titleCase } from '../lib/utils';
import { ActionDialog, type Field } from '../components/forms';
import { Badge, StatusBadge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import {
  Avatar,
  BackLink,
  DataTable,
  DetailList,
  Notice,
  PageHeader,
  Person,
  QueryState,
  SectionLink,
} from '../components/shared';
import { PasswordForm } from './auth';

function employeeFields(owner: boolean, employee?: Employee): Field[] {
  return [
    { name: 'fullName', label: 'Full name', required: true, defaultValue: employee?.user.fullName },
    { name: 'username', label: 'Username', required: true, defaultValue: employee?.user.username },
    {
      name: 'email',
      label: 'Email',
      type: 'email',
      defaultValue: employee?.user.email || '',
      includeEmpty: true,
    },
    { name: 'phone', label: 'Phone', defaultValue: employee?.phone || '', includeEmpty: true },
    {
      name: 'role',
      label: 'Access role',
      type: 'select',
      required: true,
      options: (owner ? ['EMPLOYEE', 'MANAGER', 'OWNER'] : ['EMPLOYEE']).map((value) => ({
        value,
        label: titleCase(value),
      })),
      defaultValue: employee?.user.role || 'EMPLOYEE',
    },
    {
      name: 'employeeCode',
      label: 'Employee code',
      required: true,
      defaultValue: employee?.employeeCode,
    },
    {
      name: 'position',
      label: 'Position',
      required: true,
      defaultValue: employee?.position || 'Station attendant',
    },
    {
      name: 'startDate',
      label: 'Start date',
      type: 'date',
      required: true,
      defaultValue: dateInput(employee?.startDate || new Date()),
    },
    ...(!employee
      ? [
          {
            name: 'password',
            label: 'Temporary password',
            type: 'password' as const,
            required: true,
            minLength: 12,
            hint: 'At least 12 characters, with uppercase, lowercase, a number and a symbol. Must be changed at first sign-in.',
            wide: true,
          },
        ]
      : [
          {
            name: 'isActive',
            label: 'Account is active',
            type: 'checkbox' as const,
            defaultValue: employee.user.isActive,
          },
        ]),
    {
      name: 'notes',
      label: 'Private management notes',
      type: 'textarea',
      defaultValue: employee?.notes || '',
      includeEmpty: true,
    },
  ];
}
export function EmployeesPage() {
  const { user } = useAuth();
  const query = useApi<Employee[]>('/employees');
  const owner = user?.role === 'OWNER';
  return (
    <>
      <PageHeader
        eyebrow="MANAGEMENT"
        title="Your station team"
        description="Good operations start with great people. Keep your team connected."
        actions={
          <ActionDialog
            title="Add team member"
            endpoint="/employees"
            fields={employeeFields(owner)}
            description="Create an individual account. Temporary passwords must be changed at first sign-in."
          />
        }
      />
      <div className="mini-stats">
        <Card>
          <span>Team members</span>
          <strong>{query.data?.length || 0}</strong>
        </Card>
        <Card>
          <span>Active accounts</span>
          <strong>{query.data?.filter((employee) => employee.user.isActive).length || 0}</strong>
        </Card>
        <Card>
          <span>Managers & owners</span>
          <strong>
            {query.data?.filter((employee) => employee.user.role !== 'EMPLOYEE').length || 0}
          </strong>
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
          rows={query.data || []}
          keyOf={(employee) => employee.id}
          searchText={(employee) =>
            `${employee.user.fullName} ${employee.user.username} ${employee.employeeCode} ${employee.position}`
          }
          placeholder="Search your team…"
          columns={[
            {
              key: 'person',
              label: 'Team member',
              render: (employee) => (
                <Person
                  name={employee.user.fullName}
                  detail={employee.user.email || employee.user.username}
                />
              ),
            },
            {
              key: 'code',
              label: 'Employee code',
              render: (employee) => <span className="mono">{employee.employeeCode}</span>,
            },
            { key: 'position', label: 'Position', render: (employee) => employee.position },
            {
              key: 'role',
              label: 'Access',
              render: (employee) => (
                <Badge tone={employee.user.role === 'OWNER' ? 'blue' : 'neutral'}>
                  {titleCase(employee.user.role)}
                </Badge>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              render: (employee) => (
                <Badge tone={employee.user.isActive ? 'green' : 'neutral'}>
                  {employee.user.isActive ? 'Active' : 'Inactive'}
                </Badge>
              ),
            },
            {
              key: 'actions',
              label: '',
              render: (employee) =>
                user?.role !== 'OWNER' && employee.user.role === 'OWNER' ? (
                  <span className="muted small">Owner account</span>
                ) : (
                  <Button asChild variant="ghost" size="sm">
                    <Link to={`/employees/${employee.id}`}>
                      View profile
                      <ArrowRight size={14} />
                    </Link>
                  </Button>
                ),
            },
          ]}
        />
      </QueryState>
    </>
  );
}
interface EmployeeDetails {
  employee: Employee;
  stats: Record<string, number>;
  attendance: Attendance[];
  shifts: Shift[];
  sales: Sale[];
  incidents: Incident[];
  tasks: Task[];
}
export function EmployeeDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const fmt = useFormat();
  const query = useApi<EmployeeDetails>(`/employees/${id}`);
  const employee = query.data?.employee;
  const editable = user?.role === 'OWNER' || employee?.user.role === 'EMPLOYEE';
  return (
    <>
      <BackLink to="/employees">Back to team</BackLink>
      <QueryState
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      >
        {employee && (
          <>
            <PageHeader
              eyebrow={employee.employeeCode}
              title={employee.user.fullName}
              description={`${employee.position} · ${titleCase(employee.user.role)}`}
              actions={
                editable && (
                  <>
                    {employee.userId !== user?.id && (
                      <ActionDialog
                        title="Reset temporary password"
                        trigger={
                          <>
                            <KeyRound size={15} />
                            Reset password
                          </>
                        }
                        variant="outline"
                        endpoint={`/employees/${employee.id}/reset-password`}
                        fields={[
                          {
                            name: 'password',
                            label: 'New temporary password',
                            type: 'password',
                            required: true,
                            minLength: 12,
                          },
                        ]}
                        description="All existing sessions will be invalidated. The employee must change this password at next sign-in."
                      />
                    )}
                    <ActionDialog
                      title="Edit team member"
                      method="PATCH"
                      endpoint={`/employees/${employee.id}`}
                      fields={employeeFields(user?.role === 'OWNER', employee)}
                    />
                  </>
                )
              }
            />
            <div className="profile-layout">
              <Card className="profile-summary">
                <CardContent>
                  <Avatar name={employee.user.fullName} size="lg" />
                  <h2>{employee.user.fullName}</h2>
                  <p className="muted">{employee.position}</p>
                  <Badge tone={employee.user.isActive ? 'green' : 'neutral'}>
                    {employee.user.isActive ? 'Active account' : 'Inactive account'}
                  </Badge>
                  <DetailList
                    items={[
                      ['Username', employee.user.username],
                      ['Email', employee.user.email || 'Not provided'],
                      ['Phone', employee.phone || 'Not provided'],
                      ['Employee code', employee.employeeCode],
                      ['Joined', fmt.date(employee.startDate)],
                      [
                        'Password status',
                        employee.user.mustChangePassword ? 'Change required' : 'Up to date',
                      ],
                    ]}
                  />
                  {employee.notes && <Notice title="Management notes">{employee.notes}</Notice>}
                </CardContent>
              </Card>
              <div className="profile-main">
                <Card>
                  <CardHeader>
                    <CardTitle>Recent attendance</CardTitle>
                    <SectionLink to="/attendance">View attendance history</SectionLink>
                  </CardHeader>
                  <DataTable
                    rows={query.data?.attendance || []}
                    keyOf={(record) => record.id}
                    pageSize={5}
                    columns={[
                      { key: 'date', label: 'Date', render: (record) => fmt.date(record.clockIn) },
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
                        key: 'hours',
                        label: 'Duration',
                        render: attendanceDuration,
                      },
                    ]}
                  />
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle>Historical shifts</CardTitle>
                  </CardHeader>
                  <DataTable
                    rows={query.data?.shifts || []}
                    keyOf={(shift) => shift.id}
                    pageSize={5}
                    columns={[
                      { key: 'name', label: 'Shift', render: (shift) => shift.name },
                      {
                        key: 'date',
                        label: 'Start',
                        render: (shift) => fmt.dateTime(shift.startsAt),
                      },
                      { key: 'end', label: 'End', render: (shift) => fmt.dateTime(shift.endsAt) },
                      {
                        key: 'status',
                        label: 'Status',
                        render: (shift) => <StatusBadge status={shift.status} />,
                      },
                    ]}
                  />
                </Card>
              </div>
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
export function ProfilePage() {
  const { user } = useAuth();
  const fmt = useFormat();
  const query = useApi<Employee>('/employees/me', !!user?.employeeId);
  const employee = query.data;
  return (
    <>
      <PageHeader
        eyebrow="MY ACCOUNT"
        title="Your profile"
        description="Your station identity and account security, in one place."
      />
      <div className="profile-layout">
        <Card className="profile-summary">
          <CardContent>
            <Avatar name={user?.fullName || 'User'} size="lg" />
            <h2>{user?.fullName}</h2>
            <p className="muted">{titleCase(user?.role || '')}</p>
            <Badge tone="green">
              <ShieldCheck size={12} />
              Active account
            </Badge>
            <DetailList
              items={[
                ['Username', user?.username],
                ['Email', user?.email || 'Not provided'],
                ['Employee code', employee?.employeeCode || '—'],
                ['Position', employee?.position || '—'],
                ['Phone', employee?.phone || 'Not provided'],
                ['Start date', fmt.date(employee?.startDate)],
              ]}
            />
            <Notice>Contact your manager to update your personal details.</Notice>
          </CardContent>
        </Card>
        <Card className="security-card">
          <CardHeader>
            <div>
              <CardTitle>
                <ShieldCheck size={19} />
                Account security
              </CardTitle>
              <p className="muted small">
                Keep your station account protected with a unique password.
              </p>
            </div>
          </CardHeader>
          <CardContent>
            <PasswordForm />
            <div className="profile-security-note">
              <UserRound size={15} />
              <span>Your individual account keeps every recorded action accountable.</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
