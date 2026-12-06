import { useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import {
  Bell,
  CalendarDays,
  CheckCheck,
  ChevronDown,
  ClipboardCheck,
  Clock3,
  FileBarChart2,
  Fuel,
  Gauge,
  Handshake,
  LayoutDashboard,
  LogOut,
  MapPin,
  Megaphone,
  Menu,
  Receipt,
  Search,
  Settings2,
  ShieldCheck,
  Siren,
  Users,
  UserRound,
  Wallet,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Brand } from '../pages/auth';
import { useAuth, useFormat, useStation } from '../contexts/auth';
import { useAction, useApi } from '../lib/api';
import type { Notification } from '../lib/types';
import { titleCase, errorMessage } from '../lib/utils';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogHeader } from './ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Avatar, EmptyState, ErrorState, Loading } from './shared';
import { useToast } from './ui/toast';

type NavItem = {
  path: string;
  label: string;
  icon: LucideIcon;
  management?: boolean;
  owner?: boolean;
};
const groups: { label: string; items: NavItem[] }[] = [
  {
    label: 'Workspace',
    items: [
      { path: '/', label: 'Overview', icon: LayoutDashboard },
      { path: '/sales', label: 'Sales & transactions', icon: Fuel },
      { path: '/inventory', label: 'Fuel inventory', icon: Gauge, management: true },
    ],
  },
  {
    label: 'Operations',
    items: [
      { path: '/attendance', label: 'Attendance', icon: Clock3 },
      { path: '/tasks', label: 'Tasks & checklists', icon: ClipboardCheck },
      { path: '/expenses', label: 'Expenses', icon: Wallet },
      { path: '/incidents', label: 'Incidents', icon: Siren },
    ],
  },
  {
    label: 'Management',
    items: [
      { path: '/employees', label: 'Team members', icon: Users, management: true },
      { path: '/announcements', label: 'Announcements', icon: Megaphone },
      { path: '/reports', label: 'Reports & insights', icon: FileBarChart2, management: true },
      { path: '/audit', label: 'Audit trail', icon: ShieldCheck, owner: true },
    ],
  },
  {
    label: 'Archive',
    items: [
      { path: '/shifts', label: 'Historical shifts', icon: CalendarDays, management: true },
      { path: '/handovers', label: 'Historical handovers', icon: Handshake, management: true },
    ],
  },
];
function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user } = useAuth();
  const station = useStation();
  const manager = user?.role !== 'EMPLOYEE';
  return (
    <div className="sidebar-inner">
      <Link to="/" onClick={onNavigate} className="brand-link" aria-label="Gasomine home">
        <Brand compact />
      </Link>
      <div className="sidebar-workspace">
        <span className="station-avatar">
          <Fuel size={18} />
        </span>
        <div>
          <strong>{station?.name || 'Your station'}</strong>
          <span>Station workspace</span>
        </div>
        <ChevronDown size={14} />
      </div>
      <nav aria-label="Main navigation" className="sidebar-nav">
        {groups.map((group) => {
          const items = group.items.filter(
            (item) => (!item.management || manager) && (!item.owner || user?.role === 'OWNER'),
          );
          return (
            !!items.length && (
              <div key={group.label} className="nav-group">
                <span className="nav-label">{group.label}</span>
                {items.map((item) => (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.path === '/'}
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                    onClick={onNavigate}
                  >
                    <item.icon size={18} strokeWidth={1.7} />
                    <span>{item.path === '/' && !manager ? 'My overview' : item.label}</span>
                  </NavLink>
                ))}
              </div>
            )
          );
        })}
      </nav>
      <div className="sidebar-bottom">
        {user?.role === 'OWNER' && (
          <NavLink
            className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            to="/settings"
            onClick={onNavigate}
          >
            <Settings2 size={18} />
            Station settings
          </NavLink>
        )}
        <div className="station-status">
          <span className="live-dot" />
          <span>Station workspace</span>
          <ShieldCheck size={13} />
        </div>
        <div className="sidebar-location">
          <MapPin size={13} />
          <span>{station?.address || station?.country || 'Station operations'}</span>
        </div>
      </div>
    </div>
  );
}
function NotificationsMenu() {
  const query = useApi<Notification[]>('/notifications');
  const action = useAction('Notifications updated');
  const navigate = useNavigate();
  const fmt = useFormat();
  const unread = query.data?.filter((item) => !item.readAt).length || 0;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="notification-button"
          aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        >
          <Bell size={20} />
          {!!unread && <span className="notification-dot" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="notification-menu">
        <div className="notification-heading">
          <strong>Notifications</strong>
          {!!unread && (
            <Button
              variant="ghost"
              size="sm"
              disabled={action.isPending}
              onClick={() => action.mutate({ path: '/notifications/read-all' })}
            >
              <CheckCheck size={14} />
              Read all
            </Button>
          )}
        </div>
        {query.isPending ? (
          <Loading compact />
        ) : query.error ? (
          <ErrorState error={query.error} />
        ) : !query.data?.length ? (
          <EmptyState
            title="You’re all caught up"
            description="Your station updates will appear here."
          />
        ) : (
          query.data.slice(0, 12).map((item) => (
            <DropdownMenuItem
              key={item.id}
              className={`notification-item ${!item.readAt ? 'unread' : ''}`}
              onSelect={() => {
                if (!item.readAt) action.mutate({ path: `/notifications/${item.id}/read` });
                navigate(item.link || '/');
              }}
            >
              <span className="notification-item-dot" />
              <div>
                <strong>{item.title}</strong>
                <p>{item.message}</p>
                <small>{fmt.dateTime(item.createdAt)}</small>
              </div>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function AppLayout() {
  const { user, logout } = useAuth();
  const [mobile, setMobile] = useState(false);
  const [search, setSearch] = useState('');
  const navigate = useNavigate();
  const toast = useToast();
  const fmt = useFormat();
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    if (search.trim()) navigate(`/search?q=${encodeURIComponent(search.trim())}`);
  };
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Sidebar />
      </aside>
      <Dialog open={mobile} onOpenChange={setMobile}>
        <DialogContent className="mobile-sidebar">
          <div className="sr-only">
            <DialogHeader title="Navigation" description="Navigate your station workspace." />
          </div>
          <Sidebar onNavigate={() => setMobile(false)} />
          <Button
            variant="ghost"
            size="icon"
            className="mobile-close"
            aria-label="Close navigation"
            onClick={() => setMobile(false)}
          >
            <X size={19} />
          </Button>
        </DialogContent>
      </Dialog>
      <div className="app-main">
        <header className="topbar">
          <div className="topbar-start">
            <Button
              variant="ghost"
              size="icon"
              className="mobile-menu"
              aria-label="Open navigation"
              onClick={() => setMobile(true)}
            >
              <Menu size={22} />
            </Button>
            <form className="global-search" onSubmit={submitSearch}>
              <Search size={18} />
              <input
                aria-label="Search your station"
                placeholder="Search anything…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <kbd>↵</kbd>
            </form>
          </div>
          <div className="topbar-end">
            <span className="topbar-date">
              <CalendarDays size={15} />
              {fmt.date(new Date().toISOString(), {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </span>
            <span className="topbar-divider" />
            <NotificationsMenu />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="profile-trigger" aria-label="Open account menu">
                  <Avatar name={user?.fullName || 'User'} />
                  <span>
                    <strong>{user?.fullName}</strong>
                    <small>{titleCase(user?.role || '')}</small>
                  </span>
                  <ChevronDown size={14} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>My account</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => navigate('/profile')}>
                  <UserRound size={16} />
                  My profile
                </DropdownMenuItem>
                {user?.role === 'OWNER' && (
                  <DropdownMenuItem onSelect={() => navigate('/settings')}>
                    <Settings2 size={16} />
                    Station settings
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    void logout().catch((error) =>
                      toast({
                        title: 'Could not sign out',
                        description: errorMessage(error),
                        variant: 'error',
                      }),
                    );
                  }}
                >
                  <LogOut size={16} />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="page-content" id="main-content">
          <Outlet />
        </main>
        <footer className="app-footer">
          <span>
            Gasomine<span className="muted"> · A clearer view of your station.</span>
          </span>
          <span>
            <ShieldCheck size={12} />
            Secure station workspace
          </span>
        </footer>
      </div>
    </div>
  );
}
export function MobileQuickNav() {
  return (
    <nav className="employee-bottom-nav" aria-label="Quick navigation">
      {[
        { path: '/', icon: LayoutDashboard, label: 'Overview' },
        { path: '/sales/new', icon: Fuel, label: 'New sale' },
        { path: '/tasks', icon: ClipboardCheck, label: 'Tasks' },
        { path: '/profile', icon: Receipt, label: 'Account' },
      ].map((item) => (
        <NavLink
          key={item.path}
          to={item.path}
          end
          className={({ isActive }) => (isActive ? 'active' : '')}
        >
          <item.icon size={21} />
          <span>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
