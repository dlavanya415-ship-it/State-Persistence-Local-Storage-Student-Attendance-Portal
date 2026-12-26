/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {Bookmark, Check, Copy, Trash2, X} from 'lucide-react';
import {useState} from 'react';
import type {AttendanceRecord} from '../data/attendanceStore';
import {
  DEFAULT_MAX_DRAFT_LENGTH,
  type DraftReasonCode,
  type DraftState,
} from '../storage/persistence';

interface RecordDetailDrawerProps {
  record: AttendanceRecord | null;
  isBookmarked: boolean;
  draft: DraftState;
  draftWritePending: boolean;
  onClose: () => void;
  onToggleBookmark: (id: string) => void;
  onDraftChange: (patch: {note?: string; reasonCode?: DraftReasonCode}) => void;
  onClearDraft: () => void;
}

const REASON_OPTIONS: ReadonlyArray<{value: DraftReasonCode; label: string}> = [
  {value: 'none', label: 'No reason code'},
  {value: 'medical', label: 'Medical excuse'},
  {value: 'transport', label: 'Transit delay'},
  {value: 'academic', label: 'Academic activity'},
  {value: 'family', label: 'Family matter'},
  {value: 'other', label: 'Other note'},
];

const STATUS_LABEL_COLOR = {
  Present: 'text-emerald-700',
  Late: 'text-amber-700',
  Absent: 'text-red-700',
  Excused: 'text-slate-600',
} as const;

export function RecordDetailDrawer({
  record,
  isBookmarked,
  draft,
  draftWritePending,
  onClose,
  onToggleBookmark,
  onDraftChange,
  onClearDraft,
}: RecordDetailDrawerProps) {
  const [copied, setCopied] = useState(false);

  if (!record) {
    return null;
  }

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(record.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API may be restricted inside some frames
    }
  };

  const remainingChars = DEFAULT_MAX_DRAFT_LENGTH - draft.note.length;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-drawer-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/25 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col bg-white border-l border-slate-200 shadow-lg">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
              <span>{record.id}</span>
              <button
                type="button"
                onClick={handleCopyId}
                aria-label="Copy record ID"
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded px-1"
              >
                {copied ? (
                  <Check className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3" aria-hidden="true" />
                )}
                <span className="font-sans text-[11px]">{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <h2
              id="record-drawer-title"
              className="mt-1 text-lg font-semibold text-slate-900 truncate"
            >
              {record.studentName}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {record.department} · {record.courseCode} Section {record.section}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close record details"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Quick Bookmark Toggle */}
          <div className="flex items-center justify-between gap-3 pb-5 border-b border-slate-100">
            <div>
              <p className="text-xs font-medium text-slate-500">Attendance Status</p>
              <p className={`mt-0.5 text-sm font-semibold ${STATUS_LABEL_COLOR[record.status]}`}>
                {record.status}
                <span className="ml-2 font-mono text-xs font-normal text-slate-500 tabular-nums">
                  {record.date}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => onToggleBookmark(record.id)}
              className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                isBookmarked
                  ? 'border-blue-700 bg-blue-700 text-white hover:bg-blue-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Bookmark
                className="h-3.5 w-3.5"
                fill={isBookmarked ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
              {isBookmarked ? 'Bookmarked' : 'Bookmark'}
            </button>
          </div>

          {/* Metrics Grid */}
          <dl className="grid grid-cols-2 gap-4 pb-5 border-b border-slate-100">
            <div>
              <dt className="text-xs text-slate-500">Semester rate</dt>
              <dd className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                {record.attendancePct.toFixed(1)}%
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Days attended</dt>
              <dd className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                {record.semesterDaysPresent} / {record.semesterDaysTotal}
              </dd>
            </div>
            <div className="col-span-2">
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-blue-700 transition-transform origin-left"
                  style={{transform: `scaleX(${Math.min(1, record.attendancePct / 100)})`}}
                />
              </div>
              <p className="mt-2 text-xs text-slate-500 tabular-nums">
                {record.minutesLate > 0
                  ? `Recorded ${record.minutesLate} minutes late on ${record.date}.`
                  : `No tardiness logged for ${record.date}.`}
              </p>
            </div>
          </dl>

          {/* Ephemeral sessionStorage Draft Form */}
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Ephemeral follow-up draft
                </h3>
                <p className="text-xs text-slate-500">
                  Saved to sessionStorage for this tab only and cleared on tab close.
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor="draft-reason-select"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Reason code
              </label>
              <select
                id="draft-reason-select"
                value={draft.reasonCode}
                onChange={(e) =>
                  onDraftChange({reasonCode: e.target.value as DraftReasonCode})
                }
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                {REASON_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="draft-note-textarea"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Coordinator note
              </label>
              <textarea
                id="draft-note-textarea"
                rows={4}
                maxLength={DEFAULT_MAX_DRAFT_LENGTH}
                value={draft.note}
                onChange={(e) => onDraftChange({note: e.target.value})}
                placeholder="Write a brief follow-up note (control chars and raw HTML brackets are stripped automatically)..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 resize-none"
              />
              <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500 tabular-nums">
                <span>
                  {draftWritePending
                    ? 'Saving draft…'
                    : draft.updatedAt
                      ? 'Draft stored in sessionStorage'
                      : 'No draft saved'}
                </span>
                <span>{remainingChars} left</span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={onClearDraft}
                disabled={!draft.note && draft.reasonCode === 'none'}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-red-700 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded px-1 py-1"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear draft
              </button>
              <span className="text-[11px] text-slate-400">
                Non-PII note only
              </span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
