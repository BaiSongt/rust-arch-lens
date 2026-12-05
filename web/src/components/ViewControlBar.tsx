import React from 'react';
import { Boxes, Filter, GitFork, Network } from 'lucide-react';
import type { Theme, Translations } from '../i18n';
import type { EdgeKindFilter, ViewLevel } from '../types';

interface ViewControlBarProps {
  viewLevel: ViewLevel;
  scopeCrateId: string | null;
  allCrateIds: string[];
  edgeKindFilter: EdgeKindFilter;
  visibleCrateCount: number;
  visibleNodeCount: number;
  visibleEdgeCount: number;
  theme: Theme;
  t: Translations;
  onChangeViewLevel: (level: ViewLevel) => void;
  onChangeScopeCrate: (crateId: string | null) => void;
  onToggleEdgeKind: (kind: keyof EdgeKindFilter) => void;
}

export const ViewControlBar: React.FC<ViewControlBarProps> = ({
  viewLevel,
  scopeCrateId,
  allCrateIds,
  edgeKindFilter,
  visibleCrateCount,
  visibleNodeCount,
  visibleEdgeCount,
  theme,
  t,
  onChangeViewLevel,
  onChangeScopeCrate,
  onToggleEdgeKind,
}) => {
  const isDark = theme === 'dark';

  const edgeKindMeta: Array<{
    key: keyof EdgeKindFilter;
    label: string;
    activeClass: string;
  }> = [
    {
      key: 'Implements',
      label: 'Implements',
      activeClass: isDark
        ? 'bg-violet-500/20 text-violet-300 border-violet-500/40'
        : 'bg-violet-50 text-violet-700 border-violet-300',
    },
    {
      key: 'SuperTrait',
      label: 'SuperTrait',
      activeClass: isDark
        ? 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40'
        : 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-300',
    },
    {
      key: 'Composes',
      label: 'Composes',
      activeClass: isDark
        ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
        : 'bg-sky-50 text-sky-700 border-sky-300',
    },
    {
      key: 'Imports',
      label: 'Imports',
      activeClass: isDark
        ? 'bg-slate-700/70 text-slate-200 border-slate-600'
        : 'bg-slate-200 text-slate-800 border-slate-300',
    },
  ];

  return (
    <div
      className={`h-11 shrink-0 border-b px-4 flex items-center justify-between gap-3 z-20 overflow-x-auto transition-colors ${
        isDark ? 'bg-zinc-950/85 border-slate-800/70' : 'bg-slate-50/95 border-slate-200'
      }`}
    >
      {/* Left: Display Hierarchy Level Switcher */}
      <div className="flex items-center gap-3 shrink-0">
        <div
          className={`flex items-center gap-1 p-0.5 rounded-lg border ${
            isDark ? 'bg-slate-900/95 border-slate-800' : 'bg-slate-200/70 border-slate-200'
          }`}
        >
          {(
            [
              ['overview', t.overviewTitle, 'Crate', Boxes],
              ['modules', t.modulesTitle, 'Module', Network],
              ['types', t.typesTitle, 'Type', GitFork],
            ] as const
          ).map(([key, title, badge, Icon]) => (
            <button
              key={key}
              onClick={() => onChangeViewLevel(key)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                viewLevel === key
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : isDark
                  ? 'text-slate-400 hover:text-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {title}
              <span className="text-[10px] opacity-75 font-mono">{badge}</span>
            </button>
          ))}
        </div>

        {/* Crate Scope Filter */}
        {viewLevel !== 'overview' && allCrateIds.length > 0 && (
          <div
            className={`flex items-center gap-1 border-l pl-3 ${
              isDark ? 'border-slate-800' : 'border-slate-300'
            }`}
          >
            <span className="text-[10px] font-mono text-slate-500 mr-1">{t.scopeLabel}</span>
            <button
              onClick={() => onChangeScopeCrate(null)}
              className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                scopeCrateId === null
                  ? isDark
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-300'
                  : isDark
                  ? 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                  : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
              }`}
            >
              {t.scopeAll}
            </button>
            {allCrateIds.map((cid) => (
              <button
                key={cid}
                onClick={() => onChangeScopeCrate(scopeCrateId === cid ? null : cid)}
                className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                  scopeCrateId === cid
                    ? isDark
                      ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/50'
                      : 'bg-indigo-50 text-indigo-700 border-indigo-300'
                    : isDark
                    ? 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
                }`}
              >
                {cid}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Right: Type Edge Filter & Summary Count */}
      <div className="flex items-center gap-3 shrink-0">
        {viewLevel === 'types' && (
          <div className="flex items-center gap-1">
            <Filter className="w-3 h-3 text-slate-500 mr-0.5" />
            {edgeKindMeta.map(({ key, label, activeClass }) => {
              const active = edgeKindFilter[key];
              return (
                <button
                  key={key}
                  onClick={() => onToggleEdgeKind(key)}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-all ${
                    active
                      ? activeClass
                      : isDark
                      ? 'bg-slate-950 text-slate-600 border-slate-800/80 hover:text-slate-400'
                      : 'bg-white text-slate-400 border-slate-200 hover:text-slate-600'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <div
          className={`text-[11px] font-mono pl-2 border-l ${
            isDark ? 'text-slate-500 border-slate-800' : 'text-slate-500 border-slate-300'
          }`}
        >
          {viewLevel === 'overview'
            ? `${visibleCrateCount} Crates · ${t.depsCount(visibleEdgeCount)}`
            : `${visibleCrateCount} Crates · ${visibleNodeCount} ${
                viewLevel === 'modules' ? 'Modules' : 'Types'
              } · ${t.edgesCount(visibleEdgeCount)}`}
        </div>
      </div>
    </div>
  );
};
