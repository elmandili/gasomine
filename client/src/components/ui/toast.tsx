import { createContext, useContext, useState, type ReactNode } from 'react';
import { Toast } from 'radix-ui';
import { CheckCircle2, CircleAlert, X } from 'lucide-react';
type ToastInput = { title: string; description?: string; variant?: 'success' | 'error' };
const ToastContext = createContext<(toast: ToastInput) => void>(() => undefined);
export function useToast() {
  return useContext(ToastContext);
}
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<(ToastInput & { id: number })[]>([]);
  const add = (toast: ToastInput) =>
    setItems((prev) => [...prev.slice(-3), { ...toast, id: Date.now() + Math.random() }]);
  return (
    <ToastContext value={add}>
      <Toast.Provider swipeDirection="right" duration={5000}>
        {children}
        {items.map((item) => (
          <Toast.Root
            key={item.id}
            className={`toast ${item.variant === 'error' ? 'toast-error' : ''}`}
            onOpenChange={(open) => {
              if (!open) setItems((prev) => prev.filter((t) => t.id !== item.id));
            }}
          >
            {item.variant === 'error' ? <CircleAlert size={20} /> : <CheckCircle2 size={20} />}
            <div>
              <Toast.Title className="toast-title">{item.title}</Toast.Title>
              {item.description && (
                <Toast.Description className="small muted">{item.description}</Toast.Description>
              )}
            </div>
            <Toast.Close aria-label="Dismiss notification">
              <X size={16} />
            </Toast.Close>
          </Toast.Root>
        ))}
        <Toast.Viewport className="toast-viewport" />
      </Toast.Provider>
    </ToastContext>
  );
}
