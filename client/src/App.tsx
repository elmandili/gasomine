import { Navigate, Outlet, Route, Routes } from 'react-router';
import { useAuth, StationProvider } from './contexts/auth';
import { useApi } from './lib/api';
import type { Role, Station } from './lib/types';
import { AppLayout, MobileQuickNav } from './components/layout';
import { EmptyState, ErrorState, Loading } from './components/shared';
import { Button } from './components/ui/button';
import { LoginPage, ChangePasswordPage } from './pages/auth';
import { DashboardPage } from './pages/dashboard';
import { EmployeeOverviewPage } from './pages/employee-overview';
import { SalesPage, NewSalePage } from './pages/sales';
import { InventoryPage } from './pages/inventory';
import { EmployeesPage, EmployeeDetailPage, ProfilePage } from './pages/employees';
import { AttendancePage } from './pages/attendance';
import { ShiftsPage } from './pages/shifts';
import { TasksPage } from './pages/tasks';
import { HandoversPage } from './pages/handovers';
import { ExpensesPage } from './pages/expenses';
import { IncidentsPage } from './pages/incidents';
import { AnnouncementsPage } from './pages/announcements';
import { ReportsPage } from './pages/reports';
import { SettingsPage } from './pages/settings';
import { AuditPage } from './pages/audit';
import { SearchPage } from './pages/search';

function AuthGate() {
  const { user, isLoading, error, retry } = useAuth();
  const station = useApi<Station>('/settings/public', !!user && !user.mustChangePassword);
  if (isLoading)
    return (
      <div className="boot-state">
        <Loading />
      </div>
    );
  if (error)
    return (
      <div className="boot-state">
        <ErrorState error={error} retry={retry} />
      </div>
    );
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <ChangePasswordPage />;
  if (station.isPending)
    return (
      <div className="boot-state">
        <Loading />
      </div>
    );
  if (station.error)
    return (
      <div className="boot-state">
        <ErrorState
          error={station.error}
          retry={() => {
            void station.refetch();
          }}
        />
      </div>
    );
  return (
    <StationProvider value={station.data}>
      <Outlet />
      {user.role === 'EMPLOYEE' && <MobileQuickNav />}
    </StationProvider>
  );
}
function PermissionGate({ roles }: { roles: Role[] }) {
  const { user } = useAuth();
  return user && roles.includes(user.role) ? <Outlet /> : <Navigate to="/" replace />;
}
function HomePage() {
  const { user } = useAuth();
  return user?.role === 'EMPLOYEE' ? <EmployeeOverviewPage /> : <DashboardPage />;
}
function NotFound() {
  return (
    <EmptyState
      title="That page took a wrong turn"
      description="The page you’re looking for doesn’t exist in this workspace."
      action={
        <Button
          onClick={() => {
            window.location.href = '/';
          }}
        >
          Back to overview
        </Button>
      }
    />
  );
}
export function App() {
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<AuthGate />}>
          <Route element={<AppLayout />}>
            <Route index element={<HomePage />} />
            <Route path="sales" element={<SalesPage />} />
            <Route path="sales/new" element={<NewSalePage />} />
            <Route path="attendance" element={<AttendancePage />} />
            <Route path="tasks" element={<TasksPage />} />
            <Route path="expenses" element={<ExpensesPage />} />
            <Route path="incidents" element={<IncidentsPage />} />
            <Route path="announcements" element={<AnnouncementsPage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="search" element={<SearchPage />} />
            <Route element={<PermissionGate roles={['OWNER', 'MANAGER']} />}>
              <Route path="shifts" element={<ShiftsPage />} />
              <Route path="handovers" element={<HandoversPage />} />
              <Route path="inventory" element={<InventoryPage />} />
              <Route path="employees" element={<EmployeesPage />} />
              <Route path="employees/:id" element={<EmployeeDetailPage />} />
              <Route path="reports" element={<ReportsPage />} />
            </Route>
            <Route element={<PermissionGate roles={['OWNER']} />}>
              <Route path="settings" element={<SettingsPage />} />
              <Route path="audit" element={<AuditPage />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Route>
        </Route>
      </Routes>
    </>
  );
}
