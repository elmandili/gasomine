import { useState } from 'react';
import { Navigate } from 'react-router';
import { ArrowRight, Fuel, LockKeyhole, ShieldCheck, Zap } from 'lucide-react';
import { useAuth } from '../contexts/auth';
import { api } from '../lib/api';
import type { AuthUser } from '../lib/types';
import { DynamicForm, type Field } from '../components/forms';
import { Button } from '../components/ui/button';
import { ErrorState, Loading } from '../components/shared';
import { useToast } from '../components/ui/toast';
import { errorMessage } from '../lib/utils';

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'brand-compact' : ''}`}>
      <span className="brand-symbol">
        <Zap size={23} fill="currentColor" />
      </span>
      <span>
        gasomine<span className="brand-dot">.</span>
      </span>
    </div>
  );
}
export function LoginPage() {
  const { user, login, isLoading, error, retry } = useAuth();
  if (isLoading) return <Loading />;
  if (user) return <Navigate to="/" replace />;
  const fields: Field[] = [
    {
      name: 'login',
      label: 'Username or email',
      required: true,
      wide: true,
      placeholder: 'Enter your username',
    },
    {
      name: 'password',
      label: 'Password',
      type: 'password',
      required: true,
      wide: true,
      placeholder: 'Enter your password',
    },
    {
      name: 'remember',
      label: 'Keep me signed in on this device',
      type: 'checkbox',
      defaultValue: false,
      wide: true,
    },
  ];
  return (
    <div className="auth-page">
      <aside className="auth-story">
        <Brand />
        <div className="auth-story-content">
          <span className="auth-eyebrow">A better day at the station</span>
          <h1>
            Your station.
            <br />
            All in sync.
          </h1>
          <p>
            From the first clock-in to the final fill-up. One thoughtful workspace for your whole
            team.
          </p>
          <div className="auth-illustration" aria-hidden="true">
            <Fuel size={80} strokeWidth={1.3} />
            <div className="auth-orbit orbit-one" />
            <div className="auth-orbit orbit-two" />
            <div className="auth-mini-stat">
              <span className="live-dot" />
              Connected operations
            </div>
          </div>
        </div>
        <span className="auth-footnote">Built for the people who keep things moving.</span>
      </aside>
      <main className="auth-main">
        <div className="auth-mobile-brand">
          <Brand />
        </div>
        <div className="auth-form">
          <div className="auth-lock">
            <LockKeyhole size={23} />
          </div>
          <h1>Welcome back</h1>
          <p className="muted">Sign in to your station workspace.</p>
          {error ? <ErrorState error={error} retry={retry} /> : null}
          <DynamicForm
            fields={fields}
            submitLabel="Sign in to your workspace"
            onSubmit={async (values) =>
              login({
                login: String(values.login),
                password: String(values.password),
                remember: Boolean(values.remember),
              })
            }
          />
          <p className="auth-help">
            Need access or a password reset? Contact your station manager.
          </p>
          <div className="auth-secure">
            <ShieldCheck size={15} />
            Private, secure & ready for your workday
          </div>
        </div>
        <footer>Gasomine · Station management, made simple.</footer>
      </main>
    </div>
  );
}
export function PasswordForm({ forced = false }: { forced?: boolean }) {
  const { updateUser } = useAuth();
  const toast = useToast();
  return (
    <DynamicForm
      fields={[
        {
          name: 'currentPassword',
          label: 'Current password',
          type: 'password',
          required: true,
          wide: true,
        },
        {
          name: 'newPassword',
          label: 'New password',
          type: 'password',
          required: true,
          minLength: 10,
          wide: true,
          hint: 'At least 10 characters, with uppercase, lowercase, a number, and a symbol.',
        },
        {
          name: 'confirmPassword',
          label: 'Confirm new password',
          type: 'password',
          required: true,
          wide: true,
        },
      ]}
      submitLabel={forced ? 'Set password & continue' : 'Update password'}
      onSubmit={async (values) => {
        if (values.newPassword !== values.confirmPassword)
          throw new Error('Your new passwords do not match.');
        if (values.currentPassword === values.newPassword)
          throw new Error('Choose a different password from your current password.');
        const user = await api<AuthUser>('/auth/change-password', {
          method: 'POST',
          body: { currentPassword: values.currentPassword, newPassword: values.newPassword },
        });
        updateUser(user);
        toast({ title: 'Password updated', description: 'Your account is ready to go.' });
      }}
    />
  );
}
export function ChangePasswordPage() {
  const { logout, user } = useAuth();
  const [error, setError] = useState('');
  return (
    <div className="password-page">
      <Brand />
      <div className="password-card">
        <span className="auth-lock">
          <ShieldCheck size={25} />
        </span>
        <span className="eyebrow">FIRST-TIME SIGN IN</span>
        <h1>Make this account yours</h1>
        <p className="muted">
          Hi {user?.fullName.split(' ')[0]}, set a new password before entering your workspace. This
          keeps your station’s information safe.
        </p>
        <PasswordForm forced />
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <Button
          variant="link"
          onClick={() => {
            void logout().catch((error) => setError(errorMessage(error)));
          }}
        >
          Back to sign in
          <ArrowRight size={14} />
        </Button>
      </div>
    </div>
  );
}
