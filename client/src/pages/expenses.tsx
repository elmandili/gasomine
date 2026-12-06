import { useState } from 'react';
import { Receipt, Wallet } from 'lucide-react';
import { useAuth, useFormat, useStation } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { Expense } from '../lib/types';
import { localInput } from '../lib/utils';
import { ActionDialog, paymentOptions, type Field } from '../components/forms';
import { Badge, StatusBadge } from '../components/ui/badge';
import { Card } from '../components/ui/card';
import {
  DataTable,
  DetailList,
  DetailsModal,
  Notice,
  PageHeader,
  Person,
  QueryState,
  StatusFilter,
} from '../components/shared';

export function ExpensesPage() {
  const { user } = useAuth();
  const fmt = useFormat();
  const station = useStation();
  const management = user?.role !== 'EMPLOYEE';
  const query = useApi<Expense[]>('/expenses');
  const [status, setStatus] = useState('');
  const fields: Field[] = [
    {
      name: 'category',
      label: 'Category',
      type: station?.expenseCategories.length ? 'select' : 'text',
      required: true,
      options: station?.expenseCategories.map((category) => ({ value: category, label: category })),
    },
    {
      name: 'amount',
      label: `Amount (${fmt.currency})`,
      type: 'number',
      min: 0.01,
      required: true,
    },
    { name: 'description', label: 'Description', type: 'textarea', required: true },
    {
      name: 'paymentMethod',
      label: 'Payment method',
      type: 'select',
      required: true,
      options: paymentOptions,
      defaultValue: 'CASH',
    },
    {
      name: 'spentAt',
      label: 'Spent at',
      type: 'datetime-local',
      required: true,
      defaultValue: localInput(),
    },
    { name: 'receiptImage', label: 'Receipt image (optional)', type: 'upload' },
  ];
  const rows = query.data || [];
  return (
    <>
      <PageHeader
        eyebrow="OPERATIONS"
        title={management ? 'Expenses' : 'My expenses'}
        description="Track what your station spends, with receipts and a clear approval trail."
        actions={
          user?.employeeId && (
            <ActionDialog
              title="Submit expense"
              endpoint="/expenses"
              fields={fields}
              transform={(values) => ({ ...values, paidFromTill: false })}
              description="Expenses are submitted for independent manager approval. No shift is required."
            />
          )
        }
      />
      <div className="mini-stats">
        <Card>
          <span>
            <Wallet size={15} />
            Approved expenses
          </span>
          <strong>
            {fmt.money(
              rows
                .filter((expense) => expense.status === 'APPROVED')
                .reduce((sum, expense) => sum + expense.amountMinor, 0),
            )}
          </strong>
        </Card>
        <Card>
          <span>Awaiting approval</span>
          <strong>{rows.filter((expense) => expense.status === 'PENDING').length}</strong>
        </Card>
        <Card>
          <span>
            <Receipt size={15} />
            Total submitted
          </span>
          <strong>{fmt.money(rows.reduce((sum, expense) => sum + expense.amountMinor, 0))}</strong>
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
          rows={rows.filter((expense) => !status || expense.status === status)}
          keyOf={(expense) => expense.id}
          searchText={(expense) =>
            `${expense.category} ${expense.description} ${expense.employee.user.fullName}`
          }
          placeholder="Search expenses…"
          filters={
            <StatusFilter
              value={status}
              onChange={setStatus}
              options={['PENDING', 'APPROVED', 'REJECTED']}
            />
          }
          columns={[
            {
              key: 'expense',
              label: 'Expense',
              render: (expense) => (
                <span className="stacked-cell font-medium">
                  {expense.category}
                  <small className="truncate-cell">{expense.description}</small>
                </span>
              ),
            },
            ...(management
              ? [
                  {
                    key: 'employee',
                    label: 'Submitted by',
                    render: (expense: Expense) => <Person name={expense.employee.user.fullName} />,
                  },
                ]
              : []),
            { key: 'date', label: 'Date', render: (expense) => fmt.dateTime(expense.spentAt) },
            {
              key: 'payment',
              label: 'Payment',
              render: (expense) => (
                <span className="stacked-cell">
                  <Badge>{expense.paymentMethod}</Badge>
                  {expense.paidFromTill && <small>From shift till</small>}
                </span>
              ),
            },
            {
              key: 'amount',
              label: 'Amount',
              className: 'font-medium',
              render: (expense) => fmt.money(expense.amountMinor),
            },
            {
              key: 'status',
              label: 'Status',
              render: (expense) => <StatusBadge status={expense.status} />,
            },
            {
              key: 'actions',
              label: '',
              render: (expense) => (
                <DetailsModal
                  title={`${expense.category} expense`}
                  description={expense.description}
                >
                  <DetailList
                    items={[
                      ['Amount', fmt.money(expense.amountMinor)],
                      ['Submitted by', expense.employee.user.fullName],
                      ['Spent at', fmt.dateTime(expense.spentAt)],
                      ['Payment method', expense.paymentMethod],
                      ['Paid from till', expense.paidFromTill ? 'Yes' : 'No'],
                      ['Historical shift', expense.shift?.name || 'Not linked'],
                      ['Status', <StatusBadge status={expense.status} />],
                      ['Review reason', expense.approval?.reason || '—'],
                    ]}
                  />
                  {expense.receiptImage && (
                    <a
                      href={
                        expense.receiptImage.startsWith('/api')
                          ? expense.receiptImage
                          : `/api${expense.receiptImage}`
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      <img
                        className="attachment-image"
                        src={
                          expense.receiptImage.startsWith('/api')
                            ? expense.receiptImage
                            : `/api${expense.receiptImage}`
                        }
                        alt="Expense receipt"
                      />
                    </a>
                  )}
                  {management &&
                    expense.status === 'PENDING' &&
                    expense.employeeId !== user?.employeeId && (
                      <ActionDialog
                        title="Review expense"
                        triggerLabel="Review expense"
                        endpoint={`/expenses/${expense.id}/review`}
                        fields={[
                          {
                            name: 'status',
                            label: 'Decision',
                            type: 'select',
                            required: true,
                            options: [
                              { value: 'APPROVED', label: 'Approve expense' },
                              { value: 'REJECTED', label: 'Reject expense' },
                            ],
                          },
                          {
                            name: 'reason',
                            label: 'Review reason',
                            type: 'textarea',
                            hint: 'Required when rejecting an expense.',
                          },
                        ]}
                        description="Approval of a cash expense paid from the till reduces expected shift cash. You cannot approve your own expense."
                      />
                    )}
                  {management &&
                    expense.employeeId === user?.employeeId &&
                    expense.status === 'PENDING' && (
                      <Notice>Another manager or owner must review your expense.</Notice>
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
