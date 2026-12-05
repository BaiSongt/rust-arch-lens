import React from 'react';
import {
  Download,
  Flame,
  Languages,
  Layers,
  Moon,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { Lang, Theme, Translations } from '../i18n';
import type { EdgeStyle } from '../types';

interface HeaderBarProps {
  workspaceName: string;
  wsStatus: 'connecting' | 'connected' | 'demo';
  latencyMs: number;
  edgeStyle: EdgeStyle;
  showAiDiff: boolean;
  showViolations: boolean;
  showHeatmap: boolean;
  lang: Lang;
  theme: Theme;
  t: Translations;
  onChangeEdgeStyle: (style: EdgeStyle) => void;
  onToggleAiDiff: () => void;
  onToggleViolations: () => void;
  onToggleHeatmap: () => void;
  onToggleLang: () => void;
  onToggleTheme: () => void;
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
  lang,
  theme,
  t,
  onChangeEdgeStyle,
  onToggleAiDiff,
  onToggleViolations,
  onToggleHeatmap,
  onToggleLang,
  onToggleTheme,
  onOpenExport,
  onReset,
}) => {
  const isDark = theme === 'dark';

  const pillGroupClass = isDark
    ? 'bg-slate-900/90 border-slate-800'
    : 'bg-slate-100 border-slate-200';
  const inactiveBtnClass = isDark
    ? 'text-slate-400 hover:text-slate-200 border border-transparent'
    : 'text-slate-600 hover:text-slate-900 border border-transparent';

  return (
    <header
      className={`h-14 shrink-0 border-b px-4 flex items-center justify-between gap-3 z-30 transition-colors ${
        isDark
          ? 'bg-zinc-950/95 border-slate-800/80'
          : 'bg-white/95 border-slate-200 shadow-xs'
      }`}
    >
      {/* Left: Brand & WS status */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2">
          <div
            className={`w-7 h-7 rounded-lg border flex items-center justify-center ${
              isDark
                ? 'bg-indigo-500/20 border-indigo-500/40'
                : 'bg-indigo-50 border-indigo-200'
            }`}
          >
            <Layers className={`w-4 h-4 ${isDark ? 'text-indigo-400' : 'text-indigo-600'}`} />
          </div>
          <div className="leading-tight">
            <div
              className={`font-mono text-sm font-bold tracking-tight ${
                isDark ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              {workspaceName}
            </div>
            <div
              className={`text-[10px] font-mono ${isDark ? 'text-slate-500' : 'text-slate-500'}`}
            >
              rust-arch-lens v0.1.0 ·{' '}
              {wsStatus === 'connected' ? t.liveWorkspace : t.demoModeLabel}
            </div>
          </div>
        </div>

        <div
          className={`hidden lg:flex items-center gap-2 px-2.5 py-1 rounded-full border text-[11px] font-mono ${
            wsStatus === 'connected'
              ? isDark
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : isDark
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              : 'bg-amber-50 border-amber-200 text-amber-700'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full animate-pulse ${
              wsStatus === 'connected' ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
          />
          <span>{wsStatus === 'connected' ? t.wsConnected : t.demoBadge}</span>
          <span className="opacity-60">·</span>
          <span>{latencyMs}ms</span>
        </div>
      </div>

      {/* Center: Edge Style + Layer Toggles */}
      <div className="hidden md:flex items-center gap-2.5">
        <div
          className={`flex items-center gap-0.5 p-1 rounded-lg border ${pillGroupClass}`}
          title={t.edgeStyleTitle}
        >
          {(
            [
              ['polyline', t.polyline, 'M2 12 L8 12 L8 4 L14 4'],
              ['curve', t.curve, 'M2 12 Q 5 2 14 4'],
              ['bezier', t.bezier, 'M2 12 C 8 12, 8 4, 14 4'],
            ] as const
          ).map(([styleKey, label, svgPath]) => (
            <button
              key={styleKey}
              onClick={() => onChangeEdgeStyle(styleKey)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                edgeStyle === styleKey
                  ? isDark
                    ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                    : 'bg-white text-indigo-700 border border-indigo-200 shadow-xs'
                  : inactiveBtnClass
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

        <div className={`flex items-center gap-1.5 p-1 rounded-lg border ${pillGroupClass}`}>
          <button
            onClick={onToggleAiDiff}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              showAiDiff
                ? isDark
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-300 shadow-xs'
                : inactiveBtnClass
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            {t.aiDiff}
          </button>
          <button
            onClick={onToggleViolations}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              showViolations
                ? isDark
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                  : 'bg-rose-50 text-rose-700 border border-rose-300 shadow-xs'
                : inactiveBtnClass
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {t.violations}
          </button>
          <button
            onClick={onToggleHeatmap}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              showHeatmap
                ? isDark
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-amber-50 text-amber-700 border border-amber-300 shadow-xs'
                : inactiveBtnClass
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            {t.heatmap}
          </button>
        </div>
      </div>

      {/* Right Actions: Export, Theme, Language, Reset */}
      <div className="flex items-center gap-2">
        <button
          onClick={onOpenExport}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium transition-all ${
            isDark
              ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
              : 'bg-slate-900 hover:bg-slate-800 text-white border-slate-900'
          }`}
        >
          <Download className="w-3.5 h-3.5" />
          {t.exportBtn}
        </button>

        <button
          onClick={onToggleLang}
          title={t.switchLangTitle}
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs font-mono font-medium transition-all ${
            isDark
              ? 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
              : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
          }`}
        >
          <Languages className="w-3.5 h-3.5" />
          <span>{lang === 'zh' ? 'EN' : '中文'}</span>
        </button>

        <button
          onClick={onToggleTheme}
          title={isDark ? t.switchToLight : t.switchToDark}
          className={`p-1.5 rounded-md border transition-all ${
            isDark
              ? 'bg-slate-900 hover:bg-slate-800 text-amber-300 border-slate-800'
              : 'bg-slate-100 hover:bg-slate-200 text-indigo-600 border-slate-200'
          }`}
        >
          {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>

        <button
          onClick={onReset}
          title={t.resetTitle}
          className={`p-1.5 rounded-md border transition-all ${
            isDark
              ? 'bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-800'
              : 'bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 border-slate-200'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
