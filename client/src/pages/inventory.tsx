import { useAuth, useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { FuelType, Tank } from '../lib/types';
import { localInput } from '../lib/utils';
import { ActionDialog, type Field } from '../components/forms';
import { Badge } from '../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import {
  DataTable,
  DetailList,
  DetailsModal,
  EmptyState,
  FuelLabel,
  Notice,
  PageHeader,
  QueryState,
} from '../components/shared';
import { TankCard } from './dashboard';

function TankHistory({ tank }: { tank: Tank }) {
  const fmt = useFormat();
  return (
    <DetailsModal
      title={tank.name}
      description="Stock position, deliveries and reasoned adjustments."
    >
      <DetailList
        items={[
          ['Fuel type', tank.fuelType.name],
          ['Theoretical stock', fmt.liters(tank.theoreticalStockMl, 3)],
          ['Capacity', fmt.liters(tank.capacityMl)],
          ['Minimum stock', fmt.liters(tank.minimumStockMl)],
          [
            'Latest actual stock',
            tank.latestMeasurement
              ? fmt.liters(tank.latestMeasurement.actualStockMl)
              : 'Not measured',
          ],
          [
            'Measurement variance',
            tank.latestMeasurement ? fmt.liters(tank.latestMeasurement.discrepancyMl, 3) : '—',
          ],
        ]}
      />
      <h3 className="subheading">Recent deliveries</h3>
      {tank.deliveries?.length ? (
        <div className="detail-timeline">
          {tank.deliveries.slice(0, 6).map((delivery) => (
            <div key={delivery.id}>
              <strong>{delivery.supplier}</strong>
              <span>
                {fmt.liters(delivery.volumeMl)} · {fmt.money(delivery.costMinor)}
              </span>
              <small>{fmt.dateTime(delivery.deliveredAt)}</small>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">No deliveries recorded.</p>
      )}
      <h3 className="subheading">Stock adjustments</h3>
      {tank.adjustments?.length ? (
        <div className="detail-timeline">
          {tank.adjustments.slice(0, 6).map((adjustment) => (
            <div key={adjustment.id}>
              <strong>{fmt.liters(adjustment.volumeMl, 3)}</strong>
              <span>{adjustment.reason}</span>
              <small>{fmt.dateTime(adjustment.createdAt)}</small>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">No adjustments recorded.</p>
      )}
    </DetailsModal>
  );
}

export function InventoryPage() {
  const { user } = useAuth();
  const fmt = useFormat();
  const query = useApi<Tank[]>('/inventory');
  const fuels = useApi<FuelType[]>('/fuel-types');
  const owner = user?.role === 'OWNER';
  const tankOptions =
    query.data
      ?.filter((tank) => tank.isActive !== false)
      .map((tank) => ({ value: tank.id, label: `${tank.name} · ${tank.fuelType.name}` })) || [];
  const tankSelect: Field = {
    name: 'tankId',
    label: 'Tank',
    type: 'select',
    options: tankOptions,
    required: true,
  };
  const deliveryFields: Field[] = [
    tankSelect,
    { name: 'supplier', label: 'Supplier', required: true },
    { name: 'liters', label: 'Delivered volume (L)', type: 'number', required: true, min: 0.001 },
    {
      name: 'cost',
      label: `Total purchase cost (${fmt.currency})`,
      type: 'number',
      required: true,
      min: 0,
    },
    {
      name: 'deliveredAt',
      label: 'Delivered at',
      type: 'datetime-local',
      required: true,
      defaultValue: localInput(),
    },
    { name: 'notes', label: 'Delivery notes', type: 'textarea' },
  ];
  return (
    <>
      <PageHeader
        eyebrow="WORKSPACE"
        title="Fuel inventory"
        description="A clear view of your tanks, deliveries, and stock movements."
        actions={
          <>
            <ActionDialog
              title="Record measurement"
              triggerLabel="Measure stock"
              variant="outline"
              endpoint="/inventory/measurements"
              fields={[
                tankSelect,
                {
                  name: 'liters',
                  label: 'Measured stock (L)',
                  type: 'number',
                  min: 0,
                  required: true,
                },
                {
                  name: 'measuredAt',
                  label: 'Measured at',
                  type: 'datetime-local',
                  required: true,
                  defaultValue: localInput(),
                },
                { name: 'notes', label: 'Measurement notes', type: 'textarea' },
              ]}
              description="Physical measurements are compared with theoretical stock. A measurement does not silently adjust inventory."
            />
            <ActionDialog
              title="Record fuel delivery"
              triggerLabel="Record delivery"
              endpoint="/inventory/deliveries"
              fields={deliveryFields}
            />
          </>
        }
      />
      <QueryState
        pending={query.isPending || fuels.isPending}
        error={query.error || fuels.error}
        retry={() => {
          void query.refetch();
          void fuels.refetch();
        }}
      >
        <div className="inventory-tanks">
          {query.data?.map((tank) => (
            <Card key={tank.id}>
              <TankCard tank={tank} />
              <div className="inventory-tank-footer">
                <span>
                  {tank.latestMeasurement
                    ? `Last measured ${fmt.date(tank.latestMeasurement.measuredAt)}`
                    : 'No physical measurement yet'}
                </span>
                <div className="row-actions">
                  <TankHistory tank={tank} />
                  <ActionDialog
                    title={`Configure ${tank.name}`}
                    trigger="Configure"
                    variant="ghost"
                    size="sm"
                    endpoint={`/inventory/tanks/${tank.id}`}
                    method="PATCH"
                    description="Capacity and low-stock threshold changes are audited. Fuel type and opening stock remain unchanged."
                    fields={[
                      { name: 'name', label: 'Tank name', required: true, defaultValue: tank.name },
                      {
                        name: 'capacity',
                        label: 'Capacity (L)',
                        type: 'number',
                        min: 0.001,
                        required: true,
                        defaultValue: String(tank.capacityMl / 1000),
                      },
                      {
                        name: 'minimumStock',
                        label: 'Low-stock threshold (L)',
                        type: 'number',
                        min: 0,
                        required: true,
                        defaultValue: String(tank.minimumStockMl / 1000),
                      },
                      {
                        name: 'isActive',
                        label: 'Tank is active',
                        type: 'checkbox',
                        defaultValue: tank.isActive !== false,
                      },
                    ]}
                  />
                </div>
              </div>
            </Card>
          ))}
          {!query.data?.length && (
            <Card>
              <EmptyState
                title="No tanks configured"
                description="Add a tank below with an accurate starting balance."
              />
            </Card>
          )}
        </div>
        <div className="section-heading">
          <div>
            <h2>Fuel types & prices</h2>
            <p className="muted small">
              Current station prices. Historical sales retain their original unit price.
            </p>
          </div>
          {owner && (
            <ActionDialog
              title="Add fuel type"
              endpoint="/fuel-types"
              fields={[
                { name: 'name', label: 'Fuel name', required: true },
                {
                  name: 'price',
                  label: `Price (${fmt.currency}/L)`,
                  type: 'number',
                  min: 0.0001,
                  step: '0.0001',
                  required: true,
                },
                { name: 'color', label: 'Display color', type: 'color', defaultValue: '#21866c' },
              ]}
            />
          )}
        </div>
        <DataTable
          rows={fuels.data || []}
          keyOf={(fuel) => fuel.id}
          columns={[
            {
              key: 'name',
              label: 'Fuel',
              render: (fuel) => <FuelLabel name={fuel.name} color={fuel.color} />,
            },
            {
              key: 'price',
              label: 'Current unit price',
              render: (fuel) => <strong>{fmt.price(fuel.currentPriceTenThousandths)}</strong>,
            },
            {
              key: 'status',
              label: 'Status',
              render: (fuel) => (
                <Badge tone={fuel.isActive ? 'green' : 'neutral'}>
                  {fuel.isActive ? 'Active' : 'Inactive'}
                </Badge>
              ),
            },
            {
              key: 'actions',
              label: '',
              render: (fuel) =>
                owner ? (
                  <ActionDialog
                    title={`Edit ${fuel.name}`}
                    trigger="Edit price & details"
                    variant="ghost"
                    size="sm"
                    method="PATCH"
                    endpoint={`/fuel-types/${fuel.id}`}
                    fields={[
                      { name: 'name', label: 'Fuel name', required: true, defaultValue: fuel.name },
                      {
                        name: 'price',
                        label: `Price (${fmt.currency}/L)`,
                        type: 'number',
                        min: 0.0001,
                        step: '0.0001',
                        required: true,
                        defaultValue: String(fuel.currentPriceTenThousandths / 10000),
                      },
                      {
                        name: 'color',
                        label: 'Display color',
                        type: 'color',
                        defaultValue: fuel.color,
                      },
                      {
                        name: 'isActive',
                        label: 'Available for new sales',
                        type: 'checkbox',
                        defaultValue: fuel.isActive,
                      },
                    ]}
                    description="A new price affects future sales only. Every change is recorded in the audit trail."
                  />
                ) : (
                  <span className="muted small">Owner-managed pricing</span>
                ),
            },
          ]}
        />
        <div className="inventory-management">
          <Card>
            <CardHeader>
              <CardTitle>Tank administration</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="muted small">Add a new tank with an accurate starting balance.</p>
              <ActionDialog
                title="Add fuel tank"
                endpoint="/inventory/tanks"
                variant="outline"
                fields={[
                  { name: 'name', label: 'Tank name', required: true },
                  {
                    name: 'fuelTypeId',
                    label: 'Fuel type',
                    type: 'select',
                    required: true,
                    options: fuels.data
                      ?.filter((f) => f.isActive)
                      .map((f) => ({ value: f.id, label: f.name })),
                  },
                  {
                    name: 'capacity',
                    label: 'Capacity (L)',
                    type: 'number',
                    min: 0.001,
                    required: true,
                  },
                  {
                    name: 'openingStock',
                    label: 'Opening stock (L)',
                    type: 'number',
                    min: 0,
                    required: true,
                  },
                  {
                    name: 'minimumStock',
                    label: 'Low-stock threshold (L)',
                    type: 'number',
                    min: 0,
                    required: true,
                  },
                ]}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Reasoned stock adjustment</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="muted small">
                Record a loss or gain without changing historic sales or deliveries.
              </p>
              <ActionDialog
                title="Adjust stock"
                variant="outline"
                endpoint="/inventory/adjustments"
                fields={[
                  tankSelect,
                  {
                    name: 'liters',
                    label: 'Adjustment (signed liters)',
                    type: 'number',
                    required: true,
                    placeholder: '-25.000',
                    hint: 'Use a negative number for loss and a positive number for gain.',
                  },
                  {
                    name: 'reason',
                    label: 'Reason for adjustment',
                    type: 'textarea',
                    required: true,
                    minLength: 3,
                  },
                ]}
              >
                <Notice tone="warning">
                  Adjustments change theoretical stock and are permanently audited.
                </Notice>
              </ActionDialog>
            </CardContent>
          </Card>
        </div>
      </QueryState>
    </>
  );
}
