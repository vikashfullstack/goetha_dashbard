import React, { useEffect, useState } from 'react';
import { Mail, MessageSquare, Phone, Plus, Send, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import type { CommunicationLog, LeadRecord, MessageTemplate, User } from '../types';

interface CommunicationsViewProps {
  currentUser: User;
  leads: LeadRecord[];
  onRefresh: () => void;
  onOpenLead: (leadId: number) => void;
}

export const CommunicationsView: React.FC<CommunicationsViewProps> = ({
  currentUser,
  leads,
  onRefresh,
  onOpenLead,
}) => {
  const [logs, setLogs] = useState<CommunicationLog[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [channelFilter, setChannelFilter] = useState<'all' | 'WhatsApp' | 'Email' | 'Call'>('all');

  // Composer state
  const [leadId, setLeadId] = useState<number>(0);
  const [channel, setChannel] = useState<'WhatsApp' | 'Email' | 'Call'>('WhatsApp');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [duration, setDuration] = useState('');
  const [outcome, setOutcome] = useState('Connected — Interested');
  const [sending, setSending] = useState(false);

  // New template state
  const [tplName, setTplName] = useState('');
  const [tplChannel, setTplChannel] = useState<'WhatsApp' | 'Email'>('WhatsApp');
  const [tplBody, setTplBody] = useState('');

  const canEdit = currentUser.role !== 'viewer';
  const canManageTemplates = currentUser.role === 'super_admin' || currentUser.role === 'admissions_manager';

  const loadComms = async () => {
    const res = await apiFetch<{ logs: CommunicationLog[]; templates: MessageTemplate[] }>(
      `/api/communications?channel=${channelFilter}`
    );
    setLogs(res.logs);
    setTemplates(res.templates);
  };

  useEffect(() => {
    void loadComms();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelFilter]);

  useEffect(() => {
    if (!leadId && leads.length > 0) {
      setLeadId(leads[0].id);
    }
  }, [leads, leadId]);

  const applyTemplate = (tpl: MessageTemplate) => {
    const selectedLead = leads.find((l) => l.id === leadId);
    const rendered = tpl.body
      .replace(/\{\{student_name\}\}/g, selectedLead?.full_name || 'Student')
      .replace(/\{\{course_name\}\}/g, selectedLead?.course_name || 'Goethe Kolleg Course')
      .replace(/\{\{counsellor_name\}\}/g, currentUser.full_name)
      .replace(/\{\{branch_name\}\}/g, selectedLead?.branch_name || 'Goethe Kolleg');
    setChannel(tpl.channel);
    if (tpl.subject) setSubject(tpl.subject);
    setBody(rendered);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadId || !body.trim()) return;
    setSending(true);
    try {
      await apiFetch('/api/communications', {
        method: 'POST',
        body: JSON.stringify({
          lead_id: leadId,
          channel,
          direction: 'Outbound',
          subject: channel === 'Email' ? subject : undefined,
          message_body: body.trim(),
          duration_seconds: channel === 'Call' && duration ? Number(duration) : undefined,
          call_outcome: channel === 'Call' ? outcome : undefined,
        }),
      });
      setBody('');
      setSubject('');
      setDuration('');
      await loadComms();
      onRefresh();
    } finally {
      setSending(false);
    }
  };

  const handleAddTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim() || !tplBody.trim()) return;
    await apiFetch('/api/templates', {
      method: 'POST',
      body: JSON.stringify({
        name: tplName.trim(),
        channel: tplChannel,
        body: tplBody.trim(),
        category: 'Admissions',
      }),
    });
    setTplName('');
    setTplBody('');
    await loadComms();
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left: Outreach Composer & Templates */}
      <div className="lg:col-span-5 space-y-5">
        {canEdit && (
          <form
            onSubmit={handleSend}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5 text-xs"
          >
            <div className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Multi-Channel Outreach Composer
            </div>

            <div>
              <label className="block mb-1 font-medium">Student Lead</label>
              <select
                value={leadId}
                onChange={(e) => setLeadId(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.full_name} ({l.student_uid}) · {l.course_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['WhatsApp', 'Email', 'Call'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={`py-2 px-3 rounded-lg border font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                    channel === ch
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {ch === 'WhatsApp' && <MessageSquare className="w-3.5 h-3.5" />}
                  {ch === 'Email' && <Mail className="w-3.5 h-3.5" />}
                  {ch === 'Call' && <Phone className="w-3.5 h-3.5" />}
                  {ch}
                </button>
              ))}
            </div>

            {channel === 'Email' && (
              <div>
                <label className="block mb-1 font-medium">Email Subject</label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Goethe Kolleg Course Brochure & Admission Dates"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            )}

            {channel === 'Call' && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block mb-1 font-medium">Duration (sec)</label>
                  <input
                    type="number"
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                    placeholder="240"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Call Outcome</label>
                  <select
                    value={outcome}
                    onChange={(e) => setOutcome(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="Connected — Interested">Connected — Interested</option>
                    <option value="Demo Class Booked">Demo Class Booked</option>
                    <option value="No Answer / Callback">No Answer / Callback</option>
                    <option value="Fee Discussion Pending">Fee Discussion Pending</option>
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="block mb-1 font-medium">
                {channel === 'Call' ? 'Call Summary Notes' : `${channel} Message Body`}
              </label>
              <textarea
                rows={4}
                required
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write message or click a template below..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>

            <button
              type="submit"
              disabled={sending}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {sending ? 'Logging...' : channel === 'Call' ? 'Log Call Activity' : `Send & Log ${channel}`}
            </button>
          </form>
        )}

        {/* Message Templates */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
          <div className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Goethe Kolleg Message Templates
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {templates.map((tpl) => (
              <div key={tpl.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="font-semibold text-amber-700 dark:text-amber-400 hover:underline text-left cursor-pointer"
                  >
                    {tpl.name} ({tpl.channel})
                  </button>
                  {canManageTemplates && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/templates/${tpl.id}`, { method: 'DELETE' });
                        void loadComms();
                      }}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">{tpl.body}</p>
              </div>
            ))}
          </div>

          {canManageTemplates && (
            <form onSubmit={handleAddTemplate} className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="flex gap-2">
                <input
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="New template title..."
                  className="flex-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <select
                  value={tplChannel}
                  onChange={(e) => setTplChannel(e.target.value as 'WhatsApp' | 'Email')}
                  className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  <option value="WhatsApp">WhatsApp</option>
                  <option value="Email">Email</option>
                </select>
              </div>
              <textarea
                rows={2}
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                placeholder="Template body (supports {{student_name}}, {{course_name}}, {{counsellor_name}})"
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Save Template
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Right: Communication Audit History */}
      <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Communication History
            </h2>
            <p className="text-xs text-slate-500">WhatsApp Business, Email, and Call logs synced across counsellors</p>
          </div>
          <div className="flex items-center gap-1 text-xs">
            {(['all', 'WhatsApp', 'Email', 'Call'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChannelFilter(ch)}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${
                  channelFilter === ch
                    ? 'bg-amber-600 text-white font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {ch === 'all' ? 'All' : ch}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 overflow-y-auto max-h-[72vh]">
          {logs.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">No communication records yet.</div>
          ) : (
            logs.map((log) => (
              <div key={log.id} className="p-4 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenLead(log.lead_id)}
                      className="font-semibold text-slate-900 dark:text-slate-100 hover:text-amber-600 cursor-pointer"
                    >
                      {log.student_name} ({log.student_uid})
                    </button>
                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                      · {log.channel} ({log.direction})
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400">
                    {formatDateTime(log.created_at)}
                  </span>
                </div>
                {log.subject && <div className="font-medium text-slate-700 dark:text-slate-300">Subject: {log.subject}</div>}
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{log.message_body}</p>
                <div className="text-[11px] text-slate-400 flex items-center gap-3">
                  <span>Logged by {log.user_name}</span>
                  <span>· Status: {log.status}</span>
                  {log.call_outcome && <span>· Outcome: {log.call_outcome}</span>}
                  {log.duration_seconds != null && <span>· {log.duration_seconds}s</span>}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
