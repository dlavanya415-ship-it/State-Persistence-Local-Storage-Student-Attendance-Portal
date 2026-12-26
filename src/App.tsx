/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AlertTriangle,
  Bookmark,
  ClipboardList,
  Database,
  Download,
  Gauge,
  Menu,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AttendanceTable} from './components/AttendanceTable';
import {PerformanceView} from './components/PerformanceView';
import {RecordDetailDrawer} from './components/RecordDetailDrawer';
import {StorageInspectorView} from './components/StorageInspectorView';
import {APP_CONFIG} from './config/env';
import {
  type AttendanceRecord,
  type AttendanceStore,
  buildAttendanceCsv,
  createAttendanceStore,
} from './data/attendanceStore';
import {
  type AppView,
  type BookmarkState,
  createDebouncedWriter,
  createDefaultBookmarkState,
  createDefaultDraftState,
  createDefaultFilterState,
  createPersistenceClient,
  type DraftReasonCode,
  type DraftState,
  type FilterState,
  type LastViewedState,
  PERSISTENCE_SCHEMA_VERSION,
  type PersistResult,
  type SortField,
  type StatusFilter,
  sanitizeMultiline,
  sanitizeSingleLine,
  DEFAULT_MAX_DRAFT_LENGTH,
} from './storage/persistence';

const STATUS_OPTIONS: readonly StatusFilter[] = [
  'All',
  'Present',
  'Late',
  'Absent',
  'Excused',
];

const VIEW_LABELS: Record<AppView, string> = {
  attendance: 'Attendance',
  bookmarks: 'Bookmarks',
  storage: 'Storage Inspector',
  performance: 'Performance',
};

interface LogEntry {
  id: number;
  message: string;
  at: string;
}

interface BenchmarkEntry {
  id: number;
  label: string;
  seedMs: number;
  queryMs: number;
  persistMs: number;
  ranAt: string;
}

