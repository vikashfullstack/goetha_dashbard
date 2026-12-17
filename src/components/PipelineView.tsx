import React, { useState } from 'react';
import { GripVertical, Phone } from 'lucide-react';
import { apiFetch, GOETHE_ASSETS } from '../lib/api';
import { can } from '../lib/permissions';
import { PIPELINE_STAGES, type LeadRecord, type PipelineStage, type User } from '../types';

interface PipelineViewProps {
  currentUser: User;
  leads: LeadRecord[];
  onRefresh: () => void;
  onOpenLead: (leadId: number) => void;
}

export const PipelineView: React.FC<PipelineViewProps> = ({
  currentUser,
  leads,
  onRefresh,
  onOpenLead,
}) => {
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const canEdit = can(currentUser, 'workLeads');

  const moveStage = async (leadId: number, stage: PipelineStage) => {
    if (!canEdit) return;
    setUpdatingId(leadId);
    try {
      await apiFetch(`/api/leads/${leadId}/stage`, {
        method: 'PATCH',
        body: JSON.stringify({
          stage,
          lost_reason: stage === 'Not Interested / Lost' ? 'Moved to Lost in Pipeline' : undefined,
        }),
      });
      onRefresh();
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div>
          <span className="font-semibold text-slate-900 dark:text-white">11-Stage Admission Pipeline</span>
          <span className="text-slate-500 dark:text-slate-400 ml-2">
            Drag cards across columns or use the stage selector to trigger automatic follow-up tasks.
          </span>
        </div>
        <span className="font-mono text-slate-500">{leads.length} leads in view</span>
      </div>

      <div className="flex gap-4 overflow-x-auto pb-4">
        {PIPELINE_STAGES.map((stage) => {
          const items = leads.filter((l) => l.stage === stage);
          const headerAccent =
            stage === 'Admitted'
              ? 'text-emerald-700 dark:text-emerald-400'
              : stage === 'Not Interested / Lost'
              ? 'text-slate-500'
              : 'text-slate-900 dark:text-slate-100';

          return (
            <div
              key={stage}
              onDragOver={(e) => {
                if (canEdit) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (draggingId && canEdit) {
                  const draggedLead = leads.find((l) => l.id === draggingId);
                  if (draggedLead && draggedLead.stage !== stage) {
                    void moveStage(draggingId, stage);
                  }
                }
                setDraggingId(null);
              }}
              className="w-72 shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/60 flex flex-col max-h-[75vh]"
            >
              <div className="px-3.5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <h3 className={`text-xs font-semibold truncate ${headerAccent}`}>{stage}</h3>
                <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {items.length}
                </span>
              </div>

              <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                {items.length === 0 ? (
                  <div className="py-6 text-center text-[11px] text-slate-400">No leads</div>
                ) : (
                  items.map((lead) => (
                    <div
                      key={lead.id}
                      draggable={canEdit}
                      onDragStart={() => setDraggingId(lead.id)}
                      onDragEnd={() => setDraggingId(null)}
                      className={`rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2.5 transition-opacity ${
                        updatingId === lead.id ? 'opacity-50' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenLead(lead.id)}
                          className="text-left min-w-0 cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-amber-600 dark:hover:text-amber-400 truncate">
                            {lead.full_name}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {lead.student_uid} · Score {lead.lead_score}
                          </div>
                        </button>
                        {canEdit && <GripVertical className="w-3.5 h-3.5 text-slate-300 shrink-0 cursor-grab" />}
                      </div>

                      <div className="flex items-center gap-2">
                        <img
                          src={lead.course_image || GOETHE_ASSETS.heroCampus}
                          alt={lead.course_name || 'Course'}
                          referrerPolicy="no-referrer"
                          className="w-8 h-6 rounded object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                        />
                        <div className="min-w-0 text-[11px] text-slate-600 dark:text-slate-300 truncate">
                          {lead.course_name}
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1 truncate">
                          <Phone className="w-3 h-3" />
                          {lead.phone}
                        </span>
                        <span className="font-medium text-amber-700 dark:text-amber-400">
                          {lead.classification}
                        </span>
                      </div>

                      {canEdit && (
                        <select
                          value={lead.stage}
                          onChange={(e) => void moveStage(lead.id, e.target.value as PipelineStage)}
                          aria-label={`Change stage for ${lead.full_name}`}
                          className="w-full text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1"
                        >
                          {PIPELINE_STAGES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
