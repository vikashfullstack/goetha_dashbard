import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  CalendarClock,
  Kanban,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Settings,
  Sparkles,
  Sun,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { AdminView } from './components/AdminView';
import { AIAssistantView } from './components/AIAssistantView';
import { AnalyticsView } from './components/AnalyticsView';
import { CommunicationsView } from './components/CommunicationsView';
import { CounsellorsView } from './components/CounsellorsView';
import { DashboardView } from './components/DashboardView';
import { FollowUpsView } from './components/FollowUpsView';
import { LeadDetailDrawer } from './components/LeadDetailDrawer';
import { LeadsView } from './components/LeadsView';
import { LoginView } from './components/LoginView';
import { PipelineView } from './components/PipelineView';
import { apiFetch, formatDateTime, getToken, GOETHE_ASSETS, setToken } from './lib/api';
import { can, canOpenTab } from './lib/permissions';
import type {
  AcademicSession,
  Branch,
  Campaign,
  Counsellor,
  Course,
  DashboardAnalytics,
  DataScope,
  FollowUpTask,
  LeadRecord,
  LeadSource,
  NavTab,
  NotificationItem,
  User,
} from './types';

interface LookupsResponse {
  branches: Branch[];
  sessions: AcademicSession[];
  courses: Course[];
  sources: LeadSource[];
  campaigns: Campaign[];
  counsellors: Counsellor[];
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'leads', label: 'Student Leads', icon: <Users className="w-4 h-4" /> },
  { id: 'pipeline', label: 'Admission Pipeline', icon: <Kanban className="w-4 h-4" /> },
  { id: 'followups', label: 'Follow-ups', icon: <CalendarClock className="w-4 h-4" /> },
  { id: 'counsellors', label: 'Counsellors', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'ai_assistant', label: 'AI Assistant', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'communications', label: 'Communications', icon: <MessageSquare className="w-4 h-4" /> },
  { id: 'analytics', label: 'Analytics & Reports', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'admin', label: 'Administration', icon: <Settings className="w-4 h-4" /> },
];

