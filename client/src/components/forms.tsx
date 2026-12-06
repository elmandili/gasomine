import { useId, useState, type ReactNode } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Check, LoaderCircle, Plus, Upload, X } from 'lucide-react';
import { Input, Select, Textarea } from './ui/input';
import { Button } from './ui/button';
import { Modal } from './ui/dialog';
import { api, useAction } from '../lib/api';
import { cn, errorMessage, zonedInput, zonedToIso } from '../lib/utils';
import { useStation } from '../contexts/auth';

export type FormValue = string | boolean | string[];
export type FormValues = Record<string, FormValue>;
export interface Option {
  value: string;
  label: string;
}
export interface Field {
  name: string;
  label: string;
  type?:
    | 'text'
    | 'email'
    | 'password'
    | 'number'
    | 'date'
    | 'datetime-local'
    | 'textarea'
    | 'select'
    | 'checkbox'
    | 'multi'
    | 'checklist'
    | 'lines'
    | 'upload'
    | 'color';
  required?: boolean;
  minLength?: number;
  min?: number;
  step?: string;
  options?: Option[];
  placeholder?: string;
  hint?: string;
  wide?: boolean;
  defaultValue?: FormValue;
  disabled?: boolean;
  signed?: boolean;
  includeEmpty?: boolean;
}
function fieldSchema(field: Field): z.ZodType {
  if (field.type === 'checkbox') return z.boolean();
  if (field.type === 'multi' || field.type === 'checklist')
    return field.required
      ? z.array(z.string()).min(1, 'Select at least one option.')
      : z.array(z.string());
  let result = z.string();
  if (field.required) result = result.min(field.minLength || 1, `${field.label} is required.`);
  else if (field.minLength)
    result = result.refine(
      (value) => !value || value.length >= field.minLength!,
      `Use at least ${field.minLength} characters.`,
    ) as z.ZodString;
  if (field.type === 'number')
    return result.refine(
      (value) =>
        (!value && !field.required) ||
        (/^-?\d+(\.\d+)?$/.test(value) &&
          Number.isFinite(Number(value)) &&
          (field.min === undefined || Number(value) >= field.min)),
      `Enter a valid number${field.min !== undefined ? ` of at least ${field.min}` : ''}.`,
    );
  if (field.type === 'email')
    return result.refine(
      (value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
      'Enter a valid email address.',
    );
  if (field.type === 'password' && field.minLength)
    return result.refine(
      (value) =>
        (!value && !field.required) ||
        (/[a-z]/.test(value) &&
          /[A-Z]/.test(value) &&
          /\d/.test(value) &&
          /[^a-zA-Z0-9]/.test(value) &&
          new TextEncoder().encode(value).length <= 72),
      'Include uppercase and lowercase letters, a number, and a symbol. Use at most 72 bytes.',
    );
  return result;
}
export function prepareValues(
  values: FormValues,
  fields: Field[],
  timezone?: string,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const value = values[field.name];
    if (value === '' && !field.required && field.type !== 'lines' && !field.includeEmpty) continue;
    result[field.name] =
      field.type === 'datetime-local' && typeof value === 'string' && value
        ? timezone
          ? zonedToIso(value, timezone)
          : new Date(value).toISOString()
        : field.type === 'date' && typeof value === 'string' && value
          ? new Date(`${value}T12:00:00Z`).toISOString()
          : field.type === 'lines' && typeof value === 'string'
            ? value
                .split('\n')
                .map((v) => v.trim())
                .filter(Boolean)
            : value;
  }
  return result;
}
export function DynamicForm({
  fields,
  onSubmit,
  submitLabel = 'Save changes',
  onCancel,
  footer,
  initialValues,
  busy: externalBusy = false,
  className,
}: {
  fields: Field[];
  onSubmit: (values: FormValues) => Promise<unknown>;
  submitLabel?: string;
  onCancel?: () => void;
  footer?: ReactNode;
  initialValues?: FormValues;
  busy?: boolean;
  className?: string;
}) {
  const station = useStation();
  const id = useId();
  const [serverError, setServerError] = useState('');
  const [uploading, setUploading] = useState<string | null>(null);
  const shape = Object.fromEntries(fields.map((field) => [field.name, fieldSchema(field)]));
  const defaults: FormValues = Object.fromEntries(
    fields.map((field) => {
      const value =
        initialValues?.[field.name] ??
        field.defaultValue ??
        (field.type === 'checkbox'
          ? false
          : field.type === 'multi' || field.type === 'checklist'
            ? []
            : '');
      return [
        field.name,
        field.type === 'datetime-local' &&
        typeof value === 'string' &&
        value &&
        station?.timezone &&
        !initialValues?.[field.name]
          ? zonedInput(new Date(value), station.timezone)
          : value,
      ];
    }),
  );
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(z.object(shape)) as Resolver<FormValues>,
    defaultValues: defaults,
  });
  const busy = externalBusy || isSubmitting || !!uploading;
  const upload = async (file: File, name: string) => {
    setServerError('');
    if (
      file.size > 2 * 1024 * 1024 ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
    ) {
      setServerError('Choose a JPEG, PNG or WebP image smaller than 2 MB.');
      return;
    }
    setUploading(name);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read image.'));
        reader.readAsDataURL(file);
      });
      const result = await api<{ path: string }>('/uploads', { method: 'POST', body: { dataUrl } });
      setValue(name, result.path, { shouldDirty: true, shouldValidate: true });
    } catch (error) {
      setServerError(errorMessage(error));
    } finally {
      setUploading(null);
    }
  };
  return (
    <form
      className={cn('dynamic-form', className)}
      onSubmit={handleSubmit(async (values) => {
        setServerError('');
        try {
          await onSubmit(values);
        } catch (error) {
          setServerError(errorMessage(error));
        }
      })}
      noValidate
    >
      <div className="form-grid">
        {fields.map((field) => {
          const error = errors[field.name]?.message;
          const fieldId = `${id}-${field.name}`;
          const value = watch(field.name);
          return (
            <div
              key={field.name}
              className={cn(
                'form-field',
                (field.wide ||
                  ['textarea', 'lines', 'multi', 'checklist', 'upload'].includes(
                    field.type || '',
                  )) &&
                  'field-wide',
              )}
            >
              {field.type !== 'checkbox' && (
                <label htmlFor={fieldId}>
                  {field.label}
                  {field.required && <span className="required"> *</span>}
                </label>
              )}
              {field.type === 'select' ? (
                <Select
                  id={fieldId}
                  aria-invalid={!!error}
                  disabled={busy || field.disabled}
                  {...register(field.name)}
                >
                  <option value="">{field.placeholder || 'Select an option'}</option>
                  {field.options?.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              ) : field.type === 'textarea' || field.type === 'lines' ? (
                <Textarea
                  id={fieldId}
                  rows={3}
                  placeholder={field.placeholder}
                  aria-invalid={!!error}
                  disabled={busy || field.disabled}
                  {...register(field.name)}
                />
              ) : field.type === 'checkbox' ? (
                <label className="checkbox-label" htmlFor={fieldId}>
                  <input
                    id={fieldId}
                    type="checkbox"
                    disabled={busy || field.disabled}
                    {...register(field.name)}
                  />
                  <span>{field.label}</span>
                </label>
              ) : field.type === 'multi' || field.type === 'checklist' ? (
                <div
                  className={cn('multi-options', field.type === 'checklist' && 'checklist-options')}
                  role="group"
                  aria-label={field.label}
                >
                  {field.options?.length ? (
                    field.options.map((option) => (
                      <label
                        key={option.value}
                        className={cn(
                          'multi-option',
                          Array.isArray(value) && value.includes(option.value) && 'selected',
                        )}
                      >
                        <input
                          type="checkbox"
                          value={option.value}
                          disabled={busy || field.disabled}
                          {...register(field.name)}
                        />
                        <span>{option.label}</span>
                        {Array.isArray(value) && value.includes(option.value) && (
                          <Check size={14} />
                        )}
                      </label>
                    ))
                  ) : (
                    <p className="muted small">No options available.</p>
                  )}
                </div>
              ) : field.type === 'upload' ? (
                <div className="upload-control">
                  {typeof value === 'string' && value ? (
                    <div className="upload-preview">
                      <img
                        src={
                          value.startsWith('/api/')
                            ? value
                            : value.startsWith('/uploads')
                              ? `/api${value}`
                              : value
                        }
                        alt="Attachment preview"
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Remove attachment"
                        onClick={() => setValue(field.name, '')}
                      >
                        <X size={16} />
                      </Button>
                    </div>
                  ) : (
                    <label className="upload-label" htmlFor={fieldId}>
                      {uploading === field.name ? (
                        <LoaderCircle size={20} className="animate-spin" />
                      ) : (
                        <Upload size={20} />
                      )}
                      <span>
                        Choose an image <small>JPEG, PNG or WebP · up to 2 MB</small>
                      </span>
                    </label>
                  )}
                  <input
                    id={fieldId}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    disabled={busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void upload(file, field.name);
                    }}
                  />
                </div>
              ) : (
                <Input
                  id={fieldId}
                  type={field.type || 'text'}
                  placeholder={field.placeholder}
                  min={field.min}
                  step={field.step || (field.type === 'number' ? 'any' : undefined)}
                  autoComplete={field.type === 'password' ? 'new-password' : undefined}
                  aria-invalid={!!error}
                  disabled={busy || field.disabled}
                  {...register(field.name)}
                />
              )}
              {field.hint && <p className="field-hint">{field.hint}</p>}
              {field.type === 'datetime-local' && station?.timezone && (
                <p className="field-hint">Station time · {station.timezone}</p>
              )}
              {error && (
                <p className="field-error" role="alert">
                  {String(error)}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {serverError && (
        <div className="form-error" role="alert">
          {serverError}
        </div>
      )}
      {footer}
      <div className="form-footer">
        {onCancel && (
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          {busy && <LoaderCircle size={15} className="animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
export function ActionDialog({
  title,
  description,
  fields,
  endpoint,
  method = 'POST',
  trigger,
  triggerLabel,
  variant = 'default',
  size = 'default',
  submitLabel,
  transform,
  onSuccess,
  initialValues,
  children,
}: {
  title: string;
  description?: string;
  fields: Field[];
  endpoint: string;
  method?: 'POST' | 'PATCH';
  trigger?: ReactNode;
  triggerLabel?: string;
  variant?: 'default' | 'outline' | 'ghost' | 'destructive';
  size?: 'default' | 'sm' | 'icon';
  submitLabel?: string;
  transform?: (values: Record<string, unknown>, raw: FormValues) => unknown;
  onSuccess?: () => void;
  initialValues?: FormValues;
  children?: ReactNode;
}) {
  const station = useStation();
  const [open, setOpen] = useState(false);
  const action = useAction(
    title.includes('Create') || title.includes('Add') ? 'Record created' : 'Changes saved',
  );
  return (
    <>
      <Button variant={variant} size={size} onClick={() => setOpen(true)}>
        {trigger || (
          <>
            <Plus size={15} />
            {triggerLabel || title}
          </>
        )}
      </Button>
      <Modal
        open={open}
        onOpenChange={(next) => {
          if (!action.isPending) setOpen(next);
        }}
        title={title}
        description={description}
      >
        {children}
        <DynamicForm
          fields={fields}
          initialValues={initialValues}
          submitLabel={submitLabel || 'Save'}
          onCancel={() => setOpen(false)}
          onSubmit={async (raw) => {
            const values = prepareValues(raw, fields, station?.timezone);
            await action.mutateAsync({
              path: endpoint,
              method,
              body: transform ? transform(values, raw) : values,
            });
            setOpen(false);
            onSuccess?.();
          }}
        />
      </Modal>
    </>
  );
}
export function ConfirmAction({
  endpoint,
  title,
  description,
  label,
  body = {},
  variant = 'outline',
  reason = false,
  reasonLabel = 'Reason',
  disabled = false,
}: {
  endpoint: string;
  title: string;
  description: string;
  label?: string;
  body?: Record<string, unknown>;
  variant?: 'outline' | 'ghost' | 'destructive' | 'default';
  reason?: boolean;
  reasonLabel?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const action = useAction('Action completed');
  return (
    <>
      <Button size="sm" variant={variant} disabled={disabled} onClick={() => setOpen(true)}>
        {label || title}
      </Button>
      <Modal
        open={open}
        onOpenChange={(next) => {
          if (!action.isPending) setOpen(next);
        }}
        title={title}
        description={description}
      >
        <DynamicForm
          fields={
            reason
              ? [
                  {
                    name: 'reason',
                    label: reasonLabel,
                    type: 'textarea',
                    required: true,
                    minLength: 3,
                  },
                ]
              : []
          }
          submitLabel={label || 'Confirm'}
          onCancel={() => setOpen(false)}
          busy={action.isPending}
          onSubmit={async (values) => {
            await action.mutateAsync({ path: endpoint, body: { ...body, ...values } });
            setOpen(false);
          }}
        />
      </Modal>
    </>
  );
}
export const paymentOptions: Option[] = [
  { value: 'CASH', label: 'Cash' },
  { value: 'CARD', label: 'Card' },
  { value: 'CREDIT', label: 'Credit' },
  { value: 'OTHER', label: 'Other' },
];
export const priorityOptions: Option[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((value) => ({
  value,
  label: value[0] + value.slice(1).toLowerCase(),
}));
