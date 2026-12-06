import { useState } from 'react';
import { Handshake } from 'lucide-react';
import { useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { Handover } from '../lib/types';
import { ActionDialog } from '../components/forms';
import { StatusBadge } from '../components/ui/badge';
import { Card } from '../components/ui/card';
import {
  DataTable,
  DetailList,
  DetailsModal,
  Notice,
  PageHeader,
  Person,
  QueryState,
  SectionLink,
  StatusFilter,
} from '../components/shared';

function HandoverDetail({ handover }: { handover: Handover }) {
  const fmt = useFormat();
  return (
    <DetailsModal
      title={`${handover.shift.name} handover`}
      description="Historical outgoing notes and recorded incoming confirmation."
    >
      <DetailList
        items={[
          ['Outgoing employee', handover.outgoingEmployee.user.fullName],
          ['Incoming employee', handover.incomingEmployee.user.fullName],
          ['Status', <StatusBadge status={handover.status} />],
          ['Outgoing cash count', fmt.money(handover.cashMinor)],
          ['Submitted', `${fmt.date(handover.submittedAt)} · ${fmt.time(handover.submittedAt)}`],
          ['Notes', handover.notes],
          ['Pending tasks', handover.pendingTasks || 'None recorded'],
          ['Unresolved issues', handover.unresolvedIssues || 'None recorded'],
          ['Equipment problems', handover.equipmentProblems || 'None recorded'],
        ]}
      />
      {handover.confirmations.map((confirmation, index) => (
        <Notice
          key={index}
          tone={confirmation.accepted ? 'success' : 'warning'}
          title={
            index === 0
              ? 'Outgoing cash confirmation'
              : confirmation.accepted
                ? 'Accepted by incoming employee'
                : 'Rejected by incoming employee'
          }
        >
          Cash counted: {fmt.money(confirmation.cashMinor)} · {fmt.date(confirmation.confirmedAt)} ·{' '}
          {fmt.time(confirmation.confirmedAt)}
          {confirmation.notes && ` · ${confirmation.notes}`}
        </Notice>
      ))}
      {handover.status === 'PENDING' && handover.shift.status === 'HANDOVER_PENDING' && (
        <ActionDialog
          title="Retire historical handover"
          trigger="Retire pending handover"
          endpoint={`/handovers/${handover.id}/retire`}
          variant="outline"
          description="Mark this obsolete pending handover rejected with an audited reason. No employee cash acceptance is recorded, no financial amounts change, and the incoming employee can be deactivated if needed."
          fields={[
            {
              name: 'reason',
              label: 'Reason for retiring this handover',
              type: 'textarea',
              required: true,
              minLength: 3,
            },
          ]}
          submitLabel="Retire handover"
        />
      )}
    </DetailsModal>
  );
}

export function HandoversPage() {
  const fmt = useFormat();
  const query = useApi<Handover[]>('/handovers');
  const [status, setStatus] = useState('');
  const records = query.data || [];
  return (
    <>
      <PageHeader
        eyebrow="ARCHIVE"
        title="Historical handovers"
        description="Previous cash handoffs and notes are preserved for reference. Handovers are not part of daily attendance or sales."
        actions={<SectionLink to="/attendance">View attendance</SectionLink>}
      />
      <div className="mini-stats">
        <Card>
          <span>
            <Handshake size={15} />
            Recorded handovers
          </span>
          <strong>{records.length}</strong>
        </Card>
        <Card>
          <span>Accepted records</span>
          <strong>
            {
              records.filter((handover) => ['ACCEPTED', 'COMPLETED'].includes(handover.status))
                .length
            }
          </strong>
        </Card>
        <Card>
          <span>Recorded as pending</span>
          <strong>{records.filter((handover) => handover.status === 'PENDING').length}</strong>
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
          rows={records.filter((handover) => !status || handover.status === status)}
          keyOf={(handover) => handover.id}
          searchText={(handover) =>
            `${handover.shift.name} ${handover.outgoingEmployee.user.fullName} ${handover.incomingEmployee.user.fullName}`
          }
          placeholder="Search historical handovers…"
          filters={
            <StatusFilter
              value={status}
              onChange={setStatus}
              options={['PENDING', 'ACCEPTED', 'REJECTED', 'COMPLETED']}
            />
          }
          columns={[
            {
              key: 'shift',
              label: 'Shift / submitted',
              render: (handover) => (
                <span className="stacked-cell font-medium">
                  {handover.shift.name}
                  <small>
                    {fmt.date(handover.submittedAt)} · {fmt.time(handover.submittedAt)}
                  </small>
                </span>
              ),
            },
            {
              key: 'outgoing',
              label: 'Outgoing',
              render: (handover) => <Person name={handover.outgoingEmployee.user.fullName} />,
            },
            {
              key: 'incoming',
              label: 'Incoming',
              render: (handover) => <Person name={handover.incomingEmployee.user.fullName} />,
            },
            {
              key: 'cash',
              label: 'Cash handed over',
              render: (handover) => <strong>{fmt.money(handover.cashMinor)}</strong>,
            },
            {
              key: 'status',
              label: 'Recorded status',
              render: (handover) => <StatusBadge status={handover.status} />,
            },
            {
              key: 'actions',
              label: '',
              render: (handover) => <HandoverDetail handover={handover} />,
            },
          ]}
        />
      </QueryState>
    </>
  );
}