export default function App() {
  const [dark, setDark] = useState<boolean>(() => localStorage.getItem('goethe_theme') === 'dark');
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Global Data State
  const [scope, setScope] = useState<DataScope>('all');
  const [branchId, setBranchId] = useState<string>('all');
  const [sessionId, setSessionId] = useState<string>('all');
  const [lookups, setLookups] = useState<LookupsResponse>({
    branches: [],
    sessions: [],
    courses: [],
    sources: [],
    campaigns: [],
    counsellors: [],
  });
  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [tasks, setTasks] = useState<FollowUpTask[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  // Interactive Overlays
  const [drawerLeadId, setDrawerLeadId] = useState<number | null>(null);
  const [aiLeadId, setAiLeadId] = useState<number | null>(null);
  const [createLeadTrigger, setCreateLeadTrigger] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);

  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
      localStorage.setItem('goethe_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('goethe_theme', 'light');
    }
  }, [dark]);

  // Verify existing session on boot
  useEffect(() => {
    const token = getToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    apiFetch<{ user: User }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setToken(null))
      .finally(() => setAuthChecked(true));
  }, []);

  const fetchAllData = useCallback(async () => {
    if (!user) return;
    setLoadingData(true);
    try {
      const dashParams = new URLSearchParams({ scope, branchId, sessionId });
      const [lk, dash, leadRes, taskRes, notifRes] = await Promise.all([
        apiFetch<LookupsResponse>('/api/lookups'),
        apiFetch<DashboardAnalytics>(`/api/dashboard?${dashParams}`),
        apiFetch<{ leads: LeadRecord[] }>(`/api/leads?scope=${scope}`),
        apiFetch<{ tasks: FollowUpTask[] }>(`/api/followups?scope=${scope}`),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setLookups(lk);
      setAnalytics(dash);
      setLeads(leadRes.leads);
      setTasks(taskRes.tasks);
      setNotifications(notifRes.notifications);
    } finally {
      setLoadingData(false);
    }
  }, [user, scope, branchId, sessionId]);

  useEffect(() => {
    if (user) {
      void fetchAllData();
    }
  }, [user, fetchAllData]);

  // Real-time SSE Synchronization across authorized users
  useEffect(() => {
    if (!user) return;
    const token = getToken();
    if (!token) return;

    const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    esRef.current = es;

    const handleSync = () => {
      void fetchAllData();
    };

    es.addEventListener('lead_created', handleSync);
    es.addEventListener('lead_updated', handleSync);
    es.addEventListener('lead_deleted', handleSync);
    es.addEventListener('leads_imported', handleSync);
    es.addEventListener('leads_assigned', handleSync);
    es.addEventListener('pipeline_changed', handleSync);
    es.addEventListener('followup_created', handleSync);
    es.addEventListener('followup_updated', handleSync);
    es.addEventListener('communication_logged', handleSync);
    es.addEventListener('payment_recorded', handleSync);
    es.addEventListener('sample_cleared', handleSync);
    es.addEventListener('lookups_updated', handleSync);

    return () => {
      es.close();
    };
  }, [user, fetchAllData]);

  const handleLogout = () => {
    esRef.current?.close();
    setToken(null);
    setUser(null);
    setActiveTab('dashboard');
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-4 text-sm text-slate-500">
        <div className="bg-white px-4 py-2 rounded-lg border border-slate-200">
          <img src={GOETHE_ASSETS.logo} alt="Goethe Kolleg" referrerPolicy="no-referrer" className="h-7 w-auto object-contain" />
        </div>
        <span>Loading Goethe Kolleg Admissions CRM...</span>
      </div>
    );
  }

  if (!user) {
    return <LoginView onSuccess={(u) => setUser(u)} dark={dark} onToggleTheme={() => setDark(!dark)} />;
  }

  const visibleNav = NAV_ITEMS.filter((item) => canOpenTab(user, item.id));
  // Never render a page the role may not open (e.g. after a role change)
  const currentTab: NavTab = canOpenTab(user, activeTab) ? activeTab : 'dashboard';
  const goToTab = (tab: NavTab) => {
    if (canOpenTab(user, tab)) setActiveTab(tab);
  };
  const activeNavTitle = visibleNav.find((n) => n.id === currentTab)?.label || 'Dashboard';
  const unreadNotifs = notifications.filter((n) => n.is_read === 0).length;
  const urgentTasks = tasks.filter((t) => t.status !== 'Completed');

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="flex items-center min-w-0 dark:bg-white dark:px-2 dark:py-1 dark:rounded-md cursor-pointer"
            title="Goethe Kolleg Admissions CRM"
          >
            <img
              src={GOETHE_ASSETS.logo}
              alt="Goethe Kolleg"
              referrerPolicy="no-referrer"
              className="h-7 w-auto max-w-[175px] object-contain"
            />
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {visibleNav.map((item) => {
            const active = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom User Profile */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3 p-2">
            {user.avatar_url ? (
              <img
                src={user.avatar_url}
                alt={user.full_name}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full object-cover shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 flex items-center justify-center text-xs font-semibold shrink-0">
                {user.full_name.charAt(0)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {user.full_name}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate capitalize">
                {user.role.replace('_', ' ')}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign out"
              className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="hidden sm:inline font-medium">Goethe Kolleg</span>
              <span className="hidden sm:inline">/</span>
              <h1 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeNavTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Notification Popover Trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen(!notifOpen)}
                aria-label="Notifications"
                className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifs > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-600 text-white font-mono text-[10px] flex items-center justify-center">
                    {unreadNotifs}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="fixed sm:absolute top-[4.5rem] sm:top-auto right-2 sm:right-0 mt-0 sm:mt-2 w-[calc(100vw-1rem)] sm:w-80 max-w-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                    <span className="font-semibold">Notifications</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch('/api/notifications/read-all', { method: 'POST' });
                        void fetchAllData();
                      }}
                      className="text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500 text-center">No notifications</div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/notifications/${n.id}/read`, { method: 'PATCH' });
                            setNotifOpen(false);
                            if (n.related_lead_id) {
                              setDrawerLeadId(n.related_lead_id);
                            } else if (n.link_tab) {
                              goToTab(n.link_tab as NavTab);
                            }
                            void fetchAllData();
                          }}
                          className={`w-full p-3.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer ${
                            n.is_read === 0 ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''
                          }`}
                        >
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{n.title}</div>
                          <div className="text-slate-600 dark:text-slate-400 mt-0.5">{n.message}</div>
                          <div className="font-mono text-[10px] text-slate-400 mt-1">{formatDateTime(n.created_at)}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDark(!dark)}
              aria-label="Toggle theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {can(user, 'createLeads') && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('leads');
                  setCreateLeadTrigger((c) => c + 1);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Lead
              </button>
            )}
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {currentTab === 'dashboard' && (
            <DashboardView
              analytics={analytics}
              loading={loadingData}
              branches={lookups.branches}
              sessions={lookups.sessions}
              scope={scope}
              onScopeChange={setScope}
              branchId={branchId}
              onBranchChange={setBranchId}
              sessionId={sessionId}
              onSessionChange={setSessionId}
              urgentTasks={urgentTasks}
              onNavigate={goToTab}
              showFinance={can(user, 'viewFinance')}
              ownLeadsOnly={user.role === 'marketing'}
              canOpenTab={(tab) => canOpenTab(user, tab)}
              onOpenLead={setDrawerLeadId}
            />
          )}

          {currentTab === 'leads' && (
            <LeadsView
              currentUser={user}
              leads={leads}
              loading={loadingData}
              branches={lookups.branches}
              courses={lookups.courses}
              counsellors={lookups.counsellors}
              sources={lookups.sources}
              campaigns={lookups.campaigns}
              sessions={lookups.sessions}
              scope={scope}
              onScopeChange={setScope}
              onRefresh={() => void fetchAllData()}
              onOpenLead={setDrawerLeadId}
              openCreateTrigger={createLeadTrigger}
            />
          )}

          {currentTab === 'pipeline' && (
            <PipelineView
              currentUser={user}
              leads={leads}
              onRefresh={() => void fetchAllData()}
              onOpenLead={setDrawerLeadId}
            />
          )}

          {currentTab === 'followups' && (
            <FollowUpsView
              currentUser={user}
              tasks={tasks}
              leads={leads}
              counsellors={lookups.counsellors}
              onRefresh={() => void fetchAllData()}
              onOpenLead={setDrawerLeadId}
            />
          )}

          {currentTab === 'counsellors' && (
            <CounsellorsView
              currentUser={user}
              counsellors={analytics?.counsellor_performance || lookups.counsellors}
              leads={leads}
              onRefresh={() => void fetchAllData()}
            />
          )}

          {currentTab === 'ai_assistant' && (
            <AIAssistantView
              currentUser={user}
              leads={leads}
              preselectedLeadId={aiLeadId}
              onRefresh={() => void fetchAllData()}
            />
          )}

          {currentTab === 'communications' && (
            <CommunicationsView
              currentUser={user}
              leads={leads}
              onRefresh={() => void fetchAllData()}
              onOpenLead={setDrawerLeadId}
            />
          )}

          {currentTab === 'analytics' && (
            <AnalyticsView
              analytics={analytics}
              leads={leads}
              scope={scope}
              onScopeChange={setScope}
            />
          )}

          {currentTab === 'admin' && (
            <AdminView
              currentUser={user}
              onRefreshGlobal={() => void fetchAllData()}
            />
          )}
        </main>
      </div>

      {/* 360° Student Lead Detail Drawer */}
      <LeadDetailDrawer
        leadId={drawerLeadId}
        currentUser={user}
        onClose={() => setDrawerLeadId(null)}
        onUpdated={() => void fetchAllData()}
        onOpenAI={(lid) => {
          setDrawerLeadId(null);
          setAiLeadId(lid);
          setActiveTab('ai_assistant');
        }}
      />
    </div>
  );
}
