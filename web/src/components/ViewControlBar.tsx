import React from 'react';
import { Boxes, Filter, GitFork, Network } from 'lucide-react';
import type { EdgeKindFilter, ViewLevel } from '../types';

interface ViewControlBarProps {
  viewLevel: ViewLevel;
  scopeCrateId: string | null;
  allCrateIds: string[];
  edgeKindFilter: EdgeKindFilter;
  visibleCrateCount: number;
  visibleNodeCount: number;
  visibleEdgeCount: number;
  onChangeViewLevel: (level: ViewLevel) => void;
  onChangeScopeCrate: (crateId: string | null) => void;
  onToggleEdgeKind: (kind: keyof EdgeKindFilter) => void;
}

const EDGE_KIND_META: Array<{
  key: keyof EdgeKindFilter;
  label: string;
  activeClass: string;
}> = [
  {
    key: 'Implements',
    label: 'Implements',
    activeClass: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
  },
  {
    key: 'SuperTrait',
    label: 'SuperTrait',
    activeClass: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40',
  },
  {
    key: 'Composes',
    label: 'Composes',
    activeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  },
  {
    key: 'Imports',
    label: 'Imports',
    activeClass: 'bg-slate-700/70 text-slate-200 border-slate-600',
  },
];

export const ViewControlBar: React.FC<ViewControlBarProps> = ({
  viewLevel,
  scopeCrateId,
  allCrateIds,
  edgeKindFilter,
  visibleCrateCount,
  visibleNodeCount,
  visibleEdgeCount,
  onChangeViewLevel,
  onChangeScopeCrate,
  onToggleEdgeKind,
}) => {
  return (
    <div className="h-11 shrink-0 bg-zinc-950/85 border-b border-slate-800/70 px-4 flex items-center justify-between gap-3 z-20 overflow-x-auto">
      {/* Left: Display Hierarchy Level Switcher */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="flex items-center gap-1 bg-slate-900/95 p-0.5 rounded-lg border border-slate-800">
          <button
            onClick={() => onChangeViewLevel('overview')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              viewLevel === 'overview'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Boxes className="w-3.5 h-3.5" />
            总体架构
            <span className="text-[10px] opacity-75 font-mono">Crate</span>
          </button>

          <button
            onClick={() => onChangeViewLevel('modules')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              viewLevel === 'modules'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            局部架构
            <span className="text-[10px] opacity-75 font-mono">Module</span>
          </button>

          <button
            onClick={() => onChangeViewLevel('types')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              viewLevel === 'types'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitFork className="w-3.5 h-3.5" />
            类型关系
            <span className="text-[10px] opacity-75 font-mono">Type</span>
          </button>
        </div>

        {/* Crate Scope Filter (Local Architecture & Type Relations) */}
        {viewLevel !== 'overview' && allCrateIds.length > 0 && (
          <div className="flex items-center gap-1 border-l border-slate-800 pl-3">
            <span className="text-[10px] font-mono text-slate-500 mr-1">范围:</span>
            <button
              onClick={() => onChangeScopeCrate(null)}
              className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                scopeCrateId === null
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              全部
            </button>
            {allCrateIds.map((cid) => (
              <button
                key={cid}
                onClick={() => onChangeScopeCrate(scopeCrateId === cid ? null : cid)}
                className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                  scopeCrateId === cid
                    ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/50'
                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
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
            {EDGE_KIND_META.map(({ key, label, activeClass }) => {
              const active = edgeKindFilter[key];
              return (
                <button
                  key={key}
                  onClick={() => onToggleEdgeKind(key)}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-all ${
                    active
                      ? activeClass
                      : 'bg-slate-950 text-slate-600 border-slate-800/80 hover:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <div className="text-[11px] font-mono text-slate-500 pl-2 border-l border-slate-800">
          {viewLevel === 'overview'
            ? `${visibleCrateCount} Crates · ${visibleEdgeCount} 条依赖`
            : `${visibleCrateCount} Crates · ${visibleNodeCount} ${
                viewLevel === 'modules' ? 'Modules' : 'Types'
              } · ${visibleEdgeCount} 条边`}
        </div>
      </div>
    </div>
  );
};
