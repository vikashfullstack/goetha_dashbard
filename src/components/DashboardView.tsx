import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Database,
  IndianRupee,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react';
import { formatCurrency, formatDateTime, GOETHE_ASSETS } from '../lib/api';
import type {
  AcademicSession,
  Branch,
  DashboardAnalytics,
  DataScope,
  FollowUpTask,
  NavTab,
} from '../types';

interface DashboardViewProps {
  analytics: DashboardAnalytics | null;
  loading: boolean;
  branches: Branch[];
  sessions: AcademicSession[];
  scope: DataScope;
  onScopeChange: (scope: DataScope) => void;
  branchId: string;
  onBranchChange: (id: string) => void;
  sessionId: string;
  onSessionChange: (id: string) => void;
  urgentTasks: FollowUpTask[];
  onNavigate: (tab: NavTab) => void;
  /** Hides shortcuts to pages the current user may not open. */
  canOpenTab?: (tab: NavTab) => boolean;
  /** Show fee revenue; false for roles without finance access. */
  showFinance?: boolean;
  /** Marketing view: only their own onboarded leads; hides follow-ups, funnel, velocity and counsellor panels. */
  ownLeadsOnly?: boolean;
  onOpenLead: (leadId: number) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  analytics,
  loading,
  branches,
  sessions,
  scope,
  onScopeChange,
  branchId,
  onBranchChange,
  sessionId,
  onSessionChange,
  urgentTasks,
  onNavigate,
  canOpenTab = () => true,
  showFinance = true,
  ownLeadsOnly = false,
  onOpenLead,
}) => {
  const [trendMode, setTrendMode] = useState<'daily' | 'monthly'>('daily');

  if (loading && !analytics) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-12 rounded-xl bg-slate-200 dark:bg-slate-800" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-slate-200 dark:bg-slate-800" />
          ))}
        </div>
      </div>
    );
  }

  const s = analytics?.summary || {
    total_enquiries: 0,
    new_leads: 0,
    active_leads: 0,
    admitted: 0,
    lost: 0,
    conversion_rate: 0,
    pending_followups: 0,
    overdue_followups: 0,
    sample_count: 0,
    real_count: 0,
    revenue_collected: 0,
  };

  const trendSeries =
    trendMode === 'daily'
      ? (analytics?.daily_trend || []).map((d) => ({ label: d.date, enquiries: d.enquiries, admissions: d.admissions }))
      : (analytics?.monthly_trend || []).map((m) => ({ label: m.month, enquiries: m.enquiries, admissions: m.admissions }));

  const maxTrendVal = Math.max(1, ...trendSeries.map((t) => Math.max(t.enquiries, t.admissions)));
  const maxFunnel = Math.max(1, ...(analytics?.funnel || []).map((f) => f.count));
  const nowIso = new Date().toISOString();

  return (
    <div className="space-y-6">
      {/* Scope & Institutional Filters Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950 text-xs">
            {(
              [
                { id: 'all', label: `All Data (${s.real_count + s.sample_count})` },
                { id: 'real', label: `Institutional (${s.real_count})` },
                { id: 'sample', label: `Sample Demo (${s.sample_count})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onScopeChange(opt.id)}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                  scope === opt.id
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <span className="text-xs text-slate-500 dark:text-slate-400 hidden xl:inline-flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            Sample records are clearly separated from live institutional admissions
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={branchId}
            onChange={(e) => onBranchChange(e.target.value)}
            aria-label="Filter by branch"
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 focus:outline-none focus:border-amber-600"
          >
            <option value="all">All Goethe Kolleg Campuses</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            value={sessionId}
            onChange={(e) => onSessionChange(e.target.value)}
            aria-label="Filter by academic session"
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 focus:outline-none focus:border-amber-600"
          >
            <option value="all">All Academic Sessions</option>
            {sessions.map((ses) => (
              <option key={ses.id} value={ses.id}>
                {ses.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${['xl:grid-cols-3', 'xl:grid-cols-4', 'xl:grid-cols-5'][(showFinance ? 1 : 0) + (ownLeadsOnly ? 0 : 1)]} gap-4`}>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total Enquiries</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {s.total_enquiries}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono font-medium text-amber-600 dark:text-amber-400">{s.new_leads}</span> new ·{' '}
            <span className="font-mono font-medium text-slate-700 dark:text-slate-300">{s.active_leads}</span> active
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Admissions Confirmed</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {s.admitted}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono font-medium text-emerald-600 dark:text-emerald-400">{s.conversion_rate}%</span> conversion rate
          </div>
        </div>

        {showFinance && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Fee Revenue Collected</span>
              <IndianRupee className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {formatCurrency(s.revenue_collected)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Paid receipts across courses
            </div>
          </div>
        )}

        {!ownLeadsOnly && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Pending Follow-ups</span>
            <CalendarClock className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {s.pending_followups}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {s.overdue_followups > 0 ? (
              <span className="font-medium text-red-600 dark:text-red-400">
                {s.overdue_followups} overdue alerts
              </span>
            ) : (
              <span>All tasks on schedule</span>
            )}
          </div>
        </div>
        )}

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Active Pipeline</span>
            <TrendingUp className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {s.active_leads}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono">{s.lost}</span> closed / not interested
          </div>
        </div>
      </div>

      {/* Goethe Kolleg Official Courses Visual Performance Gallery */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Goethe Kolleg Courses & Live Enquiry Volume
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Real-time enquiries, confirmed enrollments, and conversion yield across all official programs
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('leads')}
            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
          >
            <span>Browse all student leads</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {(analytics?.course_breakdown || []).map((course) => (
            <button
              key={course.code}
              type="button"
              onClick={() => onNavigate('leads')}
              className="group text-left rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50/50 dark:bg-slate-950/50 hover:border-amber-500/60 transition-colors cursor-pointer"
            >
              <div className="aspect-[16/9] w-full overflow-hidden bg-slate-200 dark:bg-slate-800 relative">
                <img
                  src={course.image_url || GOETHE_ASSETS.heroCampus}
                  alt={course.course}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/15 to-transparent" />
                <div className="absolute bottom-2.5 left-3 right-3 flex items-end justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-[10px] text-amber-300 uppercase tracking-wider">
                      {course.code}
                    </div>
                    <div className="text-xs font-semibold text-white truncate">
                      {course.course}
                    </div>
                  </div>
                  <div className="font-mono text-xs font-semibold text-white bg-slate-950/60 px-2 py-0.5 rounded">
                    {course.conversion_rate}%
                  </div>
                </div>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400">
                  <strong className="font-mono text-slate-900 dark:text-slate-100">{course.total}</strong> enquiries
                </span>
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  <strong className="font-mono">{course.admitted}</strong> admitted
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {!ownLeadsOnly && (
      <>
      {/* Admission Funnel & Daily/Monthly Velocity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* 11-Stage Funnel */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                11-Stage Admission Funnel
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live distribution across Goethe Kolleg admission milestones
              </p>
            </div>
            {canOpenTab('pipeline') && (
              <button
                type="button"
                onClick={() => onNavigate('pipeline')}
                className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
              >
                Open Pipeline
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {(analytics?.funnel || []).map((row) => {
              const width = Math.max(row.count > 0 ? 6 : 0, Math.round((row.count / maxFunnel) * 100));
              const barColor =
                (row.stage === 'Enrolled' || row.stage === 'Admitted')
                  ? 'bg-emerald-600'
                  : row.stage === 'Not Interested / Lost'
                  ? 'bg-slate-400 dark:bg-slate-600'
                  : 'bg-amber-600';
              return (
                <div key={row.stage} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-700 dark:text-slate-300 truncate">{row.stage}</span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                      {row.count} ({row.percentage}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className={`h-full rounded-full ${barColor}`} style={{ width: `${width}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Daily / Monthly Trend */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Enquiry & Admission Velocity
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Amber bars show enquiries · Emerald bars show confirmed admissions
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTrendMode('daily')}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${
                  trendMode === 'daily'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium'
                    : 'text-slate-500'
                }`}
              >
                14 Days
              </button>
              <button
                type="button"
                onClick={() => setTrendMode('monthly')}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${
                  trendMode === 'monthly'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium'
                    : 'text-slate-500'
                }`}
              >
                6 Months
              </button>
            </div>
          </div>

          <div className="h-56 flex items-end gap-2 pt-4">
            {trendSeries.map((pt) => {
              const enqH = Math.round((pt.enquiries / maxTrendVal) * 100);
              const admH = Math.round((pt.admissions / maxTrendVal) * 100);
              return (
                <div key={pt.label} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end min-w-0">
                  <div className="w-full flex items-end justify-center gap-1 h-44">
                    <div
                      title={`${pt.label}: ${pt.enquiries} enquiries`}
                      className="w-3 sm:w-4 rounded-t bg-amber-500/90 transition-all"
                      style={{ height: `${Math.max(pt.enquiries > 0 ? 8 : 2, enqH)}%` }}
                    />
                    <div
                      title={`${pt.label}: ${pt.admissions} admissions`}
                      className="w-3 sm:w-4 rounded-t bg-emerald-500/90 transition-all"
                      style={{ height: `${Math.max(pt.admissions > 0 ? 8 : 2, admH)}%` }}
                    />
                  </div>
                  <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate w-full text-center">
                    {pt.label}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                Enquiries
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                Admissions
              </span>
            </div>
            {canOpenTab('analytics') && (
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="text-amber-700 dark:text-amber-400 font-medium hover:underline cursor-pointer"
              >
                Full Analytics & Exports
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row: Urgent Follow-ups & Counsellor Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Pending & Overdue Follow-ups */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Pending & Overdue Follow-ups
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Actionable reminders ordered by due date
              </p>
            </div>
            {canOpenTab('followups') && (
              <button
                type="button"
                onClick={() => onNavigate('followups')}
                className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
              >
                Manage Tasks
              </button>
            )}
          </div>

          {urgentTasks.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No pending follow-up tasks. All leads are up to date.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {urgentTasks.slice(0, 6).map((task) => {
                const isOverdue = task.status === 'Overdue' || (task.status === 'Pending' && task.due_at < nowIso);
                return (
                  <div key={task.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenLead(task.lead_id)}
                        className="text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-amber-600 dark:hover:text-amber-400 text-left truncate block cursor-pointer"
                      >
                        {task.title}
                      </button>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {task.student_name} · {task.task_type} · {task.counsellor_name || 'Unassigned'}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono text-[11px] font-medium flex items-center justify-end gap-1 ${
                          isOverdue ? 'text-red-600 dark:text-red-400' : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {isOverdue && <AlertTriangle className="w-3 h-3" />}
                        {formatDateTime(task.due_at)}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{task.status}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Counsellor Leaderboard */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Counsellor Performance
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Admissions yield, active workload, and daily call activity
              </p>
            </div>
            {canOpenTab('counsellors') && (
              <button
                type="button"
                onClick={() => onNavigate('counsellors')}
                className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
              >
                View Team
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500 dark:text-slate-400">
                  <th className="pb-2.5 font-medium">Counsellor</th>
                  <th className="pb-2.5 font-medium text-right">Leads</th>
                  <th className="pb-2.5 font-medium text-right">Enrolled</th>
                  <th className="pb-2.5 font-medium text-right">Conv %</th>
                  <th className="pb-2.5 font-medium text-right">Calls Today</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(analytics?.counsellor_performance || []).map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{c.full_name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{c.specialization}</div>
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{c.total_leads ?? 0}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {c.admitted_count ?? 0}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{c.conversion_rate ?? 0}%</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      {c.calls_today ?? 0} / {c.daily_call_target}
                    </td>
                  </tr>
                ))}
                {(analytics?.counsellor_performance || []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-500">
                      <UserPlus className="w-4 h-4 mx-auto mb-1 opacity-50" />
                      No active counsellors found
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      </>
      )}
    </div>
  );
};