function formatClock(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function hasActiveFilters(filters: FilterState): boolean {
  return (
    filters.query !== '' ||
    filters.status !== 'All' ||
    filters.department !== 'All' ||
    filters.dateFrom !== '' ||
    filters.dateTo !== '' ||
    filters.sortBy !== 'date' ||
    filters.sortDir !== 'desc'
  );
}

export default function App() {
  const persistence = useMemo(() => createPersistenceClient(), []);

  // Deterministic 60,000-record attendance store (re-seedable from Performance view)
  const [store, setStore] = useState<AttendanceStore>(() =>
    createAttendanceStore(APP_CONFIG.datasetSize, APP_CONFIG.maxQueryLength),
  );

  // Initial synchronous hydration from localStorage / sessionStorage
  const initialHydration = useMemo(() => {
    const filters = persistence.loadFilters();
    const bookmarks = persistence.loadBookmarks();
    const draft = persistence.loadDraft();
    const lastViewed = persistence.loadLastViewed();
    return {filters, bookmarks, draft, lastViewed};
  }, [persistence]);

  const [view, setView] = useState<AppView>(initialHydration.lastViewed.value.view);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [filters, setFilters] = useState<FilterState>(initialHydration.filters.value);
  const [searchInput, setSearchInput] = useState<string>(initialHydration.filters.value.query);
  const [bookmarks, setBookmarks] = useState<BookmarkState>(initialHydration.bookmarks.value);
  const [draft, setDraft] = useState<DraftState>(initialHydration.draft.value);
  const [lastViewed, setLastViewed] = useState<LastViewedState>(
    initialHydration.lastViewed.value,
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [lastPersistMs, setLastPersistMs] = useState<number | null>(null);
  const [persistWarning, setPersistWarning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draftWritePending, setDraftWritePending] = useState(false);
  const [crossTabSyncCount, setCrossTabSyncCount] = useState(0);
  const [, setInspectTick] = useState(0);
  const [recoveryLog, setRecoveryLog] = useState<LogEntry[]>(() => {
    const entries: LogEntry[] = [];
    let seq = 1;
    const checks = [
      {name: 'Filters (localStorage)', res: initialHydration.filters},
      {name: 'Bookmarks (localStorage)', res: initialHydration.bookmarks},
      {name: 'Draft (sessionStorage)', res: initialHydration.draft},
      {name: 'Last viewed (sessionStorage)', res: initialHydration.lastViewed},
    ];
    for (const check of checks) {
      if (check.res.recovered) {
        entries.push({
          id: seq++,
          message: `${check.name} recovered from ${check.res.reason}; reset to safe defaults.`,
          at: formatClock(),
        });
      }
    }
    return entries;
  });
  const [benchmarkHistory, setBenchmarkHistory] = useState<BenchmarkEntry[]>([]);

  const logSeqRef = useRef(recoveryLog.length + 1);
  const benchSeqRef = useRef(1);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pushLog = useCallback((message: string) => {
    const entry: LogEntry = {
      id: logSeqRef.current++,
      message,
      at: formatClock(),
    };
    setRecoveryLog((prev) => [entry, ...prev].slice(0, 12));
  }, []);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 3500);
  }, []);

  const handlePersistResult = useCallback(
    (result: PersistResult) => {
      setLastPersistMs(result.persistMs);
      if (result.ok) {
        setPersistWarning(null);
      } else if (result.warning) {
        setPersistWarning(result.warning);
        pushLog(`Write warning on ${result.key}: ${result.error ?? 'unknown'}.`);
      }
      setInspectTick((t) => t + 1);
    },
    [pushLog],
  );

  // Debounced writers for frequent updates (search query, draft typing, pagination)
  const filtersWriterRef = useRef<ReturnType<typeof createDebouncedWriter<FilterState>> | null>(
    null,
  );
  const draftWriterRef = useRef<ReturnType<typeof createDebouncedWriter<DraftState>> | null>(null);
  const lastViewedWriterRef = useRef<
    ReturnType<typeof createDebouncedWriter<LastViewedState>> | null
  >(null);

  if (!filtersWriterRef.current) {
    filtersWriterRef.current = createDebouncedWriter(
      (next) => persistence.saveFilters(next),
      APP_CONFIG.persistDebounceMs,
      handlePersistResult,
    );
  }
  if (!draftWriterRef.current) {
    draftWriterRef.current = createDebouncedWriter(
      (next) => persistence.saveDraft(next),
      APP_CONFIG.persistDebounceMs,
      (res) => {
        setDraftWritePending(false);
        handlePersistResult(res);
      },
    );
  }
  if (!lastViewedWriterRef.current) {
    lastViewedWriterRef.current = createDebouncedWriter(
      (next) => persistence.saveLastViewed(next),
      APP_CONFIG.persistDebounceMs,
      handlePersistResult,
    );
  }

  // Persist initial recovery cleanup warning if any key needed reset on boot
  useEffect(() => {
    const recoveredAny =
      initialHydration.filters.recovered ||
      initialHydration.bookmarks.recovered ||
      initialHydration.draft.recovered ||
      initialHydration.lastViewed.recovered;
    if (recoveredAny) {
      setPersistWarning(
        'One or more stored entries were unreadable or from a different schema version and were safely reset to defaults.',
      );
    }
  }, [initialHydration]);

  // Flush pending debounced writes before page hide / unload
  useEffect(() => {
    const flushAll = () => {
      filtersWriterRef.current?.flush();
      draftWriterRef.current?.flush();
      lastViewedWriterRef.current?.flush();
    };
    window.addEventListener('beforeunload', flushAll);
    return () => {
      window.removeEventListener('beforeunload', flushAll);
      flushAll();
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Cross-tab storage event sync (localStorage only)
  useEffect(() => {
    return persistence.subscribeCrossTab((event) => {
      setCrossTabSyncCount((c) => c + 1);
      if (event.slice === 'filters' && event.filters) {
        setFilters(event.filters);
        setSearchInput(event.filters.query);
        pushLog(
          event.recovered
            ? `Cross-tab filters update recovered from ${event.reason}.`
            : 'Synced filters from another browser tab.',
        );
      } else if (event.slice === 'bookmarks' && event.bookmarks) {
        setBookmarks(event.bookmarks);
        pushLog(
          event.recovered
            ? `Cross-tab bookmarks update recovered from ${event.reason}.`
            : `Synced ${event.bookmarks.ids.length} bookmarks from another browser tab.`,
        );
      }
      setInspectTick((t) => t + 1);
    });
  }, [persistence, pushLog]);

  // Debounce raw search box text into persisted FilterState
  useEffect(() => {
    const sanitized = sanitizeSingleLine(searchInput, APP_CONFIG.maxQueryLength);
    if (sanitized === filters.query) {
      return;
    }
    const timer = setTimeout(() => {
      setFilters((prev) => {
        if (prev.query === sanitized) {
          return prev;
        }
        const next: FilterState = {...prev, query: sanitized, page: 1};
        filtersWriterRef.current?.schedule(next);
        return next;
      });
    }, 120);
    return () => clearTimeout(timer);
  }, [searchInput, filters.query]);

  // Persist last-viewed view & page to sessionStorage
  useEffect(() => {
    const next: LastViewedState = {
      ...lastViewed,
      view,
      page: filters.page,
      viewedAt: new Date().toISOString(),
    };
    lastViewedWriterRef.current?.schedule(next);
  }, [view, filters.page]); // eslint-disable-line react-hooks/exhaustive-deps

  const bookmarkSet = useMemo(() => new Set(bookmarks.ids), [bookmarks.ids]);

  const effectiveFilters: FilterState = useMemo(
    () => (view === 'bookmarks' ? {...filters, bookmarksOnly: true} : {...filters, bookmarksOnly: false}),
    [filters, view],
  );

  const queryResult = useMemo(
    () =>
      store.query(effectiveFilters, {
        bookmarks: bookmarkSet,
        pageSize: APP_CONFIG.pageSize,
      }),
    [store, effectiveFilters, bookmarkSet],
  );

  const selectedRecord: AttendanceRecord | null = useMemo(() => {
    if (!selectedId) {
      return null;
    }
    return store.getById(selectedId) ?? null;
  }, [store, selectedId]);

  const updateFilters = useCallback((patch: Partial<FilterState>, immediate = false) => {
    setFilters((prev) => {
      const next: FilterState = {...prev, ...patch};
      if (immediate) {
        filtersWriterRef.current?.cancel();
        const res = persistence.saveFilters(next);
        handlePersistResult(res);
      } else {
        filtersWriterRef.current?.schedule(next);
      }
      return next;
    });
  }, [persistence, handlePersistResult]);

  const handleSort = useCallback(
    (field: SortField) => {
      setFilters((prev) => {
        const nextDir =
          prev.sortBy === field ? (prev.sortDir === 'asc' ? 'desc' : 'asc') : field === 'date' || field === 'attendancePct' ? 'desc' : 'asc';
        const next: FilterState = {...prev, sortBy: field, sortDir: nextDir, page: 1};
        filtersWriterRef.current?.schedule(next);
        return next;
      });
    },
    [],
  );

  const handleResetFilters = useCallback(() => {
    const defaults = createDefaultFilterState();
    setSearchInput('');
    setFilters(defaults);
    filtersWriterRef.current?.cancel();
    handlePersistResult(persistence.saveFilters(defaults));
    showNotice('Filters reset to defaults.');
  }, [persistence, handlePersistResult, showNotice]);

  const handleToggleBookmark = useCallback(
    (id: string) => {
      setBookmarks((prev) => {
        const exists = prev.ids.includes(id);
        let nextIds: string[];
        if (exists) {
          nextIds = prev.ids.filter((item) => item !== id);
        } else {
          if (prev.ids.length >= APP_CONFIG.maxBookmarks) {
            showNotice(
              `Bookmark limit reached (${APP_CONFIG.maxBookmarks}). Remove one to add another.`,
            );
            return prev;
          }
          nextIds = [id, ...prev.ids];
        }
        const next: BookmarkState = {
          ids: nextIds,
          updatedAt: new Date().toISOString(),
        };
        const res = persistence.saveBookmarks(next);
        handlePersistResult(res);
        return next;
      });
    },
    [persistence, handlePersistResult, showNotice],
  );

  const handleClearBookmarks = useCallback(() => {
    const empty = createDefaultBookmarkState();
    setBookmarks(empty);
    handlePersistResult(persistence.saveBookmarks(empty));
    pushLog('Cleared all bookmarks from localStorage.');
    showNotice('All bookmarks cleared.');
  }, [persistence, handlePersistResult, pushLog, showNotice]);

  const handleSelectRecord = useCallback(
    (record: AttendanceRecord) => {
      setSelectedId(record.id);
      const nextLastViewed: LastViewedState = {
        studentId: record.id,
        page: queryResult.page,
        scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
        view,
        viewedAt: new Date().toISOString(),
      };
      setLastViewed(nextLastViewed);
      lastViewedWriterRef.current?.schedule(nextLastViewed);

      // Keep existing draft if it belongs to this student; otherwise start fresh for this student
      setDraft((prev) => {
        if (prev.studentId === record.id) {
          return prev;
        }
        return {
          studentId: record.id,
          note: '',
          reasonCode: 'none',
          updatedAt: '',
        };
      });
    },
    [queryResult.page, view],
  );

  const handleDraftChange = useCallback(
    (patch: {note?: string; reasonCode?: DraftReasonCode}) => {
      if (!selectedId) {
        return;
      }
      setDraftWritePending(true);
      setDraft((prev) => {
        const next: DraftState = {
          studentId: selectedId,
          note:
            patch.note !== undefined
              ? sanitizeMultiline(patch.note, DEFAULT_MAX_DRAFT_LENGTH)
              : prev.note,
          reasonCode: patch.reasonCode ?? prev.reasonCode,
          updatedAt: new Date().toISOString(),
        };
        draftWriterRef.current?.schedule(next);
        return next;
      });
    },
    [selectedId],
  );

  const handleClearDraft = useCallback(() => {
    const empty = createDefaultDraftState();
    setDraft(empty);
    draftWriterRef.current?.cancel();
    setDraftWritePending(false);
    handlePersistResult(persistence.saveDraft(empty));
    showNotice('Draft note cleared from sessionStorage.');
  }, [persistence, handlePersistResult, showNotice]);

  const handleExportCsv = useCallback(() => {
    const csv = buildAttendanceCsv(queryResult.rows);
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `attendance-page-${queryResult.page}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showNotice(`Exported ${queryResult.rows.length} rows from page ${queryResult.page}.`);
  }, [queryResult.rows, queryResult.page, showNotice]);

  const handleResumeLastViewed = useCallback(() => {
    if (!lastViewed.studentId) {
      return;
    }
    const rec = store.getById(lastViewed.studentId);
    if (!rec) {
      showNotice(`Record ${lastViewed.studentId} is not available in the current dataset.`);
      return;
    }
    setView('attendance');
    updateFilters({page: lastViewed.page}, true);
    setSelectedId(rec.id);
  }, [lastViewed, store, updateFilters, showNotice]);

  // Storage Inspector actions
  const handleSimulateCorruptFilters = useCallback(() => {
    persistence.injectRawValue('filters', '{not-valid-json:::');
    pushLog(`Injected corrupt JSON into ${persistence.keys.filters}. Click "Re-hydrate & recover".`);
    setInspectTick((t) => t + 1);
  }, [persistence, pushLog]);

  const handleSimulateWrongVersion = useCallback(() => {
    persistence.injectRawValue(
      'filters',
      JSON.stringify({
        version: PERSISTENCE_SCHEMA_VERSION + 98,
        updatedAt: new Date().toISOString(),
        data: {query: 'legacy'},
      }),
    );
    pushLog(
      `Injected schema v${PERSISTENCE_SCHEMA_VERSION + 98} payload into ${persistence.keys.filters}. Click "Re-hydrate & recover".`,
    );
    setInspectTick((t) => t + 1);
  }, [persistence, pushLog]);

  const handleReloadFromStorage = useCallback(() => {
    const f = persistence.loadFilters();
    const b = persistence.loadBookmarks();
    const d = persistence.loadDraft();
    const lv = persistence.loadLastViewed();

    setFilters(f.value);
    setSearchInput(f.value.query);
    setBookmarks(b.value);
    setDraft(d.value);
    setLastViewed(lv.value);

    const recoveredReasons = [
      f.recovered ? `filters (${f.reason})` : null,
      b.recovered ? `bookmarks (${b.reason})` : null,
      d.recovered ? `draft (${d.reason})` : null,
      lv.recovered ? `lastViewed (${lv.reason})` : null,
    ].filter(Boolean);

    if (recoveredReasons.length > 0) {
      const msg = `Recovered safely from ${recoveredReasons.join(', ')}.`;
      setPersistWarning(msg);
      pushLog(msg);
      showNotice(msg);
    } else {
      setPersistWarning(null);
      pushLog('Re-hydrated all 4 storage slices with valid schemas.');
      showNotice('All storage slices validated cleanly.');
    }
    setInspectTick((t) => t + 1);
  }, [persistence, pushLog, showNotice]);

  const handleSimulateQuotaError = useCallback(() => {
    const quotaStorage = {
      getItem: () => null,
      removeItem: () => {},
      setItem: () => {
        const err = new DOMException('Quota exceeded (simulated)', 'QuotaExceededError');
        throw err;
      },
    };
    const throwingClient = createPersistenceClient({
      local: quotaStorage,
      session: quotaStorage,
    });
    const res = throwingClient.saveBookmarks(bookmarks);
    handlePersistResult(res);
    showNotice('Simulated QuotaExceededError handled gracefully without crashing.');
  }, [bookmarks, handlePersistResult, showNotice]);

  const handleClearAllStorage = useCallback(() => {
    filtersWriterRef.current?.cancel();
    draftWriterRef.current?.cancel();
    lastViewedWriterRef.current?.cancel();
    persistence.clearAll();
    const defaultFilters = createDefaultFilterState();
    setFilters(defaultFilters);
    setSearchInput('');
    setBookmarks(createDefaultBookmarkState());
    setDraft(createDefaultDraftState());
    setLastViewed({
      studentId: null,
      page: 1,
      scrollY: 0,
      view,
      viewedAt: '',
    });
    setSelectedId(null);
    setPersistWarning(null);
    pushLog('Cleared all localStorage and sessionStorage keys for this app prefix.');
    showNotice('Cleared all saved portal storage.');
    setInspectTick((t) => t + 1);
  }, [persistence, view, pushLog, showNotice]);

  const handleRunBenchmark = useCallback(() => {
    const nextStore = createAttendanceStore(APP_CONFIG.datasetSize, APP_CONFIG.maxQueryLength);
    const benchQuery = nextStore.query(
      {
        ...createDefaultFilterState(),
        status: 'Late',
        sortBy: 'attendancePct',
        sortDir: 'desc',
      },
      {pageSize: APP_CONFIG.pageSize},
    );
    const persistRes = persistence.saveFilters(filters);
    setStore(nextStore);
    handlePersistResult(persistRes);

    const entry: BenchmarkEntry = {
      id: benchSeqRef.current++,
      label: `Run #${benchSeqRef.current - 1} (${APP_CONFIG.datasetSize.toLocaleString()} records)`,
      seedMs: nextStore.seedMs,
      queryMs: benchQuery.queryMs,
      persistMs: persistRes.persistMs,
      ranAt: formatClock(),
    };
    setBenchmarkHistory((prev) => [entry, ...prev].slice(0, 8));
    showNotice(
      `Seed ${entry.seedMs.toFixed(1)} ms · Query ${entry.queryMs.toFixed(2)} ms · Persist ${entry.persistMs.toFixed(2)} ms`,
    );
  }, [filters, persistence, handlePersistResult, showNotice]);

  const navItems: ReadonlyArray<{
    id: AppView;
    label: string;
    icon: typeof ClipboardList;
    meta?: string;
  }> = [
    {
      id: 'attendance',
      label: 'Attendance',
      icon: ClipboardList,
      meta: APP_CONFIG.datasetSize.toLocaleString(),
    },
    {
      id: 'bookmarks',
      label: 'Bookmarks',
      icon: Bookmark,
      meta: `${bookmarks.ids.length}/${APP_CONFIG.maxBookmarks}`,
    },
    {
      id: 'storage',
      label: 'Storage Inspector',
      icon: Database,
    },
    {
      id: 'performance',
      label: 'Performance',
      icon: Gauge,
    },
  ];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between px-5 border-b border-slate-200">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Rollcall Ledger
        </span>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Portal sections">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setView(item.id);
                setMobileNavOpen(false);
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                active
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.meta && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    active ? 'text-blue-700' : 'text-slate-400'
                  }`}
                >
                  {item.meta}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-200 px-5 py-4 text-xs text-slate-500 space-y-1.5">
        <div className="flex items-center justify-between tabular-nums">
          <span>Seeded dataset</span>
          <span className="font-mono text-slate-700">
            {store.datasetSize.toLocaleString()}
          </span>
        </div>
        <div className="flex items-center justify-between tabular-nums">
          <span>Schema version</span>
          <span className="font-mono text-slate-700">v{PERSISTENCE_SCHEMA_VERSION}</span>
        </div>
        <div className="flex items-center justify-between tabular-nums">
          <span>Page size</span>
          <span className="font-mono text-slate-700">{APP_CONFIG.pageSize}</span>
        </div>
        <p className="pt-2 text-[11px] text-slate-400">
          Browser-local storage · No PII persisted
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 border-r border-slate-200 bg-white sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/30"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[82vw] bg-white border-r border-slate-200 h-full">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (compact, single row) */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 backdrop-blur px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="hidden sm:inline text-slate-500 whitespace-nowrap">
                Student Attendance Portal
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate whitespace-nowrap">
                {VIEW_LABELS[view]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {(view === 'attendance' || view === 'bookmarks') && (
              <>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  disabled={!hasActiveFilters(filters)}
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset filters
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={queryResult.rows.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Export CSV
                </button>
              </>
            )}
            {view === 'storage' && (
              <button
                type="button"
                onClick={handleReloadFromStorage}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
              >
                Re-hydrate storage
              </button>
            )}
            {view === 'performance' && (
              <button
                type="button"
                onClick={handleRunBenchmark}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
              >
                Run benchmark
              </button>
            )}
          </div>
        </header>

        {/* Main Workspace Viewport */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1380px] w-full mx-auto space-y-5">
          {/* Persistence recovery or quota warning */}
          {persistWarning && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                <span>{persistWarning}</span>
              </div>
              <button
                type="button"
                onClick={() => setPersistWarning(null)}
                aria-label="Dismiss warning"
                className="text-amber-700 hover:text-amber-900 shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Transient feedback notice */}
          {notice && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-900"
            >
              {notice}
            </div>
          )}

          {/* Attendance & Bookmarks Views */}
          {(view === 'attendance' || view === 'bookmarks') && (
            <>
              {/* Quiet Summary Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                <div className="bg-white px-5 py-3.5">
                  <p className="text-xs text-slate-500">
                    {view === 'bookmarks' ? 'Bookmarked matches' : 'Matching records'}
                  </p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {queryResult.total.toLocaleString()}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    of {store.datasetSize.toLocaleString()} indexed
                  </p>
                </div>
                <div className="bg-white px-5 py-3.5">
                  <p className="text-xs text-slate-500">Average attendance</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {queryResult.total > 0
                      ? `${queryResult.summary.avgAttendance.toFixed(1)}%`
                      : '—'}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    {queryResult.summary.present.toLocaleString()} present ·{' '}
                    {queryResult.summary.late.toLocaleString()} late
                  </p>
                </div>
                <div className="bg-white px-5 py-3.5">
                  <p className="text-xs text-slate-500">Absences & excused</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {(queryResult.summary.absent + queryResult.summary.excused).toLocaleString()}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    {queryResult.summary.absent.toLocaleString()} absent ·{' '}
                    {queryResult.summary.excused.toLocaleString()} excused
                  </p>
                </div>
                <div className="bg-white px-5 py-3.5">
                  <p className="text-xs text-slate-500">Saved bookmarks</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {bookmarks.ids.length} / {APP_CONFIG.maxBookmarks}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    Query {queryResult.queryMs.toFixed(2)} ms · Budget {APP_CONFIG.queryBudgetMs} ms
                  </p>
                </div>
              </div>

              {/* Ephemeral session resume hint */}
              {view === 'attendance' && lastViewed.studentId && selectedId !== lastViewed.studentId && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <span>
                    Last viewed this tab:{' '}
                    <span className="font-mono font-medium text-slate-800">
                      {lastViewed.studentId}
                    </span>{' '}
                    on page{' '}
                    <span className="font-mono tabular-nums">{lastViewed.page}</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleResumeLastViewed}
                    className="font-medium text-blue-700 hover:text-blue-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
                  >
                    Open record
                  </button>
                </div>
              )}

              {/* Bookmarks view bulk action */}
              {view === 'bookmarks' && bookmarks.ids.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                  <span>
                    Bookmarks persist in localStorage and sync across open browser tabs automatically.
                  </span>
                  <button
                    type="button"
                    onClick={handleClearBookmarks}
                    className="inline-flex items-center gap-1.5 font-medium text-red-700 hover:text-red-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded px-1 py-0.5"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Clear all bookmarks
                  </button>
                </div>
              )}

              {/* Filter Toolbar */}
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3.5">
                <div className="flex flex-col md:flex-row md:items-center gap-3">
                  {/* Search input */}
                  <div className="relative flex-1 min-w-0">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      aria-label="Search student name, record ID, department, or course"
                      value={searchInput}
                      maxLength={APP_CONFIG.maxQueryLength}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search name, ID (e.g. STU-00412), department, or course…"
                      className="w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    />
                  </div>

                  {/* Department filter */}
                  <select
                    aria-label="Filter by department"
                    value={filters.department}
                    onChange={(e) => updateFilters({department: e.target.value, page: 1})}
                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 md:w-48"
                  >
                    <option value="All">All departments</option>
                    {store.departments.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>

                  {/* Date Range */}
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      aria-label="From date"
                      min={store.minDate}
                      max={store.maxDate}
                      value={filters.dateFrom}
                      onChange={(e) => updateFilters({dateFrom: e.target.value, page: 1})}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    />
                    <span className="text-slate-400 text-xs" aria-hidden="true">
                      to
                    </span>
                    <input
                      type="date"
                      aria-label="To date"
                      min={store.minDate}
                      max={store.maxDate}
                      value={filters.dateTo}
                      onChange={(e) => updateFilters({dateTo: e.target.value, page: 1})}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    />
                  </div>
                </div>

                {/* Segmented status filter bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
                  <div
                    role="group"
                    aria-label="Filter by attendance status"
                    className="inline-flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1"
                  >
                    {STATUS_OPTIONS.map((status) => {
                      const active = filters.status === status;
                      return (
                        <button
                          key={status}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateFilters({status, page: 1})}
                          className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                            active
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {status}
                        </button>
                      );
                    })}
                  </div>

                  <div className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                    Max query: {APP_CONFIG.maxQueryLength} chars · Seed: {store.seedMs.toFixed(1)} ms
                  </div>
                </div>
              </div>

              {/* High-Density Data Grid */}
              <AttendanceTable
                rows={queryResult.rows}
                total={queryResult.total}
                page={queryResult.page}
                totalPages={queryResult.totalPages}
                pageSize={queryResult.pageSize}
                sortBy={filters.sortBy}
                sortDir={filters.sortDir}
                bookmarks={bookmarkSet}
                selectedId={selectedId}
                lastViewedId={lastViewed.studentId}
                isBookmarksView={view === 'bookmarks'}
                onSort={handleSort}
                onPageChange={(nextPage) => updateFilters({page: nextPage})}
                onToggleBookmark={handleToggleBookmark}
                onSelectRecord={handleSelectRecord}
                onResetFilters={handleResetFilters}
              />
            </>
          )}

          {view === 'storage' && (
            <StorageInspectorView
              client={persistence}
              crossTabSyncCount={crossTabSyncCount}
              lastPersistMs={lastPersistMs}
              lastPersistWarning={persistWarning}
              recoveryLog={recoveryLog}
              onRefreshInspection={() => setInspectTick((t) => t + 1)}
              onSimulateCorruptFilters={handleSimulateCorruptFilters}
              onSimulateWrongVersion={handleSimulateWrongVersion}
              onSimulateQuotaError={handleSimulateQuotaError}
              onReloadFromStorage={handleReloadFromStorage}
              onClearAllStorage={handleClearAllStorage}
            />
          )}

          {view === 'performance' && (
            <PerformanceView
              store={store}
              lastQueryMs={queryResult.queryMs}
              lastPersistMs={lastPersistMs}
              benchmarkHistory={benchmarkHistory}
              onRunBenchmark={handleRunBenchmark}
            />
          )}
        </main>
      </div>

      {/* Record detail drawer with sessionStorage draft persistence */}
      <RecordDetailDrawer
        record={selectedRecord}
        isBookmarked={selectedRecord ? bookmarkSet.has(selectedRecord.id) : false}
        draft={
          selectedRecord && draft.studentId === selectedRecord.id
            ? draft
            : createDefaultDraftState()
        }
        draftWritePending={draftWritePending}
        onClose={() => setSelectedId(null)}
        onToggleBookmark={handleToggleBookmark}
        onDraftChange={handleDraftChange}
        onClearDraft={handleClearDraft}
      />
    </div>
  );
}
