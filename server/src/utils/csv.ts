export interface ReportColumn {
  key: string;
  label: string;
}
export function csv(columns: ReportColumn[], rows: Record<string, unknown>[]): string {
  const escape = (value: unknown) => {
    const text = String(value ?? '');
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return (
    '\uFEFF' +
    [
      columns.map((c) => escape(c.label)).join(','),
      ...rows.map((row) => columns.map((c) => escape(row[c.key])).join(',')),
    ].join('\r\n')
  );
}
