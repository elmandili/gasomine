import { DatabaseBackup, Settings2, ShieldCheck } from 'lucide-react';
import { useApi, useAction } from '../lib/api';
import type { Station } from '../lib/types';
import { DynamicForm, prepareValues, type Field } from '../components/forms';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { ExportButton, Notice, PageHeader, QueryState } from '../components/shared';
import { dateInput } from '../lib/utils';

export function SettingsPage() {
  const query = useApi<Station>('/settings');
  const action = useAction('Station settings updated');
  const station = query.data;
  const fields: Field[] = [
    { name: 'name', label: 'Station name', required: true, defaultValue: station?.name },
    { name: 'address', label: 'Address', defaultValue: station?.address, includeEmpty: true },
    { name: 'country', label: 'Country', required: true, defaultValue: station?.country },
    {
      name: 'currency',
      label: 'Currency (ISO code)',
      required: true,
      defaultValue: station?.currency,
      hint: 'Currency is locked once financial records or fuel prices exist.',
    },
    {
      name: 'timezone',
      label: 'Station timezone (IANA)',
      required: true,
      defaultValue: station?.timezone,
      hint: 'Used to display local dates and generate business-day reports.',
    },
    {
      name: 'lateGraceMinutes',
      label: 'Late arrival grace period (minutes)',
      type: 'number',
      min: 0,
      step: '1',
      required: true,
      defaultValue: String(station?.lateGraceMinutes || 0),
    },
    {
      name: 'dailyWorkMinutes',
      label: 'Standard working day (minutes)',
      type: 'number',
      min: 60,
      step: '1',
      required: true,
      defaultValue: String(station?.dailyWorkMinutes || 480),
    },
    {
      name: 'threshold',
      label: `Cash alert threshold (${station?.currency || 'MAD'})`,
      type: 'number',
      min: 0,
      step: '0.01',
      required: true,
      defaultValue: String((station?.cashDiscrepancyThresholdMinor || 0) / 100),
      hint: 'Larger discrepancies trigger a priority notification. Every nonzero discrepancy requires an explanation.',
    },
    {
      name: 'expenseCategories',
      label: 'Expense categories',
      type: 'lines',
      required: true,
      defaultValue: station?.expenseCategories.join('\n'),
      hint: 'One category per line.',
    },
  ];
  return (
    <>
      <PageHeader
        eyebrow="OWNER WORKSPACE"
        title="Station settings"
        description="The details and operating rules that make this station yours."
      />
      <QueryState
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      >
        {station && (
          <div className="settings-layout">
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>
                    <Settings2 size={18} />
                    Station & operating rules
                  </CardTitle>
                  <p className="muted small">Changes are recorded in your station’s audit trail.</p>
                </div>
              </CardHeader>
              <CardContent>
                <DynamicForm
                  key={
                    station.name +
                    station.currency +
                    station.timezone +
                    station.expenseCategories.join()
                  }
                  fields={fields}
                  submitLabel="Save station settings"
                  onSubmit={async (raw) => {
                    const values = prepareValues(raw, fields);
                    const { threshold, ...body } = values;
                    await action.mutateAsync({
                      path: '/settings',
                      method: 'PATCH',
                      body: {
                        ...body,
                        lateGraceMinutes: Number(raw.lateGraceMinutes),
                        dailyWorkMinutes: Number(raw.dailyWorkMinutes),
                        cashDiscrepancyThresholdMinor: Math.round(Number(threshold) * 100),
                      },
                    });
                  }}
                />
              </CardContent>
            </Card>
            <aside>
              <Card>
                <CardHeader>
                  <CardTitle>
                    <DatabaseBackup size={18} />
                    Database backup
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="muted">
                    Download a consistent backup of your station database. Store it in a secure
                    location.
                  </p>
                  <ExportButton
                    path="/admin/backup"
                    method="POST"
                    filename={`gasomine-backup-${dateInput()}.db`}
                    label="Download backup"
                  />
                  <Notice tone="warning" title="Sensitive information">
                    Backups contain station records and account information. Never share them
                    publicly.
                  </Notice>
                  <p className="muted small">
                    Restoring is an offline administrator operation. Stop the station server and
                    follow the documented restore procedure.
                  </p>
                </CardContent>
              </Card>
              <Card className="settings-security">
                <CardContent>
                  <ShieldCheck size={25} />
                  <h3>Owner-only controls</h3>
                  <p className="muted small">
                    Station settings, fuel prices, owner accounts, backups and the full audit trail
                    are restricted to station owners.
                  </p>
                </CardContent>
              </Card>
            </aside>
          </div>
        )}
      </QueryState>
    </>
  );
}
