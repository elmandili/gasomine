import { useState } from 'react';
import { CheckCheck, ClipboardCheck, Clock3, ListChecks } from 'lucide-react';
import { useAuth, useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { DirectoryEntry, Task, TaskTemplate } from '../lib/types';
import { localInput, parseChecklist, titleCase } from '../lib/utils';
import { ActionDialog, priorityOptions, type Field } from '../components/forms';
import { Badge, StatusBadge } from '../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import {
  DataTable,
  DetailList,
  DetailsModal,
  Notice,
  PageHeader,
  QueryState,
  StatusFilter,
} from '../components/shared';

function isReadOnlyHistoricalTask(task: Task) {
  return (
    !!(task.shiftId || task.shift) &&
    !['ACTIVE', 'HANDOVER_PENDING'].includes(task.shift?.status || '')
  );
}

function taskFields(directory: DirectoryEntry[], task?: Task): Field[] {
  return [
    { name: 'title', label: 'Task title', required: true, defaultValue: task?.title },
    {
      name: 'priority',
      label: 'Priority',
      type: 'select',
      required: true,
      options: priorityOptions,
      defaultValue: task?.priority || 'MEDIUM',
    },
    {
      name: 'instructions',
      label: 'Instructions',
      type: 'textarea',
      defaultValue: task?.instructions || '',
    },
    {
      name: 'dueAt',
      label: 'Due at',
      type: 'datetime-local',
      defaultValue: task?.dueAt ? localInput(task.dueAt) : '',
    },
    ...(!task
      ? [
          {
            name: 'checklist',
            label: 'Required checklist',
            type: 'lines' as const,
            hint: 'One item per line. All items must be checked to complete the task.',
          },
          { name: 'referenceImage', label: 'Reference image (optional)', type: 'upload' as const },
        ]
      : []),
    {
      name: 'employeeIds',
      label: 'Assign to team members',
      type: 'multi',
      required: true,
      options: directory.map((employee) => ({ value: employee.id, label: employee.fullName })),
      defaultValue: task?.assignments.map((a) => a.employeeId) || [],
    },
  ];
}
function TaskDetail({
  task,
  directory,
  management,
}: {
  task: Task;
  directory: DirectoryEntry[];
  management: boolean;
}) {
  const { user } = useAuth();
  const fmt = useFormat();
  const checklist = parseChecklist(task.checklist || task.checklistJson);
  const own = task.assignments.find((assignment) => assignment.employeeId === user?.employeeId);
  const completion = task.completions.find((record) => record.employeeId === user?.employeeId);
  const historicalReadOnly = isReadOnlyHistoricalTask(task);
  return (
    <DetailsModal
      title={task.title}
      description={task.instructions || 'Task details and required checklist.'}
    >
      <DetailList
        items={[
          ['Status', <StatusBadge status={task.status} />],
          ['Priority', <StatusBadge status={task.priority} />],
          ['Due', fmt.dateTime(task.dueAt)],
        ]}
      />
      {historicalReadOnly && (
        <Notice tone="warning" title="Historical task · read-only">
          This task belongs to {task.shift?.name || 'a historical shift'}
          {task.shift ? ` (${titleCase(task.shift.status)})` : ''}. Its original assignments and
          completion history are preserved; progress and editing are unavailable here.{' '}
          {management
            ? 'If work is still needed, use Create task to recreate it as a new task without a shift.'
            : 'If work is still needed, ask your manager to create a new task without a shift.'}
        </Notice>
      )}
      {task.referenceImage && (
        <a
          href={
            task.referenceImage.startsWith('/api')
              ? task.referenceImage
              : `/api${task.referenceImage}`
          }
          target="_blank"
          rel="noreferrer"
        >
          <img
            className="attachment-image"
            src={
              task.referenceImage.startsWith('/api')
                ? task.referenceImage
                : `/api${task.referenceImage}`
            }
            alt="Task reference"
          />
        </a>
      )}
      {!!checklist.length && (
        <>
          <h3 className="subheading">Required checklist</h3>
          <ul className="plain-checklist">
            {checklist.map((item) => (
              <li key={item}>
                <ListChecks size={15} />
                {item}
              </li>
            ))}
          </ul>
        </>
      )}
      <h3 className="subheading">Assignments</h3>
      <div className="assignment-list">
        {task.assignments.map((assignment) => (
          <div key={assignment.id}>
            <span>{assignment.employee.user.fullName}</span>
            <StatusBadge status={assignment.status} />
          </div>
        ))}
      </div>
      {!historicalReadOnly &&
        own &&
        !['COMPLETED', 'CANCELLED'].includes(own.status) &&
        !['CANCELLED', 'COMPLETED'].includes(task.status) && (
          <ActionDialog
            title="Update my task progress"
            triggerLabel="Update progress"
            endpoint={`/tasks/${task.id}/progress`}
            fields={[
              {
                name: 'status',
                label: 'My progress',
                type: 'select',
                required: true,
                defaultValue: own.status === 'COMPLETED' ? 'COMPLETED' : 'IN_PROGRESS',
                options: [
                  { value: 'IN_PROGRESS', label: 'In progress' },
                  { value: 'COMPLETED', label: 'Completed' },
                ],
              },
              {
                name: 'comment',
                label: 'Progress comment',
                type: 'textarea',
                defaultValue: own.comment,
                hint: 'Cannot finish yet? Keep In progress and explain what is blocking you.',
              },
              {
                name: 'checklist',
                label: 'Completed checklist items',
                type: 'checklist',
                options: checklist.map((item) => ({ value: item, label: item })),
                defaultValue: parseChecklist(own.checklist || own.checklistJson),
              },
              { name: 'notes', label: 'Completion notes', type: 'textarea' },
              { name: 'evidenceImage', label: 'Evidence image (optional)', type: 'upload' },
            ]}
            description="Completing the task requires all checklist items. Your progress is recorded individually."
          />
        )}
      {completion && (
        <Notice tone="success" title="Your task is complete">
          {fmt.dateTime(completion.completedAt)}
          {completion.notes && ` · ${completion.notes}`}
        </Notice>
      )}
      {management && !historicalReadOnly && (
        <div className="action-stack">
          {!['COMPLETED', 'CANCELLED'].includes(task.status) && (
            <ActionDialog
              title="Edit task"
              trigger="Edit task"
              endpoint={`/tasks/${task.id}`}
              method="PATCH"
              variant="outline"
              fields={[
                ...taskFields(directory, task),
                {
                  name: 'status',
                  label: 'Task status',
                  type: 'select',
                  options: ['TODO', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].map((value) => ({
                    value,
                    label: titleCase(value),
                  })),
                  defaultValue: task.status,
                },
              ]}
            />
          )}
          {!['COMPLETED', 'CANCELLED'].includes(task.status) && (
            <ActionDialog
              title="Cancel task"
              trigger="Cancel task"
              variant="destructive"
              size="sm"
              endpoint={`/tasks/${task.id}`}
              method="PATCH"
              fields={[]}
              transform={() => ({ status: 'CANCELLED' })}
              description="Cancel this pending task without deleting its assignment or completion history. This action is audited."
            />
          )}
        </div>
      )}
    </DetailsModal>
  );
}
export function TasksPage() {
  const { user } = useAuth();
  const management = user?.role !== 'EMPLOYEE';
  const fmt = useFormat();
  const query = useApi<Task[]>('/tasks');
  const directory = useApi<DirectoryEntry[]>('/employees/directory');
  const templates = useApi<TaskTemplate[]>('/tasks/templates', management);
  const [status, setStatus] = useState('');
  const [tab, setTab] = useState('tasks');
  const tasks = query.data || [];
  return (
    <>
      <PageHeader
        eyebrow="OPERATIONS"
        title={management ? 'Tasks & checklists' : 'My tasks'}
        description="The small things that keep your station running at its best."
        actions={
          management && (
            <ActionDialog
              title="Create task"
              endpoint="/tasks"
              fields={taskFields(directory.data || [])}
            />
          )
        }
      />
      <div className="mini-stats">
        <Card>
          <span>
            <ClipboardCheck size={15} />
            To do
          </span>
          <strong>
            {
              tasks.filter(
                (task) =>
                  !isReadOnlyHistoricalTask(task) && ['TODO', 'OVERDUE'].includes(task.status),
              ).length
            }
          </strong>
        </Card>
        <Card>
          <span>
            <Clock3 size={15} />
            In progress
          </span>
          <strong>
            {
              tasks.filter(
                (task) => !isReadOnlyHistoricalTask(task) && task.status === 'IN_PROGRESS',
              ).length
            }
          </strong>
        </Card>
        <Card>
          <span>
            <CheckCheck size={15} />
            Completed
          </span>
          <strong>{tasks.filter((task) => task.status === 'COMPLETED').length}</strong>
        </Card>
      </div>
      {management && (
        <div className="page-tabs">
          <button className={tab === 'tasks' ? 'active' : ''} onClick={() => setTab('tasks')}>
            All tasks
          </button>
          <button
            className={tab === 'templates' ? 'active' : ''}
            onClick={() => setTab('templates')}
          >
            Reusable templates
          </button>
        </div>
      )}
      {tab === 'tasks' ? (
        <QueryState
          pending={query.isPending}
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        >
          <DataTable
            rows={tasks.filter((task) => !status || task.status === status)}
            keyOf={(task) => task.id}
            searchText={(task) =>
              `${task.title} ${task.instructions} ${task.assignments.map((a) => a.employee.user.fullName).join(' ')}`
            }
            placeholder="Search tasks…"
            filters={
              <StatusFilter
                value={status}
                onChange={setStatus}
                options={['TODO', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'CANCELLED']}
              />
            }
            columns={[
              {
                key: 'title',
                label: 'Task',
                render: (task) => (
                  <span className="stacked-cell font-medium">
                    {task.title}
                    {isReadOnlyHistoricalTask(task) && <Badge>Historical · read-only</Badge>}
                    <small>
                      {parseChecklist(task.checklist || task.checklistJson).length} checklist items
                      {management && task.shift ? ` · Historical shift: ${task.shift.name}` : ''}
                    </small>
                  </span>
                ),
              },
              {
                key: 'priority',
                label: 'Priority',
                render: (task) => <StatusBadge status={task.priority} />,
              },
              {
                key: 'team',
                label: 'Assigned to',
                render: (task) => (
                  <span className="wrap-cell">
                    {task.assignments
                      .map((assignment) => assignment.employee.user.fullName)
                      .join(', ')}
                  </span>
                ),
              },
              { key: 'due', label: 'Due', render: (task) => fmt.dateTime(task.dueAt) },
              {
                key: 'status',
                label: 'Status',
                render: (task) => <StatusBadge status={task.status} />,
              },
              {
                key: 'action',
                label: '',
                render: (task) => (
                  <TaskDetail
                    task={task}
                    directory={directory.data || []}
                    management={management}
                  />
                ),
              },
            ]}
          />
        </QueryState>
      ) : (
        <>
          <div className="section-heading">
            <div>
              <h2>Reusable task templates</h2>
              <p className="muted small">Consistent routines, without repeating the setup.</p>
            </div>
            <ActionDialog
              title="Create task template"
              endpoint="/tasks/templates"
              fields={[
                { name: 'name', label: 'Template name', required: true },
                { name: 'instructions', label: 'Instructions', type: 'textarea' },
                { name: 'checklist', label: 'Checklist (one item per line)', type: 'lines' },
                {
                  name: 'recurrence',
                  label: 'Recurrence',
                  type: 'select',
                  required: true,
                  defaultValue: 'MANUAL',
                  options: ['MANUAL', 'DAILY', 'WEEKLY'].map((value) => ({
                    value,
                    label: titleCase(value),
                  })),
                },
              ]}
            />
          </div>
          <QueryState pending={templates.isPending} error={templates.error}>
            <div className="template-grid">
              {templates.data?.map((template) => (
                <Card key={template.id}>
                  <CardHeader>
                    <CardTitle>{template.name}</CardTitle>
                    <Badge tone={template.isActive ? 'green' : 'neutral'}>
                      {template.recurrence.toLowerCase()}
                    </Badge>
                  </CardHeader>
                  <CardContent>
                    <p className="muted small">
                      {template.instructions || 'No additional instructions.'}
                    </p>
                    <ul className="plain-checklist">
                      {parseChecklist(template.checklistJson).map((item) => (
                        <li key={item}>
                          <ListChecks size={14} />
                          {item}
                        </li>
                      ))}
                    </ul>
                    <div className="row-actions">
                      <ActionDialog
                        title="Assign template"
                        trigger="Assign task"
                        endpoint={`/tasks/templates/${template.id}/assign`}
                        size="sm"
                        fields={[
                          {
                            name: 'employeeIds',
                            label: 'Team members',
                            type: 'multi',
                            required: true,
                            options: directory.data?.map((employee) => ({
                              value: employee.id,
                              label: employee.fullName,
                            })),
                          },
                          { name: 'dueAt', label: 'Due at', type: 'datetime-local' },
                        ]}
                      />
                      <ActionDialog
                        title="Edit template"
                        trigger="Edit"
                        variant="ghost"
                        size="sm"
                        endpoint={`/tasks/templates/${template.id}`}
                        method="PATCH"
                        fields={[
                          {
                            name: 'name',
                            label: 'Name',
                            required: true,
                            defaultValue: template.name,
                          },
                          {
                            name: 'instructions',
                            label: 'Instructions',
                            type: 'textarea',
                            defaultValue: template.instructions,
                          },
                          {
                            name: 'checklist',
                            label: 'Checklist',
                            type: 'lines',
                            defaultValue: parseChecklist(template.checklistJson).join('\n'),
                          },
                          {
                            name: 'recurrence',
                            label: 'Recurrence',
                            type: 'select',
                            required: true,
                            defaultValue: template.recurrence,
                            options: ['MANUAL', 'DAILY', 'WEEKLY'].map((value) => ({
                              value,
                              label: titleCase(value),
                            })),
                          },
                          {
                            name: 'isActive',
                            label: 'Template is active',
                            type: 'checkbox',
                            defaultValue: template.isActive,
                          },
                        ]}
                      />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </QueryState>
        </>
      )}
    </>
  );
}
