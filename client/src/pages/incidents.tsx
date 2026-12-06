import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Siren } from 'lucide-react';
import { useAuth, useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { DirectoryEntry, Incident } from '../lib/types';
import { localInput, titleCase } from '../lib/utils';
import { ActionDialog, priorityOptions, type Field } from '../components/forms';
import { StatusBadge } from '../components/ui/badge';
import { Card } from '../components/ui/card';
import {
  DataTable,
  DetailList,
  DetailsModal,
  PageHeader,
  Person,
  QueryState,
  StatusFilter,
} from '../components/shared';

export function IncidentsPage() {
  const { user } = useAuth();
  const fmt = useFormat();
  const management = user?.role !== 'EMPLOYEE';
  const query = useApi<Incident[]>('/incidents');
  const directory = useApi<DirectoryEntry[]>('/employees/directory');
  const [status, setStatus] = useState('');
  const fields: Field[] = [
    { name: 'title', label: 'Incident title', required: true, minLength: 3 },
    {
      name: 'category',
      label: 'Category',
      type: 'select',
      required: true,
      options: [
        'Fuel pump malfunction',
        'Equipment malfunction',
        'Fuel leakage',
        'Safety issue',
        'Customer complaint',
        'Cash discrepancy',
        'Other',
      ].map((value) => ({ value, label: value })),
    },
    {
      name: 'description',
      label: 'What happened?',
      type: 'textarea',
      required: true,
      minLength: 5,
    },
    {
      name: 'priority',
      label: 'Priority',
      type: 'select',
      required: true,
      options: priorityOptions,
      defaultValue: 'MEDIUM',
    },
    {
      name: 'occurredAt',
      label: 'Occurred at',
      type: 'datetime-local',
      required: true,
      defaultValue: localInput(),
    },
    { name: 'image', label: 'Photo (optional)', type: 'upload' },
  ];
  const rows = query.data || [];
  return (
    <>
      <PageHeader
        eyebrow="OPERATIONS"
        title="Incidents"
        description="Raise a concern, track the response, and help your team stay safe."
        actions={
          user?.employeeId && (
            <ActionDialog title="Report incident" endpoint="/incidents" fields={fields} />
          )
        }
      />
      <div className="mini-stats">
        <Card>
          <span>
            <Siren size={15} />
            Open incidents
          </span>
          <strong>
            {rows.filter((incident) => ['OPEN', 'IN_PROGRESS'].includes(incident.status)).length}
          </strong>
        </Card>
        <Card>
          <span>
            <AlertTriangle size={15} />
            High & critical
          </span>
          <strong>
            {
              rows.filter(
                (incident) =>
                  ['HIGH', 'CRITICAL'].includes(incident.priority) &&
                  !['CLOSED', 'RESOLVED'].includes(incident.status),
              ).length
            }
          </strong>
        </Card>
        <Card>
          <span>
            <CheckCircle2 size={15} />
            Resolved
          </span>
          <strong>
            {rows.filter((incident) => ['RESOLVED', 'CLOSED'].includes(incident.status)).length}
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
          rows={rows.filter((incident) => !status || incident.status === status)}
          keyOf={(incident) => incident.id}
          searchText={(incident) =>
            `${incident.title} ${incident.description} ${incident.category}`
          }
          placeholder="Search incidents…"
          filters={
            <StatusFilter
              value={status}
              onChange={setStatus}
              options={['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']}
            />
          }
          columns={[
            {
              key: 'incident',
              label: 'Incident',
              render: (incident) => (
                <span className="stacked-cell font-medium">
                  {incident.title}
                  <small>
                    {incident.category} · {fmt.dateTime(incident.occurredAt)}
                  </small>
                </span>
              ),
            },
            {
              key: 'reporter',
              label: 'Reported by',
              render: (incident) => <Person name={incident.employee.user.fullName} />,
            },
            {
              key: 'assigned',
              label: 'Assigned to',
              render: (incident) =>
                incident.assignedEmployee?.user.fullName || (
                  <span className="muted">Unassigned</span>
                ),
            },
            {
              key: 'priority',
              label: 'Priority',
              render: (incident) => <StatusBadge status={incident.priority} />,
            },
            {
              key: 'status',
              label: 'Status',
              render: (incident) => <StatusBadge status={incident.status} />,
            },
            {
              key: 'details',
              label: '',
              render: (incident) => (
                <DetailsModal title={incident.title} description={incident.description}>
                  <DetailList
                    items={[
                      ['Category', incident.category],
                      ['Priority', <StatusBadge status={incident.priority} />],
                      ['Status', <StatusBadge status={incident.status} />],
                      ['Reported by', incident.employee.user.fullName],
                      ['Assigned to', incident.assignedEmployee?.user.fullName || 'Unassigned'],
                      ['Occurred', fmt.dateTime(incident.occurredAt)],
                      ['Resolution', incident.resolution || 'Not resolved yet'],
                    ]}
                  />
                  {incident.image && (
                    <img
                      className="attachment-image"
                      src={
                        incident.image.startsWith('/api') ? incident.image : `/api${incident.image}`
                      }
                      alt="Incident attachment"
                    />
                  )}
                  <h3 className="subheading">Discussion</h3>
                  <div className="comment-list">
                    {incident.comments.length ? (
                      incident.comments.map((comment) => (
                        <div key={comment.id}>
                          <div>
                            <strong>
                              {comment.employee?.user.fullName ||
                                directory.data?.find(
                                  (employee) => employee.id === comment.employeeId,
                                )?.fullName ||
                                'Team member'}
                            </strong>
                            <small>{fmt.dateTime(comment.createdAt)}</small>
                          </div>
                          <p>{comment.comment}</p>
                        </div>
                      ))
                    ) : (
                      <p className="muted small">No comments yet.</p>
                    )}
                  </div>
                  <div className="action-stack">
                    {user?.employeeId && (
                      <ActionDialog
                        title="Add incident comment"
                        triggerLabel="Add comment"
                        variant="outline"
                        endpoint={`/incidents/${incident.id}/comments`}
                        fields={[
                          {
                            name: 'comment',
                            label: 'Comment',
                            type: 'textarea',
                            required: true,
                            minLength: 2,
                          },
                        ]}
                      />
                    )}
                    {management && (
                      <ActionDialog
                        title="Manage incident"
                        triggerLabel="Update incident"
                        method="PATCH"
                        endpoint={`/incidents/${incident.id}`}
                        fields={[
                          {
                            name: 'status',
                            label: 'Status',
                            type: 'select',
                            required: true,
                            defaultValue: incident.status,
                            options: ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].map((value) => ({
                              value,
                              label: titleCase(value),
                            })),
                          },
                          {
                            name: 'assignedEmployeeId',
                            label: 'Assigned to',
                            type: 'select',
                            defaultValue: incident.assignedEmployeeId || '',
                            options: directory.data?.map((employee) => ({
                              value: employee.id,
                              label: employee.fullName,
                            })),
                          },
                          {
                            name: 'resolution',
                            label: 'Resolution notes',
                            type: 'textarea',
                            defaultValue: incident.resolution || '',
                            hint: 'Describe the action taken when resolving or closing an incident.',
                          },
                        ]}
                      />
                    )}
                  </div>
                </DetailsModal>
              ),
            },
          ]}
        />
      </QueryState>
    </>
  );
}
