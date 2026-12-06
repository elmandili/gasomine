import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft, CheckCircle2, Fuel, LoaderCircle, Plus, ReceiptText } from 'lucide-react';
import { useAuth, useFormat } from '../contexts/auth';
import { api, useAction, useApi } from '../lib/api';
import type { Employee, FuelType, Sale, Tank } from '../lib/types';
import { dateInput, errorMessage } from '../lib/utils';
import {
  ActionDialog,
  DynamicForm,
  paymentOptions,
  prepareValues,
  type Field,
  type FormValues,
} from '../components/forms';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/input';
import { Badge } from '../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import {
  BackLink,
  DataTable,
  DetailList,
  DetailsModal,
  ExportButton,
  FuelLabel,
  Notice,
  PageHeader,
  Person,
  QueryState,
} from '../components/shared';

export function SalesPage() {
  const { user } = useAuth();
  const fmt = useFormat();
  const management = user?.role !== 'EMPLOYEE';
  const [filters, setFilters] = useState({
    from: '',
    to: '',
    fuelTypeId: '',
    paymentMethod: '',
    employeeId: '',
  });
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  const query = useApi<Sale[]>(`/sales?${params}`);
  const fuels = useApi<FuelType[]>('/fuel-types');
  const employees = useApi<Employee[]>('/employees', management);
  const set = (name: keyof typeof filters, value: string) =>
    setFilters((previous) => ({ ...previous, [name]: value }));
  const totals = (query.data || [])
    .filter((sale) => !sale.reversal)
    .reduce(
      (sum, sale) => ({
        revenue: sum.revenue + sale.totalMinor,
        volume: sum.volume + sale.volumeMl,
        count: sum.count + 1,
      }),
      { revenue: 0, volume: 0, count: 0 },
    );
  return (
    <>
      <PageHeader
        eyebrow="WORKSPACE"
        title={management ? 'Sales & transactions' : 'My sales'}
        description="Every fill-up, accurately recorded. Every transaction, accounted for."
        actions={
          <>
            {management && <ExportButton path={`/sales/export?${params}`} />}
            <Button asChild>
              <Link to="/sales/new">
                <Plus size={16} />
                Record a sale
              </Link>
            </Button>
          </>
        }
      />
      <div className="mini-stats">
        <Card>
          <span>Total sales</span>
          <strong>{fmt.money(totals.revenue)}</strong>
        </Card>
        <Card>
          <span>Fuel volume</span>
          <strong>{fmt.liters(totals.volume)}</strong>
        </Card>
        <Card>
          <span>Transactions</span>
          <strong>{totals.count.toLocaleString()}</strong>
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
          keyOf={(sale) => sale.id}
          searchText={(sale) =>
            `${sale.reference} ${sale.customer || ''} ${sale.fuelType.name} ${sale.employee.user.fullName}`
          }
          placeholder="Search transactions, customer…"
          filters={
            <>
              <Input
                type="date"
                aria-label="Sales from date"
                value={filters.from}
                onChange={(e) => set('from', e.target.value)}
              />
              <Input
                type="date"
                aria-label="Sales through date"
                value={filters.to}
                onChange={(e) => set('to', e.target.value)}
              />
              <Select
                aria-label="Filter fuel type"
                value={filters.fuelTypeId}
                onChange={(e) => set('fuelTypeId', e.target.value)}
              >
                <option value="">All fuels</option>
                {fuels.data?.map((fuel) => (
                  <option key={fuel.id} value={fuel.id}>
                    {fuel.name}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Filter payment method"
                value={filters.paymentMethod}
                onChange={(e) => set('paymentMethod', e.target.value)}
              >
                <option value="">All payments</option>
                {paymentOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
              {management && (
                <Select
                  aria-label="Filter employee"
                  value={filters.employeeId}
                  onChange={(e) => set('employeeId', e.target.value)}
                >
                  <option value="">All team members</option>
                  {employees.data?.map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.user.fullName}
                    </option>
                  ))}
                </Select>
              )}
            </>
          }
          columns={[
            {
              key: 'ref',
              label: 'Transaction',
              render: (sale) => (
                <span className="transaction-reference">
                  {sale.reference}
                  <small>{fmt.dateTime(sale.occurredAt)}</small>
                </span>
              ),
            },
            {
              key: 'fuel',
              label: 'Fuel',
              render: (sale) => <FuelLabel name={sale.fuelType.name} color={sale.fuelType.color} />,
            },
            {
              key: 'quantity',
              label: 'Volume / unit price',
              render: (sale) => (
                <span className="stacked-cell">
                  {fmt.liters(sale.volumeMl, 3)}
                  <small>{fmt.price(sale.unitPriceTenThousandths)}</small>
                </span>
              ),
            },
            ...(management
              ? [
                  {
                    key: 'employee',
                    label: 'Recorded by',
                    render: (sale: Sale) => (
                      <Person
                        name={sale.employee.user.fullName}
                        detail={sale.employee.employeeCode}
                      />
                    ),
                  },
                ]
              : []),
            {
              key: 'payment',
              label: 'Payment',
              render: (sale) => <Badge>{sale.paymentMethod}</Badge>,
            },
            {
              key: 'amount',
              label: 'Amount',
              className: 'align-right font-medium',
              render: (sale) => (
                <span className={sale.reversal ? 'strikethrough muted' : ''}>
                  {fmt.money(sale.totalMinor)}
                </span>
              ),
            },
            {
              key: 'details',
              label: '',
              render: (sale) => (
                <DetailsModal
                  title={sale.reference}
                  description="Finalized sale details. Original transactions cannot be edited."
                >
                  <DetailList
                    items={[
                      ['Fuel', sale.fuelType.name],
                      ['Volume', fmt.liters(sale.volumeMl, 3)],
                      ['Unit price', fmt.price(sale.unitPriceTenThousandths)],
                      ['Total', fmt.money(sale.totalMinor)],
                      ['Payment', sale.paymentMethod],
                      ['Customer', sale.customer || 'Walk-in'],
                      ['Employee', sale.employee.user.fullName],
                      ...(sale.shift
                        ? [['Historical shift', sale.shift.name] as [string, string]]
                        : []),
                      ['Recorded', fmt.dateTime(sale.occurredAt)],
                      ['Notes', sale.notes || '—'],
                    ]}
                  />
                  {sale.reversal ? (
                    <Notice tone="warning" title="Reversed transaction">
                      {sale.reversal.reason} · {fmt.dateTime(sale.reversal.createdAt)}
                    </Notice>
                  ) : management && (!sale.shift || sale.shift.status === 'ACTIVE') ? (
                    <ActionDialog
                      title="Reverse transaction"
                      trigger="Reverse transaction"
                      variant="destructive"
                      endpoint={`/sales/${sale.id}/reverse`}
                      description={
                        sale.shift
                          ? 'The original sale stays in the audit trail. Its quantity is restored to inventory and its amount is refunded against its original open shift.'
                          : 'The original sale stays in the audit trail. Its quantity is restored to inventory and its amount is excluded from net sales. Record any actual customer refund separately; there is no shift till to reconcile.'
                      }
                      fields={[
                        {
                          name: 'reason',
                          label: 'Reason for reversal',
                          type: 'textarea',
                          required: true,
                          minLength: 3,
                        },
                      ]}
                      submitLabel="Confirm reversal"
                    />
                  ) : (
                    <Notice>
                      {!sale.shift || sale.shift.status === 'ACTIVE'
                        ? 'Finalized sales cannot be edited. Ask the owner or a manager to reverse an incorrect sale with a reason.'
                        : 'This historical shift is locked. Its financial records cannot be changed here.'}
                    </Notice>
                  )}
                </DetailsModal>
              ),
            },
          ]}
        />
      </QueryState>
    </>
  );
}
interface SalePreview {
  volumeMl: number;
  unitPriceTenThousandths: number;
  totalMinor: number;
}
export function NewSalePage() {
  const fmt = useFormat();
  const navigate = useNavigate();
  const fuels = useApi<FuelType[]>('/fuel-types');
  const tanks = useApi<Tank[]>('/inventory');
  const [draft, setDraft] = useState<FormValues | null>(null);
  const [preview, setPreview] = useState<SalePreview | null>(null);
  const [error, setError] = useState('');
  const action = useAction('Sale recorded successfully');
  const fields: Field[] = [
    {
      name: 'fuelTypeId',
      label: 'Fuel type',
      type: 'select',
      required: true,
      options: fuels.data
        ?.filter((f) => f.isActive)
        .map((f) => ({
          value: f.id,
          label: `${f.name} · ${fmt.price(f.currentPriceTenThousandths)}`,
        })),
    },
    {
      name: 'liters',
      label: 'Volume (liters)',
      type: 'number',
      required: true,
      min: 0.001,
      step: '0.001',
      placeholder: '0.000',
      hint: 'Up to three decimal places.',
    },
    {
      name: 'paymentMethod',
      label: 'Payment method',
      type: 'select',
      options: paymentOptions,
      required: true,
      defaultValue: 'CASH',
    },
    {
      name: 'tankId',
      label: 'Tank (optional)',
      type: 'select',
      options: tanks.data?.map((tank) => ({
        value: tank.id,
        label: `${tank.name} · ${tank.fuelType.name}`,
      })),
      hint: 'Leave blank to use the available tank for this fuel.',
    },
    { name: 'customer', label: 'Customer (optional)', placeholder: 'Name, company or vehicle' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ];
  const selectedFuel = fuels.data?.find((fuel) => fuel.id === draft?.fuelTypeId);
  return (
    <>
      <BackLink to="/sales">Back to sales</BackLink>
      <PageHeader
        eyebrow="NEW TRANSACTION"
        title="Record a sale"
        description="A few details. A clear total. Ready for the next customer."
      />
      <QueryState
        pending={fuels.isPending || tanks.isPending}
        error={fuels.error || tanks.error}
        retry={() => {
          void fuels.refetch();
          void tanks.refetch();
        }}
      >
        <div className="sale-layout">
          <Card className="sale-form-card">
            <CardHeader>
              <div>
                <CardTitle>{preview ? 'Review your transaction' : 'Sale details'}</CardTitle>
                <p className="muted small">
                  {preview
                    ? 'Make sure everything is correct before recording.'
                    : 'Prices and totals are calculated securely by your station.'}
                </p>
              </div>
              <span className="stat-icon icon-green">
                <Fuel size={21} />
              </span>
            </CardHeader>
            <CardContent>
              {preview && draft ? (
                <div className="sale-review">
                  <div className="review-fuel">
                    <FuelLabel name={selectedFuel?.name || 'Fuel'} color={selectedFuel?.color} />
                    <Badge tone="green">Price confirmed</Badge>
                  </div>
                  <DetailList
                    items={[
                      ['Quantity', fmt.liters(preview.volumeMl, 3)],
                      ['Unit price', fmt.price(preview.unitPriceTenThousandths)],
                      ['Payment method', String(draft.paymentMethod)],
                      ['Customer', String(draft.customer || 'Walk-in')],
                      ['Notes', String(draft.notes || '—')],
                    ]}
                  />
                  <div className="sale-review-total">
                    <span>Total amount</span>
                    <strong>{fmt.money(preview.totalMinor)}</strong>
                  </div>
                  {error && (
                    <div className="form-error" role="alert">
                      {error}
                    </div>
                  )}
                  <div className="form-footer">
                    <Button
                      variant="outline"
                      disabled={action.isPending}
                      onClick={() => {
                        setPreview(null);
                        setError('');
                      }}
                    >
                      <ArrowLeft size={15} />
                      Edit details
                    </Button>
                    <Button
                      disabled={action.isPending}
                      onClick={() => {
                        setError('');
                        void action
                          .mutateAsync({
                            path: '/sales',
                            body: {
                              ...prepareValues(draft, fields),
                              expectedPriceTenThousandths: preview.unitPriceTenThousandths,
                            },
                          })
                          .then(() => navigate('/sales'))
                          .catch((error) => setError(errorMessage(error)));
                      }}
                    >
                      {action.isPending ? (
                        <LoaderCircle size={15} className="animate-spin" />
                      ) : (
                        <CheckCircle2 size={16} />
                      )}
                      Confirm & record sale
                    </Button>
                  </div>
                </div>
              ) : (
                <DynamicForm
                  key={draft ? 'draft' : 'new'}
                  initialValues={draft || undefined}
                  fields={fields}
                  submitLabel="Review transaction"
                  onSubmit={async (values) => {
                    setError('');
                    const chosenTank = tanks.data?.find((tank) => tank.id === values.tankId);
                    if (chosenTank && chosenTank.fuelTypeId !== values.fuelTypeId)
                      throw new Error(
                        'The selected tank contains a different fuel. Choose a matching tank.',
                      );
                    const result = await api<SalePreview>('/sales/preview', {
                      method: 'POST',
                      body: { fuelTypeId: values.fuelTypeId, liters: values.liters },
                    });
                    setDraft(values);
                    setPreview(result);
                  }}
                />
              )}
            </CardContent>
          </Card>
          <aside>
            <Card className="sale-help-card">
              <ReceiptText size={25} />
              <h3>A reliable record, every time.</h3>
              <p>
                Prices come from the current station price list. The server validates stock and the
                final amount before recording your sale. No shift or clock-in is required.
              </p>
              <Notice>
                Finalized sales are not editable. If something is wrong, the owner or a manager can
                reverse the original sale with a recorded reason.
              </Notice>
              <div className="sale-step">
                <span className={preview ? 'done' : 'current'}>1</span>
                <div>
                  <strong>Enter sale details</strong>
                  <small>Fuel, quantity and payment</small>
                </div>
              </div>
              <div className="sale-step">
                <span className={preview ? 'current' : ''}>2</span>
                <div>
                  <strong>Review & confirm</strong>
                  <small>A final look before saving</small>
                </div>
              </div>
            </Card>
          </aside>
        </div>
      </QueryState>
    </>
  );
}
export const today = dateInput;
