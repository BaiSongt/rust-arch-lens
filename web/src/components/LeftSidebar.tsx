import React from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronRight,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { KIND_STYLES } from '../edgePaths';
import type { CrateView, DiagnosticView, NodeView } from '../types';

interface LeftSidebarProps {
  crates: CrateView[];
  nodes: NodeView[];
  diagnostics: DiagnosticView[];
  filteredNodesByCrate: Record<string, NodeView[]>;
  expandedTreeCrates: Record<string, boolean>;
  selectedNodeId: string | null;
  activeDiagId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onToggleTreeCrate: (crateId: string) => void;
  onSelectNode: (node: NodeView) => void;
  onSelectDiagnostic: (diag: DiagnosticView) => void;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  crates,
  nodes,
  diagnostics,
  filteredNodesByCrate,
  expandedTreeCrates,
  selectedNodeId,
  activeDiagId,
  searchQuery,
  onSearchChange,
  onToggleTreeCrate,
  onSelectNode,
  onSelectDiagnostic,
}) => {
  return (
    <aside className="w-72 shrink-0 bg-zinc-950/90 border-r border-slate-800/80 flex flex-col z-20">
      {/* Search box */}
      <div className="p-3 border-b border-slate-800/80">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜索 Crate / Struct / Trait..."
            className="w-full bg-slate-900 border border-slate-800 rounded-md pl-8 pr-3 py-1.5 text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500/60"
          />
        </div>
      </div>

      {/* Workspace structure tree */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center justify-between">
          <span>Workspace Crates ({crates.length})</span>
          <span className="font-mono text-slate-600">{nodes.length} symbols</span>
        </div>

        {crates.map((crate) => {
          const crateNodes = filteredNodesByCrate[crate.id] || [];
          const isExpanded = expandedTreeCrates[crate.id] ?? true;
          return (
            <div key={crate.id} className="space-y-0.5">
              <button
                onClick={() => onToggleTreeCrate(crate.id)}
                className="w-full flex items-center justify-between px-2 py-1.5 rounded hover:bg-slate-900/80 text-xs transition-colors"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  )}
                  <Box className="w-3.5 h-3.5 text-orange-400/90 shrink-0" />
                  <span className="font-mono font-medium text-slate-200 truncate">{crate.label}</span>
                </div>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800 shrink-0">
                  {crate.layer}
                </span>
              </button>

              {isExpanded && (
                <div className="pl-5 space-y-0.5">
                  {crateNodes.map((node) => {
                    const style = KIND_STYLES[node.kind];
                    const isSelected = selectedNodeId === node.id;
                    return (
                      <button
                        key={node.id}
                        onClick={() => onSelectNode(node)}
                        className={`w-full flex items-center justify-between px-2 py-1 rounded text-xs font-mono transition-colors ${
                          isSelected
                            ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                            : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200 border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <span
                            className={`w-4 h-4 rounded text-[10px] font-bold flex items-center justify-center shrink-0 ${style.bg} ${style.text}`}
                          >
                            {style.badge}
                          </span>
                          <span className="truncate">{node.label}</span>
                        </div>
                        {node.isAiAdded && (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                            title="Git / AI 新增变更"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Guardrails Diagnostics List */}
      <div className="h-64 shrink-0 border-t border-slate-800/80 flex flex-col bg-slate-950/80">
        <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
            <span>防跑偏诊断 (Guardrails)</span>
          </div>
          <span
            className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
              diagnostics.length > 0
                ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
            }`}
          >
            {diagnostics.length}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {diagnostics.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs font-mono text-emerald-400/80 text-center px-3">
              架构健康：未检测到循环依赖、分层违规或 Rust 异味
            </div>
          ) : (
            diagnostics.map((diag) => {
              const isActive = activeDiagId === diag.id;
              const isError = diag.severity === 'ERROR';
              return (
                <button
                  key={diag.id}
                  onClick={() => onSelectDiagnostic(diag)}
                  className={`w-full text-left p-2 rounded-md border transition-all ${
                    isActive
                      ? isError
                        ? 'bg-rose-500/15 border-rose-500/60'
                        : 'bg-amber-500/15 border-amber-500/60'
                      : 'bg-slate-900/60 border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 mb-0.5">
                    {isError ? (
                      <AlertOctagon className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                    <span
                      className={`text-[10px] font-mono font-bold ${
                        isError ? 'text-rose-400' : 'text-amber-400'
                      }`}
                    >
                      [{diag.severity}] {diag.code}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-snug line-clamp-2">
                    {diag.title}
                  </p>
                </button>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
};
