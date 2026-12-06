import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../components/ui/toast';
import { errorMessage } from './utils';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public errors?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 1,
    },
    mutations: { retry: false },
  },
});
export async function api<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH'; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: options.method || 'GET',
    credentials: 'same-origin',
    headers: {
      'X-GSMS-Request': '1',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });
  const contentType = response.headers.get('content-type') || '';
  const data: unknown = contentType.includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login' && path !== '/auth/me')
      queryClient.setQueryData(['auth'], null);
    const error =
      data && typeof data === 'object' ? (data as { message?: string; errors?: unknown }) : {};
    throw new ApiError(
      error.message || `Request failed (${response.status}). Please try again.`,
      response.status,
      error.errors,
    );
  }
  if (!contentType.includes('application/json') && response.status !== 204)
    throw new ApiError(
      'The server returned an unexpected response. Check that the API is running.',
      502,
    );
  return data as T;
}
export function useApi<T>(path: string, enabled = true) {
  return useQuery<T, Error>({
    queryKey: ['api', path],
    queryFn: ({ signal }) => api<T>(path, { signal }),
    enabled,
  });
}
export function useAction(message = 'Changes saved') {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({
      path,
      body,
      method = 'POST',
    }: {
      path: string;
      body?: unknown;
      method?: 'POST' | 'PATCH';
    }) => api<unknown>(path, { method, body: body ?? {} }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['api'] });
      toast({ title: message });
    },
    onError: (error) =>
      toast({
        title: 'Could not complete action',
        description: errorMessage(error),
        variant: 'error',
      }),
  });
}
export async function download(path: string, filename: string, method: 'GET' | 'POST' = 'GET') {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-GSMS-Request': '1',
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: method === 'POST' ? '{}' : undefined,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message || 'Download failed.');
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
