import { useState } from 'react';
import { BarChart3, CircleDollarSign, Receipt, Truck } from 'lucide-react';
import { useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { ReportData } from '../lib/types';
import { dateInput, titleCase } from '../lib/utils';
import { Input, Select } from '../components/ui/input';
import { Card } from '../components/ui/card';
import { DataTable, ExportButton, Notice, PageHeader, QueryState } from '../components/shared';

export function ReportsPage() {
  const fmt = useFormat();
  const [type, setType] = useState('daily');
  const [from, setFrom] = useState(
    dateInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1)),
  );
  const [to, setTo] = useState(dateInput());
  const params = new URLSearchParams({ type, from, to });
  const query = useApi<ReportData>(`/reports?${params}`);
  const data = query.data;
  return (
    <>
      <PageHeader
        eyebrow="MANAGEMENT"
        title="Reports & insights"
        description="Turn your station records into a clearer picture of performance."
        actions={
          <ExportButton
            path={`/reports/export?${params}`}
            filename={`gasomine-${type}-${from}.csv`}
            label="Export CSV"
          />
        }
      />
      <Card className="report-controls">
        <div className="form-field">
          <label htmlFor="report-type">Report type</label>
          <Select id="report-type" value={type} onChange={(e) => setType(e.target.value)}>
            {[
              'daily',
              'weekly',
              'monthly',
              'fuel',
              'attendance',
              'shifts',
              'cash',
              'expenses',
              'inventory',
              'incidents',
              'tasks',
            ].map((value) => (
              <option key={value} value={value}>
                {value === 'shifts'
                  ? 'Historical shifts'
                  : value === 'cash'
                    ? 'Historical shift cash'
                    : `${titleCase(value)} report`}
              </option>
            ))}
          </Select>
        </div>
        <div className="form-field">
          <label htmlFor="report-from">From</label>
          <Input
            id="report-from"
            type="date"
            value={from}
            onChange={(e) => {
              if (e.target.value) setFrom(e.target.value);
            }}
            max={to}
          />
        </div>
        <div className="form-field">
          <label htmlFor="report-to">Through</label>
          <Input
            id="report-to"
            type="date"
            value={to}
            onChange={(e) => {
              if (e.target.value) setTo(e.target.value);
            }}
            min={from}
          />
        </div>
        <span className="report-date-note">
          <BarChart3 size={17} />
          Your station data. No estimates.
        </span>
      </Card>
      <QueryState
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      >
        {data && (
          <>
            <div className="mini-stats">
              <Card>
                <span>
                  <CircleDollarSign size={15} />
                  Sales revenue
                </span>
                <strong>{fmt.money(data.summary.revenueMinor)}</strong>
              </Card>
              <Card>
                <span>
                  <Receipt size={15} />
                  Operating expenses
                </span>
                <strong>{fmt.money(data.summary.operatingExpensesMinor)}</strong>
              </Card>
              <Card>
                <span>
                  <Truck size={15} />
                  Fuel purchases
                </span>
                <strong>{fmt.money(data.summary.fuelPurchasesMinor)}</strong>
              </Card>
            </div>
            <Notice title="A note on financial reporting">
              {data.note ||
                'Sales revenue, operating expenses and fuel purchases are reported separately. Fuel purchase cash outflow is not cost of goods sold, so gross and net profit are not inferred.'}
            </Notice>
            <div className="section-heading">
              <div>
                <h2>{data.title}</h2>
                <p className="muted small">
                  {fmt.date(`${from}T12:00:00Z`)} – {fmt.date(`${to}T12:00:00Z`)}
                </p>
              </div>
              <span className="muted small">{data.rows.length} records</span>
            </div>
            <DataTable
              rows={data.rows.map((row, index) => ({ ...row, __rowKey: String(index) }))}
              keyOf={(row) => row.__rowKey}
              searchText={(row) => Object.values(row).join(' ')}
              columns={data.columns.map((column) => ({
                key: column.key,
                label: column.label,
                render: (row: Record<string, string | number>) => {
                  const value = row[column.key];
                  if (typeof value === 'number' && /Minor$/.test(column.key))
                    return fmt.money(value);
                  if (typeof value === 'number' && /Ml$/.test(column.key)) return fmt.liters(value);
                  return value ?? '—';
                },
              }))}
            />
          </>
        )}
      </QueryState>
    </>
  );
}
