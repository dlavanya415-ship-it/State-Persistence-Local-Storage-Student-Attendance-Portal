/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from 'lucide-react';
import type {AttendanceRecord} from '../data/attendanceStore';
import type {
  AttendanceStatus,
  SortDirection,
  SortField,
} from '../storage/persistence';

interface AttendanceTableProps {
  rows: readonly AttendanceRecord[];
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  sortBy: SortField;
  sortDir: SortDirection;
  bookmarks: ReadonlySet<string>;
  selectedId: string | null;
  lastViewedId: string | null;
  isBookmarksView?: boolean;
  onSort: (field: SortField) => void;
  onPageChange: (page: number) => void;
  onToggleBookmark: (id: string) => void;
  onSelectRecord: (record: AttendanceRecord) => void;
  onResetFilters: () => void;
}

const STATUS_TEXT_CLASS: Record<AttendanceStatus, string> = {
  Present: 'text-emerald-700 font-medium',
  Late: 'text-amber-700 font-medium',
  Absent: 'text-red-700 font-medium',
  Excused: 'text-slate-600 font-medium',
};

function SortIcon({
  field,
  activeField,
  direction,
}: {
  field: SortField;
  activeField: SortField;
  direction: SortDirection;
}) {
  if (field !== activeField) {
    return <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />;
  }
  return direction === 'asc' ? (
    <ArrowUp className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
  ) : (
    <ArrowDown className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
  );
}

export function AttendanceTable({
  rows,
  total,
  page,
  totalPages,
  pageSize,
  sortBy,
  sortDir,
  bookmarks,
  selectedId,
  lastViewedId,
  isBookmarksView = false,
  onSort,
  onPageChange,
  onToggleBookmark,
  onSelectRecord,
  onResetFilters,
}: AttendanceTableProps) {
  const startRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endRow = Math.min(total, page * pageSize);

  const renderSortHeader = (
    label: string,
    field: SortField,
    align: 'left' | 'right' = 'left',
  ) => (
    <th
      scope="col"
      aria-sort={
        sortBy === field ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
      }
      className={`px-3.5 py-2.5 text-xs font-semibold text-slate-600 ${
        align === 'right' ? 'text-right' : 'text-left'
      }`}
    >
      <button
        type="button"
        onClick={() => onSort(field)}
        className={`inline-flex items-center gap-1 whitespace-nowrap hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded ${
          align === 'right' ? 'flex-row-reverse' : ''
        }`}
      >
        <span>{label}</span>
        <SortIcon field={field} activeField={sortBy} direction={sortDir} />
      </button>
    </th>
  );

  if (rows.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg px-6 py-16 text-center">
        <p className="text-sm font-semibold text-slate-900">
          {isBookmarksView
            ? 'No bookmarked student records match the current filters'
            : 'No attendance records match these filters'}
        </p>
        <p className="mt-1.5 text-sm text-slate-500 max-w-md mx-auto">
          {isBookmarksView
            ? 'Save records from the Attendance grid using the bookmark button to build a persistent watchlist synced across open tabs.'
            : 'Try widening the date range, clearing the search query, or switching back to all departments and statuses.'}
        </p>
        <button
          type="button"
          onClick={onResetFilters}
          className="mt-5 inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Reset filters
        </button>
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80">
              <th scope="col" className="w-11 px-3 py-2.5 text-center">
                <span className="sr-only">Bookmark</span>
              </th>
              {renderSortHeader('Record ID', 'id')}
              {renderSortHeader('Student', 'studentName')}
              <th
                scope="col"
                className="px-3.5 py-2.5 text-left text-xs font-semibold text-slate-600 whitespace-nowrap"
              >
                Department & Course
              </th>
              {renderSortHeader('Date', 'date')}
              {renderSortHeader('Status', 'status')}
              {renderSortHeader('Rate', 'attendancePct', 'right')}
              <th
                scope="col"
                className="px-3.5 py-2.5 text-right text-xs font-semibold text-slate-600 whitespace-nowrap"
              >
                Late (min)
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => {
              const isBookmarked = bookmarks.has(row.id);
              const isSelected = selectedId === row.id;
              const isLastViewed = lastViewedId === row.id;

              return (
                <tr
                  key={row.id}
                  onClick={() => onSelectRecord(row)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectRecord(row);
                    }
                  }}
                  className={`h-10 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
                    isSelected
                      ? 'bg-blue-50/70'
                      : 'hover:bg-slate-50/90'
                  }`}
                >
                  <td
                    className="px-2 py-1.5 text-center"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleBookmark(row.id);
                    }}
                  >
                    <button
                      type="button"
                      aria-label={
                        isBookmarked
                          ? `Remove bookmark for ${row.studentName}`
                          : `Bookmark ${row.studentName}`
                      }
                      aria-pressed={isBookmarked}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                        isBookmarked
                          ? 'text-blue-700 hover:bg-blue-100/70'
                          : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                      }`}
                    >
                      <Bookmark
                        className="h-3.5 w-3.5"
                        fill={isBookmarked ? 'currentColor' : 'none'}
                        aria-hidden="true"
                      />
                    </button>
                  </td>
                  <td className="px-3.5 py-2 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    {row.id}
                    {isLastViewed && (
                      <span className="ml-2 font-sans text-[11px] font-medium text-blue-700">
                        Last viewed
                      </span>
                    )}
                  </td>
                  <td className="px-3.5 py-2 font-medium text-slate-900 whitespace-nowrap">
                    {row.studentName}
                  </td>
                  <td className="px-3.5 py-2 text-slate-600 whitespace-nowrap">
                    <span>{row.department}</span>
                    <span className="mx-1.5 text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-xs text-slate-500">
                      {row.courseCode} ({row.section})
                    </span>
                  </td>
                  <td className="px-3.5 py-2 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    {row.date}
                  </td>
                  <td className="px-3.5 py-2 text-xs whitespace-nowrap">
                    <span className={STATUS_TEXT_CLASS[row.status]}>
                      {row.status}
                    </span>
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                    {row.attendancePct.toFixed(1)}%
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                    {row.minutesLate > 0 ? row.minutesLate : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/50 px-4 py-2.5 text-xs text-slate-600">
        <div className="tabular-nums whitespace-nowrap">
          Showing <span className="font-semibold text-slate-900">{startRow.toLocaleString()}</span>
          –
          <span className="font-semibold text-slate-900">{endRow.toLocaleString()}</span> of{' '}
          <span className="font-semibold text-slate-900">{total.toLocaleString()}</span> records
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(1)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            First
          </button>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Prev
          </button>
          <span className="px-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
            {page.toLocaleString()} / {totalPages.toLocaleString()}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(totalPages)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            Last
          </button>
        </div>
      </div>
    </div>
  );
}
