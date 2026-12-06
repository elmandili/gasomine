import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { AuditLog } from '../lib/types';
import { titleCase } from '../lib/utils';
import { Input } from '../components/ui/input';
import { Badge } from '../components/ui/badge';
import {
  DataTable,
  DetailList,
  DetailsModal,
  Notice,
  PageHeader,
  QueryState,
} from '../components/shared';

function pretty(value?: string | null) {
  if (!value) return 'No snapshot';
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}
export function AuditPage() {
  const fmt = useFormat();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const params = new URLSearchParams({ from, to });
  const query = useApi<AuditLog[]>(`/audit?${params}`);
  return (
    <>
      <PageHeader
        eyebrow="OWNER WORKSPACE"
        title="Audit trail"
        description="A dependable history of who did what, when, and why."
      />
      <Notice title="Accountability, built in">
        Records capture the actor, reason, and before/after snapshots where relevant. Finalized
        records are never silently overwritten.
      </Notice>
      <QueryState
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      >
        <DataTable
          rows={query.data || []}
          keyOf={(record) => record.id}
          searchText={(record) =>
            `${record.action} ${record.entityType} ${record.user?.fullName || ''} ${record.reason || ''} ${record.entityId}`
          }
          placeholder="Search actions, people, reasons…"
          filters={
            <>
              <Input
                type="date"
                aria-label="Audit from date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              <Input
                type="date"
                aria-label="Audit through date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </>
          }
          columns={[
            { key: 'when', label: 'When', render: (record) => fmt.dateTime(record.createdAt) },
            {
              key: 'actor',
              label: 'Who',
              render: (record) => (
                <span className="stacked-cell font-medium">
                  {record.user?.fullName || 'System'}
                  <small>{record.user?.username}</small>
                </span>
              ),
            },
            {
              key: 'action',
              label: 'Action',
              render: (record) => (
                <span className="audit-action">
                  <ShieldCheck size={15} />
                  {titleCase(record.action.replace(/\./g, ' '))}
                </span>
              ),
            },
            {
              key: 'entity',
              label: 'Record type',
              render: (record) => <Badge>{record.entityType}</Badge>,
            },
            {
              key: 'reason',
              label: 'Reason',
              render: (record) => <span className="wrap-cell">{record.reason || '—'}</span>,
            },
            {
              key: 'details',
              label: '',
              render: (record) => (
                <DetailsModal
                  title="Audit record"
                  description={`${record.action} · ${fmt.dateTime(record.createdAt)}`}
                >
                  <DetailList
                    items={[
                      ['Actor', record.user?.fullName || 'System'],
                      ['Action', record.action],
                      ['Entity type', record.entityType],
                      ['Entity identifier', <span className="mono">{record.entityId}</span>],
                      ['Reason', record.reason || '—'],
                    ]}
                  />
                  <h3 className="subheading">Before</h3>
                  <pre className="snapshot">{pretty(record.previousValues)}</pre>
                  <h3 className="subheading">After</h3>
                  <pre className="snapshot">{pretty(record.newValues)}</pre>
                </DetailsModal>
              ),
            },
          ]}
        />
      </QueryState>
    </>
  );
}
