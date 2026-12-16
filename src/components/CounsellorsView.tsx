import React, { useState } from 'react';
import { Award, PhoneCall, Target, UserCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { Counsellor, LeadRecord, User } from '../types';

interface CounsellorsViewProps {
  currentUser: User;
  counsellors: Counsellor[];
  leads: LeadRecord[];
  onRefresh: () => void;
}

export const CounsellorsView: React.FC<CounsellorsViewProps> = ({
  currentUser,
  counsellors,
  leads,
  onRefresh,
}) => {
  const [selectedLeadId, setSelectedLeadId] = useState<string>('');
  const [targetCounsellorId, setTargetCounsellorId] = useState<string>('');
  const [assignMsg, setAssignMsg] = useState('');

  const canAssign = currentUser.role === 'super_admin' || currentUser.role === 'admissions_manager';

  const handleQuickAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLeadId || !targetCounsellorId) return;
    setAssignMsg('');
    await apiFetch('/api/counsellors/assign', {
      method: 'POST',
      body: JSON.stringify({
        lead_ids: [Number(selectedLeadId)],
        counsellor_id: Number(targetCounsellorId),
      }),
    });
    setAssignMsg('Lead reassigned and counsellor notified.');
    setSelectedLeadId('');
    onRefresh();
  };

  return (
    <div className="space-y-6">
      {/* Quick Reassignment Panel for Managers */}
      {canAssign && (
        <form
          onSubmit={handleQuickAssign}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3 text-xs"
        >
          <span className="font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
            <UserCheck className="w-4 h-4 text-amber-600" />
            Quick Lead Assignment
          </span>
          <select
            value={selectedLeadId}
            onChange={(e) => setSelectedLeadId(e.target.value)}
            className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
          >
            <option value="">Select student lead...</option>
            {leads.map((l) => (
              <option key={l.id} value={l.id}>
                {l.full_name} ({l.student_uid}) · Current: {l.counsellor_name || 'Unassigned'}
              </option>
            ))}
          </select>
          <select
            value={targetCounsellorId}
            onChange={(e) => setTargetCounsellorId(e.target.value)}
            className="min-w-[180px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
          >
            <option value="">Target counsellor...</option>
            {counsellors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name} ({c.employee_code})
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!selectedLeadId || !targetCounsellorId}
            className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium disabled:opacity-50 cursor-pointer"
          >
            Assign Lead
          </button>
          {assignMsg && <span className="text-emerald-600 dark:text-emerald-400 font-medium">{assignMsg}</span>}
        </form>
      )}

      {/* Counsellor Leaderboard Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {counsellors.map((c, idx) => {
          const callPct = Math.min(100, Math.round(((c.calls_today || 0) / Math.max(1, c.daily_call_target)) * 100));
          const admPct = Math.min(100, Math.round(((c.admitted_count || 0) / Math.max(1, c.monthly_admission_target)) * 100));

          return (
            <div
              key={c.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 flex items-center justify-center font-bold text-sm shrink-0">
                    {c.full_name.charAt(0)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {c.full_name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {c.employee_code} · {c.branch_name || 'All Campuses'}
                    </div>
                  </div>
                </div>
                <div className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                  <Award className="w-3.5 h-3.5" />
                  #{idx + 1}
                </div>
              </div>

              <div className="text-xs text-slate-600 dark:text-slate-400">{c.specialization}</div>

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-center">
                <div>
                  <div className="font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                    {c.total_leads ?? 0}
                  </div>
                  <div className="text-[10px] text-slate-500">Assigned</div>
                </div>
                <div>
                  <div className="font-mono text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {c.admitted_count ?? 0}
                  </div>
                  <div className="text-[10px] text-slate-500">Admitted</div>
                </div>
                <div>
                  <div className="font-mono text-base font-bold tabular-nums text-amber-700 dark:text-amber-400">
                    {c.conversion_rate ?? 0}%
                  </div>
                  <div className="text-[10px] text-slate-500">Conv. Rate</div>
                </div>
              </div>

              {/* Target Progress Bars */}
              <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                      <PhoneCall className="w-3 h-3" />
                      Daily Calls
                    </span>
                    <span className="font-mono tabular-nums">
                      {c.calls_today ?? 0} / {c.daily_call_target}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-amber-600 rounded-full" style={{ width: `${callPct}%` }} />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                      <Target className="w-3 h-3" />
                      Monthly Admissions Goal
                    </span>
                    <span className="font-mono tabular-nums">
                      {c.admitted_count ?? 0} / {c.monthly_admission_target}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${admPct}%` }} />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                <span>Total outreach logs: <strong className="font-mono">{c.comms_count ?? 0}</strong></span>
                {(c.overdue_tasks ?? 0) > 0 && (
                  <span className="text-red-600 dark:text-red-400 font-medium">
                    {c.overdue_tasks} overdue
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
