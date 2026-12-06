import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Inbox,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { Button } from './ui/button';
import { Input, Select } from './ui/input';
import { Card } from './ui/card';
import { Modal } from './ui/dialog';
import { useToast } from './ui/toast';
import { download } from '../lib/api';
import { cn, errorMessage } from '../lib/utils';

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
export function Loading({
  label = 'Loading your station…',
  compact = false,
}: {
  label?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn('loading-state', compact && 'loading-compact')} role="status">
      <LoaderCircle className="animate-spin" size={24} />
      <span>{label}</span>
    </div>
  );
}
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="error-state" role="alert">
      <AlertCircle size={25} />
      <div>
        <strong>We couldn’t load this information</strong>
        <p>{errorMessage(error)}</p>
      </div>
      {retry && (
        <Button variant="outline" onClick={retry}>
          <RefreshCw size={15} />
          Try again
        </Button>
      )}
    </div>
  );
}
export function EmptyState({
  title = 'Nothing here yet',
  description = 'New records will appear here as your station gets to work.',
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Inbox size={25} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function QueryState({
  pending,
  error,
  retry,
  children,
}: {
  pending: boolean;
  error: unknown;
  retry?: () => void;
  children: ReactNode;
}) {
  return pending ? <Loading /> : error ? <ErrorState error={error} retry={retry} /> : children;
}
export function Avatar({
  name,
  size = 'default',
  className,
}: {
  name: string;
  size?: 'default' | 'sm' | 'lg';
  className?: string;
}) {
  return (
    <span className={cn('avatar', `avatar-${size}`, className)} aria-label={name}>
      {name
        .split(/\s+/)
        .slice(0, 2)
        .map((n) => n[0])
        .join('')
        .toUpperCase()}
    </span>
  );
}
export function Person({ name, detail }: { name: string; detail?: string }) {
  return (
    <span className="person">
      <Avatar name={name} size="sm" />
      <span>
        <strong>{name}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </span>
  );
}
export function FuelLabel({ name, color }: { name: string; color?: string }) {
  return (
    <span className="fuel-label">
      <i style={{ backgroundColor: color || '#18866b' }} />
      {name}
    </span>
  );
}
export function ExportButton({
  path,
  filename = 'gasomine-export.csv',
  label = 'Export',
  variant = 'outline',
  method = 'GET',
}: {
  path: string;
  filename?: string;
  label?: string;
  variant?: 'outline' | 'ghost';
  method?: 'GET' | 'POST';
}) {
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  return (
    <Button
      variant={variant}
      disabled={loading}
      onClick={() => {
        setLoading(true);
        void download(path, filename, method)
          .catch((error) =>
            toast({ title: 'Export failed', description: errorMessage(error), variant: 'error' }),
          )
          .finally(() => setLoading(false));
      }}
    >
      {loading ? (
        <LoaderCircle size={16} className="animate-spin" />
      ) : (
        <ArrowDownToLine size={16} />
      )}
      {label}
    </Button>
  );
}
export function SectionLink({ to, children = 'View all' }: { to: string; children?: ReactNode }) {
  return (
    <Link className="section-link" to={to}>
      {children}
      <ArrowRight size={14} />
    </Link>
  );
}
export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="back-link" to={to}>
      <ArrowLeft size={14} />
      {children}
    </Link>
  );
}
export function NewButton({
  children = 'Add new',
  onClick,
}: {
  children?: ReactNode;
  onClick?: () => void;
}) {
  return (
    <Button onClick={onClick}>
      <Plus size={16} />
      {children}
    </Button>
  );
}
export function Notice({
  title,
  children,
  tone = 'info',
}: {
  title?: string;
  children: ReactNode;
  tone?: 'info' | 'warning' | 'success';
}) {
  return (
    <div className={cn('notice', `notice-${tone}`)}>
      {tone === 'success' ? <Check size={18} /> : <CircleHelp size={18} />}
      <div>
        {title && <strong>{title}</strong>}
        <div>{children}</div>
      </div>
    </div>
  );
}
export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  className?: string;
}
export function DataTable<T>({
  rows,
  columns,
  keyOf,
  searchText,
  placeholder = 'Search records…',
  emptyTitle,
  filters,
  actions,
  pageSize = 10,
  compact = false,
}: {
  rows: T[];
  columns: Column<T>[];
  keyOf: (row: T) => string;
  searchText?: (row: T) => string;
  placeholder?: string;
  emptyTitle?: string;
  filters?: ReactNode;
  actions?: ReactNode;
  pageSize?: number;
  compact?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const filtered = searchText
    ? rows.filter((row) => searchText(row).toLowerCase().includes(search.toLowerCase()))
    : rows;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, totalPages - 1);
  const visible = filtered.slice(current * pageSize, (current + 1) * pageSize);
  return (
    <Card className={cn('table-card', compact && 'table-compact')}>
      {(searchText || filters || actions) && (
        <div className="table-toolbar">
          {searchText && (
            <label className="search-input">
              <Search size={16} />
              <Input
                aria-label={placeholder}
                placeholder={placeholder}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
              />
            </label>
          )}
          <div className="table-filters">{filters}</div>
          {actions}
        </div>
      )}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} className={column.className}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={keyOf(row)}>
                {columns.map((column) => (
                  <td key={column.key} className={column.className}>
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!visible.length && (
        <EmptyState
          title={emptyTitle || (search ? 'No matching records' : 'No records yet')}
          description={search ? 'Try a different search or update your filters.' : undefined}
        />
      )}
      {filtered.length > pageSize && (
        <div className="table-footer">
          <span>
            Showing {current * pageSize + 1}–{Math.min((current + 1) * pageSize, filtered.length)}{' '}
            of {filtered.length}
          </span>
          <div>
            <Button
              variant="outline"
              size="icon"
              aria-label="Previous page"
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft size={16} />
            </Button>
            <span>
              {current + 1} / {totalPages}
            </span>
            <Button
              variant="outline"
              size="icon"
              aria-label="Next page"
              disabled={current >= totalPages - 1}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight size={16} />
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
export function StatusFilter({
  value,
  onChange,
  options,
  label = 'All statuses',
}: {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  label?: string;
}) {
  return (
    <Select aria-label="Filter by status" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{label}</option>
      {options.map((option) => (
        <option key={option} value={option}>
          {option.toLowerCase().replace(/_/g, ' ')}
        </option>
      ))}
    </Select>
  );
}
export function DetailsModal({
  title,
  children,
  trigger = 'Details',
  description,
}: {
  title: string;
  children: ReactNode;
  trigger?: string;
  description?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        {trigger}
      </Button>
      <Modal open={open} onOpenChange={setOpen} title={title} description={description}>
        {children}
      </Modal>
    </>
  );
}
export function DetailList({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="detail-list">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
