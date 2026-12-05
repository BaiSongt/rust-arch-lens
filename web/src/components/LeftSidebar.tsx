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
import type { Theme, Translations } from '../i18n';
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
  theme: Theme;
  t: Translations;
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
  theme,
  t,
  onSearchChange,
  onToggleTreeCrate,
  onSelectNode,
  onSelectDiagnostic,
}) => {
  const isDark = theme === 'dark';

  return (
    <aside
      className={`w-72 shrink-0 border-r flex flex-col z-20 transition-colors ${
        isDark
          ? 'bg-zinc-950/90 border-slate-800/80'
          : 'bg-white border-slate-200'
      }`}
    >
      {/* Search box */}
      <div className={`p-3 border-b ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t.searchPlaceholder}
            className={`w-full border rounded-md pl-8 pr-3 py-1.5 text-xs font-mono focus:outline-none focus:border-indigo-500/60 transition-colors ${
              isDark
                ? 'bg-slate-900 border-slate-800 text-slate-200 placeholder-slate-500'
                : 'bg-slate-50 border-slate-200 text-slate-800 placeholder-slate-400'
            }`}
          />
        </div>
      </div>

      {/* Workspace structure tree */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center justify-between">
          <span>{t.workspaceCrates(crates.length)}</span>
          <span className="font-mono opacity-80">{t.symbolsUnit(nodes.length)}</span>
        </div>

        {crates.map((crate) => {
          const crateNodes = filteredNodesByCrate[crate.id] || [];
          const isExpanded = expandedTreeCrates[crate.id] ?? true;
          return (
            <div key={crate.id} className="space-y-0.5">
              <button
                onClick={() => onToggleTreeCrate(crate.id)}
                className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-xs transition-colors ${
                  isDark ? 'hover:bg-slate-900/80' : 'hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <Box
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isDark ? 'text-orange-400/90' : 'text-orange-500'
                    }`}
                  />
                  <span
                    className={`font-mono font-medium truncate ${
                      isDark ? 'text-slate-200' : 'text-slate-800'
                    }`}
                  >
                    {crate.label}
                  </span>
                </div>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${
                    isDark
                      ? 'bg-slate-900 text-slate-400 border-slate-800'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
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
                            ? isDark
                              ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                              : 'bg-indigo-50 text-indigo-700 border border-indigo-300'
                            : isDark
                            ? 'text-slate-400 hover:bg-slate-900 hover:text-slate-200 border border-transparent'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-transparent'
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
                            className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
                            title={t.gitDiffDotTitle}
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
      <div
        className={`h-60 shrink-0 border-t flex flex-col ${
          isDark ? 'border-slate-800/80 bg-slate-950/80' : 'border-slate-200 bg-slate-50/70'
        }`}
      >
        <div
          className={`px-3 py-2 border-b flex items-center justify-between ${
            isDark ? 'border-slate-800/80' : 'border-slate-200'
          }`}
        >
          <div
            className={`flex items-center gap-1.5 text-xs font-semibold ${
              isDark ? 'text-slate-200' : 'text-slate-800'
            }`}
          >
            <ShieldAlert className={`w-3.5 h-3.5 ${isDark ? 'text-rose-400' : 'text-rose-500'}`} />
            <span>{t.guardrailsTitle}</span>
          </div>
          <span
            className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
              diagnostics.length > 0
                ? isDark
                  ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
                : isDark
                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
            }`}
          >
            {diagnostics.length}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {diagnostics.length === 0 ? (
            <div
              className={`h-full flex items-center justify-center text-xs font-mono text-center px-3 ${
                isDark ? 'text-emerald-400/80' : 'text-emerald-700'
              }`}
            >
              {t.archHealthy}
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
                        ? isDark
                          ? 'bg-rose-500/15 border-rose-500/60'
                          : 'bg-rose-50 border-rose-400'
                        : isDark
                        ? 'bg-amber-500/15 border-amber-500/60'
                        : 'bg-amber-50 border-amber-400'
                      : isDark
                      ? 'bg-slate-900/60 border-slate-800/80 hover:border-slate-700'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 mb-0.5">
                    {isError ? (
                      <AlertOctagon className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    )}
                    <span
                      className={`text-[10px] font-mono font-bold ${
                        isError
                          ? isDark
                            ? 'text-rose-400'
                            : 'text-rose-600'
                          : isDark
                          ? 'text-amber-400'
                          : 'text-amber-700'
                      }`}
                    >
                      [{diag.severity}] {diag.code}
                    </span>
                  </div>
                  <p
                    className={`text-[11px] leading-snug line-clamp-2 ${
                      isDark ? 'text-slate-300' : 'text-slate-700'
                    }`}
                  >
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
