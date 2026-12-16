import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Edit3,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AIPromptTemplate, LeadRecord, User } from '../types';

interface AIAssistantViewProps {
  currentUser: User;
  leads: LeadRecord[];
  preselectedLeadId: number | null;
  onRefresh: () => void;
}

type AssistMode =
  | 'whatsapp_message'
  | 'call_script'
  | 'classify_lead'
  | 'objection_handling'
  | 'profile_summary'
  | 'next_action'
  | 'daily_performance';

const TOOLS: Array<{ id: AssistMode; label: string; needsLead: boolean; desc: string }> = [
  { id: 'whatsapp_message', label: 'WhatsApp Message', needsLead: true, desc: 'Warm, high-conversion WhatsApp outreach draft' },
  { id: 'call_script', label: 'Admission Call Script', needsLead: true, desc: '4-step structured counsellor call playbook' },
  { id: 'classify_lead', label: 'Classify & Score Lead', needsLead: true, desc: 'Updates Hot/Warm/Cold & 0-100 score in DB' },
  { id: 'objection_handling', label: 'Objection Handling', needsLead: true, desc: 'Fee, schedule & exam objection responses' },
  { id: 'profile_summary', label: 'Student Profile Summary', needsLead: true, desc: 'Executive readiness & risk synthesis' },
  { id: 'next_action', label: 'Next-Action Advisor', needsLead: true, desc: 'Optimal channel, timing & talking points' },
  { id: 'daily_performance', label: 'Daily Admissions Analysis', needsLead: false, desc: 'Live institution-wide pipeline briefing' },
];

