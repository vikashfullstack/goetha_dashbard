import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  List,
  Plus,
  ShieldAlert,
  X,
} from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import { can } from '../lib/permissions';
import type { Counsellor, FollowUpTask, LeadRecord, User } from '../types';

interface FollowUpsViewProps {
  currentUser: User;
  tasks: FollowUpTask[];
  leads: LeadRecord[];
  counsellors: Counsellor[];
  onRefresh: () => void;
  onOpenLead: (leadId: number) => void;
}

export const FollowUpsView: React.FC<FollowUpsViewProps> = ({
  currentUser,
  tasks,
  leads,
  counsellors,
  onRefresh,
  onOpenLead,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'Overdue' | 'Pending' | 'Escalated' | 'Completed'>('all');
  const [viewMode, setViewMode] = useState<'agenda' | 'calendar'>('agenda');
  const [createOpen, setCreateOpen] = useState(false);

  const [leadId, setLeadId] = useState<number>(0);
  const [counsellorId, setCounsellorId] = useState<number>(0);
  const [title, setTitle] = useState('');
  const [taskType, setTaskType] = useState<'Call' | 'WhatsApp' | 'Email' | 'Counselling Session' | 'Document Check'>('Call');
  const [dueAt, setDueAt] = useState('');
  const [priority, setPriority] = useState<'High' | 'Medium' | 'Low'>('Medium');

  const [actionTask, setActionTask] = useState<{ task: FollowUpTask; mode: 'complete' | 'reschedule' | 'escalate' } | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [rescheduleDate, setRescheduleDate] = useState('');

  const canEdit = can(currentUser, 'workLeads');
  const nowIso = new Date().toISOString();

  const isOverdue = (t: FollowUpTask) => t.status === 'Overdue' || (t.status === 'Pending' && t.due_at < nowIso);

  const overdueCount = useMemo(() => tasks.filter(isOverdue).length, [tasks, nowIso]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'Overdue') return isOverdue(t);
      return t.status === statusFilter;
    });
  }, [tasks, statusFilter, nowIso]);

  const calendarDays = useMemo(() => {
    const groups = new Map<string, FollowUpTask[]>();
    for (const t of filteredTasks) {
      const dayKey = t.due_at.slice(0, 10);
      const list = groups.get(dayKey) || [];
      list.push(t);
      groups.set(dayKey, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredTasks]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadId || !title.trim() || !dueAt) return;
    await apiFetch('/api/followups', {
      method: 'POST',
      body: JSON.stringify({
        lead_id: leadId,
        counsellor_id: counsellorId || undefined,
        title: title.trim(),
        task_type: taskType,
        due_at: new Date(dueAt).toISOString(),
        priority,
      }),
    });
    setCreateOpen(false);
    setTitle('');
    setDueAt('');
    onRefresh();
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTask) return;
    await apiFetch(`/api/followups/${actionTask.task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        action: actionTask.mode,
        outcome_notes: actionNote.trim() || undefined,
        due_at: actionTask.mode === 'reschedule' && rescheduleDate ? new Date(rescheduleDate).toISOString() : undefined,
        escalation_reason: actionTask.mode === 'escalate' ? actionNote.trim() || 'Escalated for manager intervention' : undefined,
      }),
    });
    setActionTask(null);
    setActionNote('');
    setRescheduleDate('');
    onRefresh();
  };

  return (
    <div className="space-y-4">
      {/* Overdue Alert Banner */}
      {overdueCount > 0 && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-red-800 dark:text-red-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              <strong>{overdueCount} overdue follow-up task{overdueCount === 1 ? '' : 's'}</strong> require immediate outreach or escalation to an admin.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setStatusFilter('Overdue')}
            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium cursor-pointer"
          >
            Review Overdue
          </button>
        </div>
      )}

      {/* Filter & View Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(['all', 'Overdue', 'Pending', 'Escalated', 'Completed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                statusFilter === st
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {st === 'all' ? `All (${tasks.length})` : st}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('agenda')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md cursor-pointer ${
                viewMode === 'agenda' ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium' : 'text-slate-500'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Agenda
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md cursor-pointer ${
                viewMode === 'calendar' ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium' : 'text-slate-500'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              Schedule
            </button>
          </div>

          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setLeadId(leads[0]?.id || 0);
                setCounsellorId(counsellors[0]?.id || 0);
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Schedule Follow-up
            </button>
          )}
        </div>
      </div>

      {/* Agenda List View */}
      {viewMode === 'agenda' ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
          {filteredTasks.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">No follow-up tasks in this filter.</div>
          ) : (
            filteredTasks.map((t) => {
              const overdue = isOverdue(t);
              return (
                <div key={t.id} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenLead(t.lead_id)}
                        className="font-semibold text-slate-900 dark:text-slate-100 hover:text-amber-600 dark:hover:text-amber-400 text-left cursor-pointer"
                      >
                        {t.title}
                      </button>
                      <span
                        className={`font-mono text-[11px] font-medium ${
                          overdue
                            ? 'text-red-600 dark:text-red-400'
                            : t.status === 'Completed'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : t.status === 'Escalated'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-500'
                        }`}
                      >
                        · {overdue ? 'Overdue' : t.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.student_name} ({t.student_uid}) · {t.course_name} · {t.task_type} · Counsellor: {t.counsellor_name || 'Unassigned'}
                    </div>
                    {t.outcome_notes && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">Outcome: {t.outcome_notes}</div>
                    )}
                    {t.escalation_reason && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-400">
                        Escalated to {t.escalated_to_name || 'Manager'}: {t.escalation_reason}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right font-mono text-[11px]">
                      <div className={overdue ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-slate-600 dark:text-slate-400'}>
                        {formatDateTime(t.due_at)}
                      </div>
                      <div className="text-[10px] text-slate-400">{t.priority} Priority</div>
                    </div>

                    {canEdit && t.status !== 'Completed' && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActionTask({ task: t, mode: 'complete' });
                            setActionNote('');
                          }}
                          title="Mark complete"
                          className="p-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActionTask({ task: t, mode: 'reschedule' });
                            setActionNote('');
                            setRescheduleDate('');
                          }}
                          title="Reschedule"
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Clock className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActionTask({ task: t, mode: 'escalate' });
                            setActionNote('');
                          }}
                          title="Escalate to Manager"
                          className="p-1.5 rounded-lg border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                        >
                          <ShieldAlert className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* Schedule Day-Grouped Calendar View */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {calendarDays.map(([day, dayTasks]) => (
            <div key={day} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{day}</span>
                <span className="font-mono text-[11px] text-slate-400">{dayTasks.length} task(s)</span>
              </div>
              <div className="space-y-2">
                {dayTasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onOpenLead(t.lead_id)}
                    className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-amber-500 text-xs cursor-pointer"
                  >
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{t.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {t.student_name} · {t.task_type} · {t.status}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Task Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold">Schedule Follow-up Task</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className="block mb-1 font-medium">Student Lead *</label>
                <select
                  required
                  value={leadId}
                  onChange={(e) => setLeadId(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  {leads.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.full_name} ({l.student_uid}) — {l.course_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Task Title *</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Confirm German A1 batch schedule"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block mb-1 font-medium">Channel / Type</label>
                  <select
                    value={taskType}
                    onChange={(e) => setTaskType(e.target.value as FollowUpTask['task_type'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="Call">Call</option>
                    <option value="WhatsApp">WhatsApp</option>
                    <option value="Email">Email</option>
                    <option value="Counselling Session">Counselling Session</option>
                    <option value="Document Check">Document Check</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-medium">Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as 'High' | 'Medium' | 'Low')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block mb-1 font-medium">Due Date & Time *</label>
                  <input
                    type="datetime-local"
                    required
                    value={dueAt}
                    onChange={(e) => setDueAt(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Counsellor</label>
                  <select
                    value={counsellorId}
                    onChange={(e) => setCounsellorId(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    {counsellors.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCreateOpen(false)} className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer">
                  Create Task
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Complete / Reschedule / Escalate Modal */}
      {actionTask && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold capitalize">
                {actionTask.mode} Follow-up
              </h3>
              <button type="button" onClick={() => setActionTask(null)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-slate-500">{actionTask.task.title}</div>
            <form onSubmit={handleActionSubmit} className="space-y-3">
              {actionTask.mode === 'reschedule' && (
                <div>
                  <label className="block mb-1 font-medium">New Due Date & Time *</label>
                  <input
                    type="datetime-local"
                    required
                    value={rescheduleDate}
                    onChange={(e) => setRescheduleDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
              )}
              <div>
                <label className="block mb-1 font-medium">
                  {actionTask.mode === 'escalate' ? 'Escalation Reason' : 'Outcome / Notes'}
                </label>
                <textarea
                  rows={3}
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder="Enter call outcome or escalation context..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setActionTask(null)} className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium capitalize cursor-pointer">
                  Confirm {actionTask.mode}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
