import type { ReactNode } from 'react';
import { cn, titleCase } from '../../lib/utils';
export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'green' | 'amber' | 'red' | 'blue';
  className?: string;
}) {
  return <span className={cn('badge', `badge-${tone}`, className)}>{children}</span>;
}
export function StatusBadge({ status }: { status: string }) {
  const green = ['ACTIVE', 'COMPLETED', 'APPROVED', 'ACCEPTED', 'RESOLVED', 'ON_TIME'];
  const red = ['REJECTED', 'CANCELLED', 'CRITICAL', 'OVERDUE', 'REVERSED'];
  const amber = ['PENDING', 'HANDOVER_PENDING', 'HIGH', 'LATE', 'OPEN'];
  return (
    <Badge
      tone={
        green.includes(status)
          ? 'green'
          : red.includes(status)
            ? 'red'
            : amber.includes(status)
              ? 'amber'
              : status === 'IN_PROGRESS' || status === 'SCHEDULED'
                ? 'blue'
                : 'neutral'
      }
    >
      {titleCase(status)}
    </Badge>
  );
}
