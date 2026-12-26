import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  Mail,
  MessageSquare,
  Phone,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch, formatCurrency, formatDateTime, GOETHE_ASSETS } from '../lib/api';
import { can } from '../lib/permissions';
import {
  PIPELINE_STAGES,
  type AdmissionHistoryItem,
  type ApplicationRecord,
  type CommunicationLog,
  type DocumentRecord,
  type FollowUpTask,
  type LeadRecord,
  type PaymentRecord,
  type PipelineStage,
  type User,
} from '../types';

interface LeadDetailDrawerProps {
  leadId: number | null;
  currentUser: User;
  onClose: () => void;
  onUpdated: () => void;
  onOpenAI: (leadId: number) => void;
}

interface LeadDetailResponse {
  lead: LeadRecord;
  history: AdmissionHistoryItem[];
  tasks: FollowUpTask[];
  communications: CommunicationLog[];
  application: ApplicationRecord | null;
  documents: DocumentRecord[];
  payments: PaymentRecord[];
}

export const LeadDetailDrawer: React.FC<LeadDetailDrawerProps> = ({
  leadId,
  currentUser,
  onClose,
  onUpdated,
  onOpenAI,
}) => {
  const [data, setData] = useState<LeadDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'overview' | 'comms' | 'tasks' | 'admissions'>('overview');

  // Inline quick forms
  const [commChannel, setCommChannel] = useState<'WhatsApp' | 'Email' | 'Call'>('WhatsApp');
  const [commBody, setCommBody] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDue, setTaskDue] = useState('');
  const [docType, setDocType] = useState('ID Proof (Aadhaar / Passport)');
  const [docFile, setDocFile] = useState('');
  const [payType, setPayType] = useState<'Application Fee' | 'Registration Deposit' | 'Tuition Installment'>('Registration Deposit');
  const [payAmount, setPayAmount] = useState('5000');

  const canEdit = can(currentUser, 'workLeads');
  const canRecordPayments = can(currentUser, 'recordPayments');
  const showFinance = can(currentUser, 'viewFinance');

  const loadDetail = async (id: number) => {
    setLoading(true);
    try {
      const res = await apiFetch<LeadDetailResponse>(`/api/leads/${id}/detail`);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (leadId) {
      setTab('overview');
      void loadDetail(leadId);
    } else {
      setData(null);
    }
  }, [leadId]);

  if (!leadId) return null;

  const handleStageChange = async (stage: PipelineStage) => {
    await apiFetch(`/api/leads/${leadId}/stage`, {
      method: 'PATCH',
      body: JSON.stringify({ stage }),
    });
    await loadDetail(leadId);
    onUpdated();
  };

  const handleLogComm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commBody.trim()) return;
    await apiFetch('/api/communications', {
      method: 'POST',
      body: JSON.stringify({
        lead_id: leadId,
        channel: commChannel,
        direction: 'Outbound',
        message_body: commBody.trim(),
      }),
    });
    setCommBody('');
    await loadDetail(leadId);
    onUpdated();
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || !taskDue) return;
    await apiFetch('/api/followups', {
      method: 'POST',
      body: JSON.stringify({
        lead_id: leadId,
        title: taskTitle.trim(),
        task_type: 'Call',
        due_at: new Date(taskDue).toISOString(),
        priority: 'Medium',
      }),
    });
    setTaskTitle('');
    setTaskDue('');
    await loadDetail(leadId);
    onUpdated();
  };

  const handleUpdateApplication = async (status: string) => {
    await apiFetch(`/api/leads/${leadId}/application`, {
      method: 'POST',
      body: JSON.stringify({ status, notes: `Updated to ${status}` }),
    });
    await loadDetail(leadId);
    onUpdated();
  };

  const handleAddDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docFile.trim()) return;
    await apiFetch(`/api/leads/${leadId}/documents`, {
      method: 'POST',
      body: JSON.stringify({ doc_type: docType, file_name: docFile.trim() }),
    });
    setDocFile('');
    await loadDetail(leadId);
  };

  const handleVerifyDoc = async (docId: number, status: 'Verified' | 'Rejected') => {
    await apiFetch(`/api/documents/${docId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadDetail(leadId);
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number(payAmount)) return;
    await apiFetch(`/api/leads/${leadId}/payments`, {
      method: 'POST',
      body: JSON.stringify({
        payment_type: payType,
        amount: Number(payAmount),
        payment_method: 'UPI / Bank Transfer',
        status: 'Paid',
      }),
    });
    await loadDetail(leadId);
    onUpdated();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col overflow-hidden">
        {/* Course Visual Header */}
        <div className="relative h-32 bg-slate-900 shrink-0 overflow-hidden">
          <img
            src={data?.lead.course_image || GOETHE_ASSETS.heroCampus}
            alt={data?.lead.course_name || 'Goethe Kolleg Course'}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-50"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/60 to-transparent" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close student profile"
            className="absolute top-3 right-3 p-1.5 rounded-lg bg-slate-950/60 text-white hover:bg-slate-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          {data && (
            <div className="absolute bottom-3 left-5 right-5 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-[11px] text-amber-300">
                  {data.lead.student_uid} · {data.lead.course_name}
                </div>
                <h2 className="font-display text-lg font-bold text-white truncate">
                  {data.lead.full_name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onOpenAI(leadId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium shrink-0 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                AI Assist
              </button>
            </div>
          )}
        </div>

        {/* Stage Bar & Tabs */}
        {data && (
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950/60">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">Stage:</span>
              {canEdit ? (
                <select
                  value={data.lead.stage}
                  onChange={(e) => void handleStageChange(e.target.value as PipelineStage)}
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium"
                >
                  {PIPELINE_STAGES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="font-semibold">{data.lead.stage}</span>
              )}
            </div>

            <div className="flex items-center gap-1 text-xs">
              {(
                [
                  { id: 'overview', label: 'Profile' },
                  { id: 'comms', label: `Comms (${data.communications.length})` },
                  { id: 'tasks', label: `Tasks (${data.tasks.length})` },
                  { id: 'admissions', label: showFinance ? 'App & Fees' : 'Application' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    tab === t.id
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-5 text-xs space-y-5">
          {loading || !data ? (
            <div className="py-12 text-center text-slate-500">Loading student 360 profile...</div>
          ) : (
            <>
              {tab === 'overview' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">Phone</div>
                      <div className="font-mono font-medium mt-0.5 flex items-center gap-1">
                        <Phone className="w-3 h-3 text-amber-600" />
                        {data.lead.phone}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">Email</div>
                      <div className="font-medium mt-0.5 truncate flex items-center gap-1">
                        <Mail className="w-3 h-3 text-amber-600 shrink-0" />
                        {data.lead.email}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">{showFinance ? 'Campus & Fee' : 'Campus'}</div>
                      <div className="font-medium mt-0.5">
                        {showFinance
                          ? `${data.lead.branch_name ? `${data.lead.branch_name} · ` : ''}${formatCurrency(data.lead.tuition_fee || 0)}`
                          : data.lead.branch_name || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">Guardian</div>
                      <div className="mt-0.5">{data.lead.guardian_name || '—'} {data.lead.guardian_phone ? `(${data.lead.guardian_phone})` : ''}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">Country</div>
                      <div className="mt-0.5">{data.lead.country}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">Occupation</div>
                      <div className="mt-0.5">{data.lead.occupation}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">Qualification</div>
                      <div className="mt-0.5">{data.lead.qualification || '—'} {data.lead.percentage_gpa ? `· ${data.lead.percentage_gpa}` : ''}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">Counsellor & Source</div>
                      <div className="mt-0.5">{data.lead.counsellor_name || 'Unassigned'} · {data.lead.source_name || 'Source not specified'}</div>
                    </div>
                  </div>

                  {data.lead.notes && (
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                      <div className="text-[11px] font-semibold text-slate-500 mb-1">Counsellor Notes</div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{data.lead.notes}</p>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <div className="font-semibold text-slate-900 dark:text-white">Admission History</div>
                    <div className="space-y-2">
                      {data.history.map((h) => (
                        <div key={h.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
                          <div>
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {h.from_stage ? `${h.from_stage} → ${h.to_stage}` : h.to_stage}
                            </div>
                            <div className="text-slate-500 mt-0.5">{h.note}</div>
                          </div>
                          <div className="text-right font-mono text-[10px] text-slate-400 shrink-0">
                            <div>{formatDateTime(h.created_at)}</div>
                            <div>{h.changed_by_name || 'System'}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'comms' && (
                <div className="space-y-4">
                  {canEdit && (
                    <form onSubmit={handleLogComm} className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-amber-600" />
                          Log Outreach
                        </span>
                        <select
                          value={commChannel}
                          onChange={(e) => setCommChannel(e.target.value as 'WhatsApp' | 'Email' | 'Call')}
                          className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-xs"
                        >
                          <option value="WhatsApp">WhatsApp</option>
                          <option value="Call">Call</option>
                          <option value="Email">Email</option>
                        </select>
                      </div>
                      <textarea
                        rows={2}
                        required
                        value={commBody}
                        onChange={(e) => setCommBody(e.target.value)}
                        placeholder="Write WhatsApp message, email summary, or call notes..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer"
                      >
                        Send & Log
                      </button>
                    </form>
                  )}

                  <div className="space-y-2">
                    {data.communications.map((c) => (
                      <div key={c.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-amber-700 dark:text-amber-400">
                            {c.channel} ({c.direction}) · {c.user_name}
                          </span>
                          <span className="font-mono text-slate-400">{formatDateTime(c.created_at)}</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300">{c.message_body}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'tasks' && (
                <div className="space-y-4">
                  {canEdit && (
                    <form onSubmit={handleAddTask} className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="font-semibold flex items-center gap-1.5">
                        <CalendarClock className="w-3.5 h-3.5 text-amber-600" />
                        Schedule Follow-up Reminder
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          required
                          value={taskTitle}
                          onChange={(e) => setTaskTitle(e.target.value)}
                          placeholder="e.g. Call regarding A1 German batch fee"
                          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        />
                        <input
                          type="datetime-local"
                          required
                          value={taskDue}
                          onChange={(e) => setTaskDue(e.target.value)}
                          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        />
                      </div>
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer"
                      >
                        Schedule Task
                      </button>
                    </form>
                  )}

                  <div className="space-y-2">
                    {data.tasks.map((t) => (
                      <div key={t.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100">{t.title}</div>
                          <div className="font-mono text-[10px] text-slate-400">
                            Due: {formatDateTime(t.due_at)} · {t.status}
                          </div>
                        </div>
                        {canEdit && t.status !== 'Completed' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/followups/${t.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ action: 'complete', outcome_notes: 'Completed via Student 360 drawer' }),
                              });
                              await loadDetail(leadId);
                              onUpdated();
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Complete
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'admissions' && (
                <div className="space-y-5">
                  {/* Application Status */}
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold flex items-center gap-1.5">
                        <FileCheck2 className="w-3.5 h-3.5 text-amber-600" />
                        Application Record
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {data.application ? `${data.application.application_no} · ${data.application.status}` : 'Not created'}
                      </span>
                    </div>
                    {canEdit && (
                      <div className="flex flex-wrap gap-1.5">
                        {(['Draft', 'Submitted', 'Under Review', 'Approved', 'Rejected'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => void handleUpdateApplication(st)}
                            className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${
                              data.application?.status === st
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Documents */}
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="font-semibold">Verification Documents</div>
                    {canEdit && (
                      <form onSubmit={handleAddDocument} className="flex flex-wrap gap-2">
                        <input
                          value={docType}
                          onChange={(e) => setDocType(e.target.value)}
                          placeholder="Document type"
                          className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        />
                        <input
                          required
                          value={docFile}
                          onChange={(e) => setDocFile(e.target.value)}
                          placeholder="File name (e.g. aadhaar.pdf)"
                          className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        />
                        <button type="submit" className="px-3 py-1.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium cursor-pointer">
                          Add Doc
                        </button>
                      </form>
                    )}
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.documents.map((d) => (
                        <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-medium">{d.doc_type}</div>
                            <div className="font-mono text-[10px] text-slate-400">
                              {d.file_name} · {d.status}
                            </div>
                          </div>
                          {canEdit && d.status === 'Pending' && (
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => void handleVerifyDoc(d.id, 'Verified')}
                                className="px-2 py-1 rounded bg-emerald-600 text-white text-[11px] cursor-pointer"
                              >
                                Verify
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleVerifyDoc(d.id, 'Rejected')}
                                className="px-2 py-1 rounded border border-red-300 text-red-600 text-[11px] cursor-pointer"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Payments */}
                  {showFinance && (
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="font-semibold flex items-center gap-1.5">
                        <CreditCard className="w-3.5 h-3.5 text-amber-600" />
                        Fee Payments Ledger (INR)
                      </div>
                      {canRecordPayments && (
                        <form onSubmit={handleRecordPayment} className="flex flex-wrap gap-2">
                          <select
                            value={payType}
                            onChange={(e) =>
                              setPayType(e.target.value as 'Application Fee' | 'Registration Deposit' | 'Tuition Installment')
                            }
                            className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          >
                            <option value="Application Fee">Application Fee</option>
                            <option value="Registration Deposit">Registration Deposit</option>
                            <option value="Tuition Installment">Tuition Installment</option>
                          </select>
                          <input
                            type="number"
                            min={100}
                            required
                            value={payAmount}
                            onChange={(e) => setPayAmount(e.target.value)}
                            className="w-28 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                          />
                          <button type="submit" className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer">
                            Record Payment
                          </button>
                        </form>
                      )}
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.payments.map((p) => (
                          <div key={p.id} className="py-2 flex items-center justify-between">
                            <div>
                              <div className="font-medium">{p.payment_type}</div>
                              <div className="font-mono text-[10px] text-slate-400">
                                {p.receipt_no} · {p.payment_method}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                                {formatCurrency(p.amount)}
                              </div>
                              <div className="text-[10px] text-slate-400">{p.status}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
