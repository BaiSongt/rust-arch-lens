import React from 'react';
import {
  Download,
  Flame,
  Layers,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { EdgeStyle } from '../types';

interface HeaderBarProps {
  workspaceName: string;
  wsStatus: 'connecting' | 'connected' | 'demo';
  latencyMs: number;
  edgeStyle: EdgeStyle;
  showAiDiff: boolean;
  showViolations: boolean;
  showHeatmap: boolean;
  onChangeEdgeStyle: (style: EdgeStyle) => void;
  onToggleAiDiff: () => void;
  onToggleViolations: () => void;
  onToggleHeatmap: () => void;
  onSimulateAiPatch: () => void;
  onOpenExport: () => void;
  onReset: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  workspaceName,
  wsStatus,
  latencyMs,
  edgeStyle,
  showAiDiff,
  showViolations,
  showHeatmap,
  onChangeEdgeStyle,
  onToggleAiDiff,
  onToggleViolations,
  onToggleHeatmap,
  onSimulateAiPatch,
  onOpenExport,
  onReset,
}) => {
  return (
    <header className="h-14 shrink-0 bg-zinc-950/95 border-b border-slate-800/80 px-4 flex items-center justify-between gap-3 z-30">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center">
            <Layers className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="leading-tight">
            <div className="font-mono text-sm font-bold text-slate-100 tracking-tight">
              {workspaceName}
            </div>
            <div className="text-[10px] font-mono text-slate-500">
              rust-arch-lens v0.1.0 · {wsStatus === 'connected' ? 'Live Workspace' : 'Interactive Demo'}
            </div>
          </div>
        </div>

        <div
          className={`hidden lg:flex items-center gap-2 px-2.5 py-1 rounded-full border text-[11px] font-mono ${
            wsStatus === 'connected'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full animate-pulse ${
              wsStatus === 'connected' ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span>{wsStatus === 'connected' ? 'WS Connected' : 'Demo Mode'}</span>
          <span className="opacity-60">·</span>
          <span>{latencyMs}ms</span>
        </div>
      </div>

      {/* Edge Style + Layer Toggles */}
      <div className="hidden md:flex items-center gap-2.5">
        <div
          className="flex items-center gap-0.5 bg-slate-900/90 p-1 rounded-lg border border-slate-800"
          title="切换架构图连线风格"
        >
          {(
            [
              ['polyline', '折线', 'M2 12 L8 12 L8 4 L14 4'],
              ['curve', '曲线', 'M2 12 Q 5 2 14 4'],
              ['bezier', '贝塞尔', 'M2 12 C 8 12, 8 4, 14 4'],
            ] as const
          ).map(([styleKey, label, svgPath]) => (
            <button
              key={styleKey}
              onClick={() => onChangeEdgeStyle(styleKey)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                edgeStyle === styleKey
                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <svg
                className="w-3.5 h-3.5"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              >
                <path d={svgPath} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 bg-slate-900/90 p-1 rounded-lg border border-slate-800">
          <button
            onClick={onToggleAiDiff}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              showAiDiff
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI 变更 Diff
          </button>
          <button
            onClick={onToggleViolations}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              showViolations
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            架构违规红线
          </button>
          <button
            onClick={onToggleHeatmap}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              showHeatmap
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            复杂度热度
          </button>
        </div>
      </div>

      {/* Right Actions */}
      <div className="flex items-center gap-2">
        <button
          onClick={onSimulateAiPatch}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium shadow-md shadow-indigo-600/20 transition-all active:scale-95"
        >
          <Zap className="w-3.5 h-3.5" />
          模拟 AI 写入 (Patch)
        </button>

        <button
          onClick={onOpenExport}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition-all"
        >
          <Download className="w-3.5 h-3.5" />
          导出 Mermaid / D2
        </button>

        <button
          onClick={onReset}
          title="重置画布与数据"
          className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 transition-all"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
