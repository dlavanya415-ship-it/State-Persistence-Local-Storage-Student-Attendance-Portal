/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {RefreshCw} from 'lucide-react';
import {APP_CONFIG} from '../config/env';
import type {AttendanceStore} from '../data/attendanceStore';

interface PerformanceViewProps {
  store: AttendanceStore;
  lastQueryMs: number;
  lastPersistMs: number | null;
  benchmarkHistory: ReadonlyArray<{
    id: number;
    label: string;
    seedMs: number;
    queryMs: number;
    persistMs: number;
    ranAt: string;
  }>;
  onRunBenchmark: () => void;
}

interface BudgetRow {
  label: string;
  measured: number;
  budget: number;
  detail: string;
}

export function PerformanceView({
  store,
  lastQueryMs,
  lastPersistMs,
  benchmarkHistory,
  onRunBenchmark,
}: PerformanceViewProps) {
  const rows: BudgetRow[] = [
    {
      label: 'Seed & index 60,000 records',
      measured: store.seedMs,
      budget: APP_CONFIG.seedBudgetMs,
      detail: 'Mulberry32 deterministic PRNG + ID map + status & department Uint32Array buckets',
    },
    {
      label: 'Filter, sort & paginate query',
      measured: lastQueryMs,
      budget: APP_CONFIG.queryBudgetMs,
      detail: 'Pre-indexed candidate bucket scan + lowercased haystack + integer sort comparator',
    },
    {
      label: 'Serialize & persist state',
      measured: lastPersistMs ?? 0,
      budget: APP_CONFIG.persistBudgetMs,
      detail: 'Versioned JSON envelope write with UTF-8 byte sizing and quota guard',
    },
  ];

  const statusEntries = Object.entries(store.indexStats.statusBuckets);
  const deptEntries = Object.entries(store.indexStats.departmentBuckets);

  return (
    <div className="space-y-6">
      {/* Timing Budgets */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Measured timing budgets
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Live performance.now() timings compared against budgets configured in .env.development / .env.production.
            </p>
          </div>
          <button
            type="button"
            onClick={onRunBenchmark}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Run benchmark
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {rows.map((row) => {
            const pct = Math.min(100, Math.round((row.measured / row.budget) * 100));
            const withinBudget = row.measured <= row.budget;
            return (
              <div key={row.label} className="px-5 py-4 space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900">{row.label}</p>
                    <p className="text-xs text-slate-500">{row.detail}</p>
                  </div>
                  <div className="text-right tabular-nums whitespace-nowrap">
                    <span className="font-mono text-base font-semibold text-slate-900">
                      {row.measured.toFixed(2)} ms
                    </span>
                    <span className="mx-1.5 text-slate-300">/</span>
                    <span className="font-mono text-xs text-slate-500">
                      {row.budget} ms budget
                    </span>
                    <span
                      className={`ml-3 text-xs font-medium ${
                        withinBudget ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {withinBudget ? 'Within budget' : 'Over budget'}
                    </span>
                  </div>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full origin-left transition-transform ${
                      withinBudget ? 'bg-blue-700' : 'bg-red-600'
                    }`}
                    style={{transform: `scaleX(${Math.max(0.015, pct / 100)})`}}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Index bucket distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Status index buckets
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            {store.datasetSize.toLocaleString()} records indexed across 4 Uint32Array partitions.
          </p>
          <div className="mt-4 space-y-3">
            {statusEntries.map(([status, count]) => {
              const share = (count / store.datasetSize) * 100;
              return (
                <div key={status} className="space-y-1">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="font-medium text-slate-800">{status}</span>
                    <span className="font-mono text-slate-600">
                      {count.toLocaleString()} ({share.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-slate-700 origin-left"
                      style={{transform: `scaleX(${share / 100})`}}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Department index buckets
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            {store.indexStats.idMapSize.toLocaleString()} unique IDs stored in O(1) Map lookup.
          </p>
          <div className="mt-4 space-y-3">
            {deptEntries.map(([dept, count]) => {
              const share = (count / store.datasetSize) * 100;
              return (
                <div key={dept} className="space-y-1">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="font-medium text-slate-800">{dept}</span>
                    <span className="font-mono text-slate-600">
                      {count.toLocaleString()} ({share.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-blue-700 origin-left"
                      style={{transform: `scaleX(${share / 100})`}}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Benchmark history */}
      {benchmarkHistory.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-slate-900">
              Benchmark runs this session
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-600 font-semibold">
                  <th scope="col" className="px-5 py-2.5 text-left">Run</th>
                  <th scope="col" className="px-4 py-2.5 text-right">seedMs</th>
                  <th scope="col" className="px-4 py-2.5 text-right">queryMs</th>
                  <th scope="col" className="px-4 py-2.5 text-right">persistMs</th>
                  <th scope="col" className="px-5 py-2.5 text-right">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-slate-700">
                {benchmarkHistory.map((run) => (
                  <tr key={run.id}>
                    <td className="px-5 py-2.5 font-sans font-medium text-slate-900">
                      {run.label}
                    </td>
                    <td className="px-4 py-2.5 text-right">{run.seedMs.toFixed(2)} ms</td>
                    <td className="px-4 py-2.5 text-right">{run.queryMs.toFixed(2)} ms</td>
                    <td className="px-4 py-2.5 text-right">{run.persistMs.toFixed(2)} ms</td>
                    <td className="px-5 py-2.5 text-right text-slate-500">{run.ranAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