export const AIAssistantView: React.FC<AIAssistantViewProps> = ({
  currentUser,
  leads,
  preselectedLeadId,
  onRefresh,
}) => {
  const [subTab, setSubTab] = useState<'workspace' | 'library'>('workspace');
  const [mode, setMode] = useState<AssistMode>('whatsapp_message');
  const [leadId, setLeadId] = useState<number>(preselectedLeadId || leads[0]?.id || 0);
  const [templateId, setTemplateId] = useState<string>('');
  const [customPrompt, setCustomPrompt] = useState('');
  const [output, setOutput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [loggedMsg, setLoggedMsg] = useState('');

  // Editable prompt library state
  const [prompts, setPrompts] = useState<AIPromptTemplate[]>([]);
  const [editingPrompt, setEditingPrompt] = useState<AIPromptTemplate | null>(null);
  const [pName, setPName] = useState('');
  const [pCategory, setPCategory] = useState<AIPromptTemplate['category']>('WhatsApp');
  const [pSystem, setPSystem] = useState('');
  const [pUser, setPUser] = useState('');

  const canEdit = currentUser.role !== 'viewer';
  const canDelete = currentUser.role === 'super_admin' || currentUser.role === 'admissions_manager';

  const loadPrompts = async () => {
    const res = await apiFetch<{ prompts: AIPromptTemplate[] }>('/api/ai/prompts');
    setPrompts(res.prompts);
  };

  useEffect(() => {
    void loadPrompts();
  }, []);

  useEffect(() => {
    if (preselectedLeadId) {
      setLeadId(preselectedLeadId);
    } else if (!leadId && leads.length > 0) {
      setLeadId(leads[0].id);
    }
  }, [preselectedLeadId, leads, leadId]);

  const activeTool = TOOLS.find((t) => t.id === mode)!;

  const handleGenerate = async () => {
    setError('');
    setLoggedMsg('');
    setGenerating(true);
    try {
      const res = await apiFetch<{ text: string; classification?: string; lead_score?: number }>('/api/ai/assist', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          lead_id: activeTool.needsLead ? leadId : undefined,
          template_id: templateId ? Number(templateId) : undefined,
          custom_prompt: customPrompt.trim() || undefined,
        }),
      });
      setOutput(res.text);
      if (mode === 'classify_lead') {
        onRefresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI generation failed');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = () => {
    if (!output) return;
    void navigator.clipboard.writeText(output);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleLogWhatsApp = async () => {
    if (!output || !leadId) return;
    await apiFetch('/api/communications', {
      method: 'POST',
      body: JSON.stringify({
        lead_id: leadId,
        channel: 'WhatsApp',
        direction: 'Outbound',
        message_body: output,
      }),
    });
    setLoggedMsg('Logged to Communication Center & student timeline.');
    onRefresh();
  };

  const handleSavePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pName.trim() || !pSystem.trim() || !pUser.trim()) return;
    if (editingPrompt) {
      await apiFetch(`/api/ai/prompts/${editingPrompt.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: pName.trim(),
          category: pCategory,
          system_prompt: pSystem.trim(),
          user_prompt_template: pUser.trim(),
        }),
      });
    } else {
      await apiFetch('/api/ai/prompts', {
        method: 'POST',
        body: JSON.stringify({
          name: pName.trim(),
          category: pCategory,
          system_prompt: pSystem.trim(),
          user_prompt_template: pUser.trim(),
        }),
      });
    }
    setEditingPrompt(null);
    setPName('');
    setPSystem('');
    setPUser('');
    await loadPrompts();
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            Goethe Kolleg AI Admission Assistant
          </h2>
          <p className="text-xs text-slate-500">
            Generate WhatsApp outreach, call scripts, lead scoring, objection playbooks, and daily briefings from live CRM context
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('workspace')}
            className={`px-3 py-1.5 rounded-md font-medium cursor-pointer ${
              subTab === 'workspace' ? 'bg-amber-600 text-white' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Assistant Workspace
          </button>
          <button
            type="button"
            onClick={() => setSubTab('library')}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md font-medium cursor-pointer ${
              subTab === 'library' ? 'bg-amber-600 text-white' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Prompt Library ({prompts.length})
          </button>
        </div>
      </div>

      {subTab === 'workspace' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Tool Controls */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <div className="space-y-1.5">
              <label className="font-semibold text-slate-700 dark:text-slate-300">Select Capability</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {TOOLS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setMode(t.id)}
                    className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                      mode === t.id
                        ? 'border-amber-600 bg-amber-50/70 dark:bg-amber-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{t.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{t.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {activeTool.needsLead && (
              <div>
                <label className="block mb-1 font-medium">Target Student Lead</label>
                <select
                  value={leadId}
                  onChange={(e) => setLeadId(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  {leads.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.full_name} ({l.student_uid}) — {l.course_name} [{l.stage}]
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block mb-1 font-medium">Prompt Template (Optional)</label>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="">Default Goethe Kolleg Persona</option>
                {prompts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.category})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block mb-1 font-medium">Additional Counsellor Instruction</label>
              <textarea
                rows={3}
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="e.g. Emphasize evening batch availability and Goethe-Zertifikat exam preparation..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={generating || (activeTool.needsLead && !leadId)}
              onClick={handleGenerate}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              {generating ? 'Generating with Gemini...' : `Run ${activeTool.label}`}
            </button>
          </div>

          {/* Right Output Canvas */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  AI Generated Output — {activeTool.label}
                </div>
                {output && (
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                    {canEdit && activeTool.needsLead && mode === 'whatsapp_message' && (
                      <button
                        type="button"
                        onClick={handleLogWhatsApp}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Log & Send WhatsApp
                      </button>
                    )}
                  </div>
                )}
              </div>

              {loggedMsg && (
                <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
                  {loggedMsg}
                </div>
              )}

              {output ? (
                <div className="whitespace-pre-wrap text-xs leading-relaxed text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 p-4 rounded-lg border border-slate-200 dark:border-slate-800 max-h-[58vh] overflow-y-auto">
                  {output}
                </div>
              ) : (
                <div className="h-64 flex flex-col items-center justify-center text-center text-xs text-slate-400 space-y-2">
                  <Sparkles className="w-7 h-7 text-amber-500/60" />
                  <p>Choose a student lead and capability on the left to generate institutional-grade guidance.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Editable Prompt Library */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
          <div className="lg:col-span-7 space-y-3">
            {prompts.map((p) => (
              <div key={p.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">{p.name}</div>
                    <div className="text-[11px] text-amber-700 dark:text-amber-400">{p.category}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPrompt(p);
                          setPName(p.name);
                          setPCategory(p.category);
                          setPSystem(p.system_prompt);
                          setPUser(p.user_prompt_template);
                        }}
                        className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/ai/prompts/${p.id}`, { method: 'DELETE' });
                          void loadPrompts();
                        }}
                        className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-slate-600 dark:text-slate-400">{p.system_prompt}</p>
                <div className="p-2.5 rounded bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  {p.user_prompt_template}
                </div>
              </div>
            ))}
          </div>

          {canEdit && (
            <form
              onSubmit={handleSavePrompt}
              className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 h-fit"
            >
              <div className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                {editingPrompt ? 'Edit Prompt Template' : 'Create Prompt Template'}
              </div>
              <div>
                <label className="block mb-1 font-medium">Template Name *</label>
                <input
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Category</label>
                <select
                  value={pCategory}
                  onChange={(e) => setPCategory(e.target.value as AIPromptTemplate['category'])}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  <option value="WhatsApp">WhatsApp</option>
                  <option value="Call Script">Call Script</option>
                  <option value="Objection Handling">Objection Handling</option>
                  <option value="Lead Classification">Lead Classification</option>
                  <option value="Profile Summary">Profile Summary</option>
                  <option value="Next Action">Next Action</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">System Instruction *</label>
                <textarea
                  rows={3}
                  required
                  value={pSystem}
                  onChange={(e) => setPSystem(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Prompt Pattern *</label>
                <textarea
                  rows={3}
                  required
                  value={pUser}
                  onChange={(e) => setPUser(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2">
                {editingPrompt && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPrompt(null);
                      setPName('');
                      setPSystem('');
                      setPUser('');
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer"
                >
                  {editingPrompt ? <Send className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  {editingPrompt ? 'Update Prompt' : 'Add Prompt'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
