/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {AlertTriangle, RefreshCw, ShieldCheck, Trash2} from 'lucide-react';
import {APP_CONFIG} from '../config/env';
import {
  PERSISTENCE_SCHEMA_VERSION,
  type PersistenceClient,
  type RecoveryReason,
} from '../storage/persistence';

interface StorageInspectorViewProps {
  client: PersistenceClient;
  crossTabSyncCount: number;
  lastPersistMs: number | null;
  lastPersistWarning: string | null;
  recoveryLog: ReadonlyArray<{id: number; message: string; at: string}>;
  onRefreshInspection: () => void;
  onSimulateCorruptFilters: () => void;
  onSimulateWrongVersion: () => void;
  onSimulateQuotaError: () => void;
  onReloadFromStorage: () => void;
  onClearAllStorage: () => void;
}

const REASON_LABEL: Record<RecoveryReason, {text: string; cls: string}> = {
  ok: {text: 'Valid', cls: 'text-emerald-700 font-medium'},
  missing: {text: 'Empty', cls: 'text-slate-500'},
  corrupt_json: {text: 'Corrupt JSON', cls: 'text-red-700 font-medium'},
  wrong_version: {text: 'Wrong version', cls: 'text-amber-700 font-medium'},
  invalid_schema: {text: 'Invalid schema', cls: 'text-red-700 font-medium'},
  unavailable: {text: 'Unavailable', cls: 'text-amber-700 font-medium'},
};

export function StorageInspectorView({
  client,
  crossTabSyncCount,
  lastPersistMs,
  lastPersistWarning,
  recoveryLog,
  onRefreshInspection,
  onSimulateCorruptFilters,
  onSimulateWrongVersion,
  onSimulateQuotaError,
  onReloadFromStorage,
  onClearAllStorage,
}: StorageInspectorViewProps) {
  const entries = client.inspect();
  const totalBytes = entries.reduce((sum, item) => sum + item.bytes, 0);

  return (
    <div className="space-y-6">
      {/* Top summary row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-lg overflow-hidden">
        <div className="bg-white px-5 py-4">
          <p className="text-xs text-slate-500">Schema version</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            v{PERSISTENCE_SCHEMA_VERSION}
          </p>
          <p className="mt-1 text-xs text-slate-500">Prefix: {APP_CONFIG.storageKeyPrefix}</p>
        </div>
        <div className="bg-white px-5 py-4">
          <p className="text-xs text-slate-500">Total payload</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {totalBytes.toLocaleString()} B
          </p>
          <p className="mt-1 text-xs text-slate-500">Across 4 versioned envelopes</p>
        </div>
        <div className="bg-white px-5 py-4">
          <p className="text-xs text-slate-500">Last persist time</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {lastPersistMs === null ? '—' : `${lastPersistMs.toFixed(2)} ms`}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Budget: {APP_CONFIG.persistBudgetMs} ms · Debounce: {APP_CONFIG.persistDebounceMs} ms
          </p>
        </div>
        <div className="bg-white px-5 py-4">
          <p className="text-xs text-slate-500">Cross-tab sync events</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {crossTabSyncCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Open a second tab to verify live sync</p>
        </div>
      </div>

      {/* Warning banner if any */}
      {lastPersistWarning && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
          <p>{lastPersistWarning}</p>
        </div>
      )}

      {/* Storage slices table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Active browser storage keys
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Durable preferences reside in localStorage; ephemeral drafts and last-viewed context reside in sessionStorage.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshInspection}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th scope="col" className="px-5 py-2.5 text-left">Slice</th>
                <th scope="col" className="px-4 py-2.5 text-left">Scope</th>
                <th scope="col" className="px-4 py-2.5 text-left">Storage Key</th>
                <th scope="col" className="px-4 py-2.5 text-left">Schema</th>
                <th scope="col" className="px-4 py-2.5 text-left">Validation</th>
                <th scope="col" className="px-5 py-2.5 text-right">Size</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entries.map((entry) => {
                const statusInfo = REASON_LABEL[entry.status];
                return (
                  <tr key={entry.key}>
                    <td className="px-5 py-3 font-medium text-slate-900 capitalize whitespace-nowrap">
                      {entry.slice === 'lastViewed' ? 'Last viewed' : entry.slice}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {entry.scope}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {entry.key}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {entry.version === null ? '—' : `v${entry.version}`}
                    </td>
                    <td className={`px-4 py-3 text-xs whitespace-nowrap ${statusInfo.cls}`}>
                      {statusInfo.text}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {entry.bytes.toLocaleString()} B
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Raw JSON previews */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-slate-200 border-t border-slate-200">
          {entries.map((entry) => (
            <div key={`preview-${entry.key}`} className="bg-white p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                <span className="font-medium text-slate-700">
                  {entry.slice === 'lastViewed' ? 'Last viewed' : entry.slice} payload
                </span>
                <span className="font-mono">{entry.scope}</span>
              </div>
              <pre className="rounded-md bg-slate-50 border border-slate-200 p-3 font-mono text-[11px] leading-relaxed text-slate-700 overflow-x-auto max-h-32">
                {entry.preview || '(not stored yet)'}
              </pre>
            </div>
          ))}
        </div>
      </section>

      {/* Resilience verification actions */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Recovery and quota verification
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 max-w-2xl">
              Exercise corrupt JSON recovery, schema version mismatch fallback, and QuotaExceededError handling directly in the live browser session.
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium whitespace-nowrap">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Zero PII stored
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={onSimulateCorruptFilters}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            Inject corrupt JSON
          </button>
          <button
            type="button"
            onClick={onSimulateWrongVersion}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            Inject wrong version
          </button>
          <button
            type="button"
            onClick={onReloadFromStorage}
            className="rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            Re-hydrate & recover
          </button>
          <button
            type="button"
            onClick={onSimulateQuotaError}
            className="rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            Simulate QuotaExceededError
          </button>
          <button
            type="button"
            onClick={onClearAllStorage}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Clear all storage
          </button>
        </div>

        {recoveryLog.length > 0 && (
          <div className="mt-5 border-t border-slate-100 pt-4">
            <h3 className="text-xs font-semibold text-slate-600 mb-2">
              Recent persistence events
            </h3>
            <ul className="space-y-1.5 text-xs text-slate-600">
              {recoveryLog.map((item) => (
                <li
                  key={item.id}
                  className="flex items-baseline justify-between gap-4 border-b border-slate-50 pb-1.5 last:border-b-0"
                >
                  <span>{item.message}</span>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                    {item.at}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
