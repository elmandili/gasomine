import { useState } from 'react';
import { Link } from 'react-router';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  CreditCard,
  Droplets,
  Fuel,
  Plus,
  ReceiptText,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth, useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { DashboardData, Tank } from '../lib/types';
import { cn, compactNumber, dateInput } from '../lib/utils';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { Input, Select } from '../components/ui/input';
import {
  Avatar,
  DataTable,
  EmptyState,
  ExportButton,
  FuelLabel,
  PageHeader,
  QueryState,
  SectionLink,
} from '../components/shared';

function Change({ current, previous }: { current: number; previous: number }) {
  if (!previous)
    return (
      <span className="stat-change neutral">
        {current ? 'New activity' : 'No previous activity'}
      </span>
    );
  const percent = ((current - previous) / previous) * 100;
  return (
    <span className={cn('stat-change', percent >= 0 ? 'positive' : 'negative')}>
      {percent >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownLeft size={13} />}
      {Math.abs(percent).toFixed(1)}%<span>vs. previous day</span>
    </span>
  );
}
export function TankCard({ tank }: { tank: Tank }) {
  const fmt = useFormat();
  const percent = Math.max(
    0,
    Math.min(100, tank.capacityMl ? (tank.theoreticalStockMl / tank.capacityMl) * 100 : 0),
  );
  const low = tank.theoreticalStockMl <= tank.minimumStockMl;
  return (
    <div className={`tank-card ${low ? 'tank-low' : ''}`}>
      <div className="tank-card-heading">
        <FuelLabel name={tank.fuelType?.name || tank.name} color={tank.fuelType?.color} />
        <Badge tone={low ? 'amber' : 'green'}>{low ? 'Low stock' : 'Healthy'}</Badge>
      </div>
      <div className="tank-number">
        {fmt.liters(tank.theoreticalStockMl, 0)}
        <span>/ {fmt.liters(tank.capacityMl, 0)}</span>
      </div>
      <div
        className="tank-progress"
        role="meter"
        aria-label={`${tank.name} stock`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <span
          style={{
            width: `${percent}%`,
            backgroundColor: low ? '#d69a30' : tank.fuelType?.color || '#168167',
          }}
        />
      </div>
      <div className="tank-foot">
        <span>{tank.name}</span>
        <strong>{percent.toFixed(0)}% remaining</strong>
      </div>
    </div>
  );
}
export function DashboardPage() {
  const { user } = useAuth();
  const fmt = useFormat();
  const [period, setPeriod] = useState('week');
  const [date, setDate] = useState(dateInput());
  const query = useApi<DashboardData>(`/dashboard?period=${period}&date=${date}`);
  const data = query.data;
  const [metric, setMetric] = useState<'revenueMinor' | 'volumeMl' | 'expensesMinor'>(
    'revenueMinor',
  );
  const metricLabel =
    metric === 'volumeMl' ? 'Fuel volume' : metric === 'expensesMinor' ? 'Expenses' : 'Revenue';
  const trendTotal = data?.revenueTrend.reduce((total, day) => total + day[metric], 0) || 0;
  const formatMetric = (value: number) =>
    metric === 'volumeMl' ? fmt.liters(value, 0) : fmt.money(value, 0);
  const colors = ['#197d65', '#83b8a4', '#c8dcca', '#e9c078'];
  return (
    <>
      <PageHeader
        eyebrow="YOUR STATION, AT A GLANCE"
        title={`Welcome back, ${user?.fullName.split(' ')[0] || 'there'} 👋`}
        description="Here’s what’s happening at your station today."
        actions={
          <>
            <ExportButton
              path={`/reports/export?type=daily&from=${date}&to=${date}`}
              label="Export report"
            />
            <Button asChild>
              <Link to="/sales/new">
                <Plus size={16} />
                Record a sale
              </Link>
            </Button>
          </>
        }
      />
      <div className="dashboard-controls">
        <div className="overview-heading">
          <span className="live-dot" />
          <strong>Station overview</strong>
          <Badge tone="green">Live data</Badge>
        </div>
        <div className="dashboard-period">
          <div className="segmented-control">
            <button
              className={period === 'week' ? 'selected' : ''}
              onClick={() => setPeriod('week')}
            >
              This week
            </button>
            <button
              className={period === 'month' ? 'selected' : ''}
              onClick={() => setPeriod('month')}
            >
              This month
            </button>
          </div>
          <Input
            aria-label="Overview date"
            type="date"
            value={date}
            onChange={(event) => {
              if (event.target.value) setDate(event.target.value);
            }}
          />
        </div>
      </div>
      <QueryState
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      >
        {data && (
          <>
            <div className="stats-grid">
              <Card className="stat-card">
                <div className="stat-heading">
                  <span>Total revenue</span>
                  <span className="stat-icon icon-green">
                    <Wallet size={18} />
                  </span>
                </div>
                <div className="stat-value">{fmt.money(data.stats.revenueMinor, 0)}</div>
                <Change current={data.stats.revenueMinor} previous={data.previous.revenueMinor} />
              </Card>
              <Card className="stat-card">
                <div className="stat-heading">
                  <span>Fuel sold</span>
                  <span className="stat-icon icon-blue">
                    <Droplets size={18} />
                  </span>
                </div>
                <div className="stat-value">{fmt.liters(data.stats.volumeMl, 0)}</div>
                <Change current={data.stats.volumeMl} previous={data.previous.volumeMl} />
              </Card>
              <Card className="stat-card">
                <div className="stat-heading">
                  <span>Transactions</span>
                  <span className="stat-icon icon-purple">
                    <ReceiptText size={18} />
                  </span>
                </div>
                <div className="stat-value">{data.stats.transactions.toLocaleString()}</div>
                <Change current={data.stats.transactions} previous={data.previous.transactions} />
              </Card>
              <Card className="stat-card">
                <div className="stat-heading">
                  <span>Team on duty</span>
                  <span className="stat-icon icon-amber">
                    <Users size={18} />
                  </span>
                </div>
                <div className="stat-value">
                  {data.stats.onShift}
                  <span className="stat-denominator">/ {data.stats.activeEmployees}</span>
                </div>
                <Link to="/attendance" className="stat-team-link">
                  <span className="live-dot" />
                  Currently clocked in
                  <ChevronRight size={13} />
                </Link>
              </Card>
            </div>
            {!!data.alerts?.length && (
              <div className="dashboard-alert">
                <span className="alert-dot" />
                <strong>{data.alerts[0].title}</strong>
                <span>{data.alerts[0].message}</span>
                <Link to={data.alerts[0].link}>
                  Take a look
                  <ArrowUpRight size={13} />
                </Link>
                {data.alerts.length > 1 && (
                  <span className="muted">+{data.alerts.length - 1} updates</span>
                )}
              </div>
            )}
            <div className="dashboard-chart-grid">
              <Card className="revenue-card">
                <CardHeader>
                  <div>
                    <CardTitle>Performance overview</CardTitle>
                    <p className="muted small">
                      A little perspective on your station’s performance.
                    </p>
                  </div>
                  <Select
                    className="metric-select"
                    aria-label="Chart metric"
                    value={metric}
                    onChange={(event) => setMetric(event.target.value as typeof metric)}
                  >
                    <option value="revenueMinor">Revenue</option>
                    <option value="volumeMl">Fuel volume</option>
                    <option value="expensesMinor">Expenses</option>
                  </Select>
                </CardHeader>
                <div className="revenue-headline">
                  <strong>{formatMetric(trendTotal)}</strong>
                  <span className="muted small">across {data.revenueTrend.length} days</span>
                </div>
                <div
                  className="revenue-chart"
                  role="img"
                  aria-label={`${metricLabel} trend over ${data.revenueTrend.length} days`}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={data.revenueTrend}
                      margin={{ top: 15, right: 25, left: 3, bottom: 5 }}
                    >
                      <defs>
                        <linearGradient id="revenueGradient" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#208c70" stopOpacity={0.2} />
                          <stop offset="100%" stopColor="#208c70" stopOpacity={0.01} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="#e9ece8" />
                      <XAxis
                        dataKey="label"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 11, fill: '#778172' }}
                        tickMargin={12}
                        minTickGap={20}
                      />
                      <YAxis
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 11, fill: '#778172' }}
                        width={57}
                        tickFormatter={(value: number) =>
                          compactNumber(value / (metric === 'volumeMl' ? 1000 : 100))
                        }
                      />
                      <Tooltip
                        formatter={(value) => formatMetric(Number(value))}
                        contentStyle={{
                          borderRadius: 9,
                          border: '1px solid #e4e8e2',
                          fontSize: 12,
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey={metric}
                        name={metricLabel}
                        stroke="#21896e"
                        strokeWidth={2.5}
                        fill="url(#revenueGradient)"
                        activeDot={{ r: 5, stroke: '#fff', strokeWidth: 3 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <div className="chart-footer">
                  <TrendingUp size={15} />
                  <span>Actual {metricLabel.toLowerCase()}, from your station records.</span>
                  <SectionLink to="/reports">Explore reports</SectionLink>
                </div>
              </Card>
              <Card className="fuel-sales-card">
                <CardHeader>
                  <div>
                    <CardTitle>Fuel breakdown</CardTitle>
                    <p className="muted small">What’s keeping your station moving.</p>
                  </div>
                  <Fuel size={18} className="muted" />
                </CardHeader>
                <CardContent>
                  {data.fuelSales.length ? (
                    <>
                      <div className="fuel-total">
                        <span className="muted small">Total volume sold</span>
                        <strong>{fmt.liters(data.stats.volumeMl, 0)}</strong>
                      </div>
                      <div className="fuel-stacked-bar">
                        {data.fuelSales.map((fuel) => (
                          <div
                            key={fuel.id}
                            style={{
                              width: `${fuel.percentage}%`,
                              backgroundColor: fuel.color || '#19866b',
                            }}
                            title={`${fuel.name}: ${fuel.percentage.toFixed(1)}%`}
                          />
                        ))}
                      </div>
                      <div className="fuel-breakdown-list">
                        {data.fuelSales.map((fuel) => (
                          <div key={fuel.id}>
                            <div>
                              <FuelLabel name={fuel.name} color={fuel.color} />
                              <span className="muted small">{fmt.liters(fuel.volumeMl, 0)}</span>
                            </div>
                            <div>
                              <strong>{fmt.money(fuel.revenueMinor, 0)}</strong>
                              <span className="muted small">
                                {fuel.percentage.toFixed(1)}% of sales
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <EmptyState
                      title="Ready for the first fill-up"
                      description="Your fuel sales mix will appear here."
                    />
                  )}
                </CardContent>
                <div className="card-bottom-link">
                  <SectionLink to="/sales">View sales breakdown</SectionLink>
                </div>
              </Card>
            </div>
            <div className="dashboard-stock-grid">
              <Card className="inventory-overview">
                <CardHeader>
                  <div>
                    <CardTitle>Fuel inventory</CardTitle>
                    <p className="muted small">Theoretical stock · based on recorded movements</p>
                  </div>
                  <SectionLink to="/inventory">Manage inventory</SectionLink>
                </CardHeader>
                <div className="tank-grid">
                  {data.inventory.length ? (
                    data.inventory.map((tank) => <TankCard key={tank.id} tank={tank} />)
                  ) : (
                    <EmptyState
                      title="No tanks configured"
                      description="Add your tanks to start monitoring inventory."
                    />
                  )}
                </div>
              </Card>
              <Card className="payments-card">
                <CardHeader>
                  <CardTitle>Payment mix</CardTitle>
                  <CreditCard size={17} className="muted" />
                </CardHeader>
                <div className="payments-body">
                  <div className="payment-donut" role="img" aria-label="Sales by payment method">
                    {data.payments.some((p) => p.valueMinor > 0) ? (
                      <>
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={data.payments}
                              dataKey="valueMinor"
                              nameKey="name"
                              innerRadius="65%"
                              outerRadius="92%"
                              paddingAngle={4}
                              strokeWidth={0}
                            >
                              {data.payments.map((payment, i) => (
                                <Cell key={payment.name} fill={colors[i % colors.length]} />
                              ))}
                            </Pie>
                            <Tooltip formatter={(value) => fmt.money(Number(value))} />
                          </PieChart>
                        </ResponsiveContainer>
                        <div className="donut-center">
                          <span>{data.stats.transactions}</span>
                          <small>payments</small>
                        </div>
                      </>
                    ) : (
                      <div className="donut-empty">
                        <CreditCard size={24} />
                      </div>
                    )}
                  </div>
                  <div className="payment-legend">
                    {data.payments.map((payment, i) => (
                      <div key={payment.name}>
                        <i style={{ backgroundColor: colors[i % colors.length] }} />
                        <span>
                          {payment.name.toLowerCase().replace(/^./, (s) => s.toUpperCase())}
                        </span>
                        <strong>
                          {data.stats.revenueMinor
                            ? ((payment.valueMinor / data.stats.revenueMinor) * 100).toFixed(0)
                            : '0'}
                          %
                        </strong>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            </div>
            <div className="dashboard-bottom-grid">
              <section>
                <div className="section-heading">
                  <div>
                    <h2>Recent transactions</h2>
                    <p className="muted small">The latest activity at the pump.</p>
                  </div>
                  <SectionLink to="/sales">View all sales</SectionLink>
                </div>
                <DataTable
                  rows={data.recentSales.slice(0, 5)}
                  keyOf={(sale) => sale.id}
                  compact
                  columns={[
                    {
                      key: 'ref',
                      label: 'Transaction',
                      render: (sale) => (
                        <span className="transaction-reference">
                          {sale.reference}
                          <small>{fmt.time(sale.occurredAt)}</small>
                        </span>
                      ),
                    },
                    {
                      key: 'fuel',
                      label: 'Fuel type',
                      render: (sale) => (
                        <FuelLabel name={sale.fuelType.name} color={sale.fuelType.color} />
                      ),
                    },
                    { key: 'volume', label: 'Volume', render: (sale) => fmt.liters(sale.volumeMl) },
                    {
                      key: 'payment',
                      label: 'Payment',
                      render: (sale) => (
                        <Badge>
                          {sale.paymentMethod.toLowerCase().replace(/^./, (s) => s.toUpperCase())}
                        </Badge>
                      ),
                    },
                    {
                      key: 'total',
                      label: 'Amount',
                      className: 'align-right font-medium',
                      render: (sale) => fmt.money(sale.totalMinor),
                    },
                  ]}
                />
              </section>
              <Card className="team-duty-card">
                <CardHeader>
                  <div>
                    <CardTitle>Team attendance</CardTitle>
                    <p className="muted small">Current arrivals · station time.</p>
                  </div>
                  <Badge tone="green">{data.onDuty.length} active</Badge>
                </CardHeader>
                <div className="on-duty-list">
                  {data.onDuty.length ? (
                    data.onDuty.slice(0, 5).map((record) => (
                      <div key={record.id}>
                        <Avatar name={record.employee.user.fullName} />
                        <div>
                          <strong>{record.employee.user.fullName}</strong>
                          <span>
                            Arrived {fmt.date(record.clockIn)} · {fmt.time(record.clockIn)}
                          </span>
                        </div>
                        <span className="duty-status">
                          <span className="live-dot" />
                          Clocked in
                        </span>
                      </div>
                    ))
                  ) : (
                    <EmptyState
                      title="A quiet moment"
                      description="Clocked-in team members will appear here."
                    />
                  )}
                </div>
                <div className="card-bottom-link">
                  <SectionLink to="/attendance">View attendance history</SectionLink>
                </div>
              </Card>
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
