import React, { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  X,
} from 'lucide-react';
import { KIND_STYLES } from '../edgePaths';
import type { Theme, Translations } from '../i18n';
import type { EdgeView, NodeView } from '../types';

interface InspectorPanelProps {
  node: NodeView;
  edges: EdgeView[];
  fanIn: number;
  fanOut: number;
  isLiveBackend: boolean;
  workspaceRoot: string;
  inspectorTab: 'deps' | 'mcp';
  copiedKey: string | null;
  theme: Theme;
  t: Translations;
  onChangeTab: (tab: 'deps' | 'mcp') => void;
  onSelectNodeId: (id: string) => void;
  onClose: () => void;
  onCopy: (text: string, key: string) => void;
  onOpenVsCode: (url: string) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  node,
  edges,
  fanIn,
  fanOut,
  isLiveBackend,
  workspaceRoot,
  inspectorTab,
  copiedKey,
  theme,
  t,
  onChangeTab,
  onSelectNodeId,
  onClose,
  onCopy,
  onOpenVsCode,
}) => {
  const isDark = theme === 'dark';
  const [liveMcpMarkdown, setLiveMcpMarkdown] = useState<string | null>(null);

  useEffect(() => {
    if (!isLiveBackend || inspectorTab !== 'mcp') {
      setLiveMcpMarkdown(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/ego?target=${encodeURIComponent(node.id)}&depth=2`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.markdown) {
          setLiveMcpMarkdown(data.markdown);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isLiveBackend, inspectorTab, node.id]);

  const localMcpPreview = (() => {
    const relatedEdges = edges.filter((e) => e.source === node.id || e.target === node.id);
    const lines = [
      `# Ego-Graph Context: ${node.id}`,
      `- File: ${node.file}:${node.line}`,
      `- Kind: ${node.kind} (${node.visibility})`,
      `- Metrics: LOC=${node.loc}, FanIn=${fanIn}, FanOut=${fanOut}, Arc<Mutex>=${node.mutexCount}`,
      '',
      '```mermaid',
      'graph LR',
    ];
    relatedEdges.forEach((e) => {
      const src = e.source.split('::').pop();
      const tgt = e.target.split('::').pop();
      const arrow = e.kind === 'Implements' ? '-.->|Implements|' : `-->|${e.kind}|`;
      const warn = e.violation ? ' %% [VIOLATION]' : '';
      lines.push(`  ${src} ${arrow} ${tgt}${warn}`);
    });
    lines.push('```');
    return lines.join('\n');
  })();

  const mcpPreviewText = liveMcpMarkdown || localMcpPreview;

  const vscodeUrl = (() => {
    const rawPath = node.absPath
      ? node.absPath.replace(/\\/g, '/')
      : workspaceRoot
      ? `${workspaceRoot.replace(/\\/g, '/').replace(/\/$/, '')}/${node.file}`
      : node.file;
    const normalized = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    return `vscode://file${normalized}:${node.line}:${node.col || 1}`;
  })();

  const incomingEdges = edges.filter((e) => e.target === node.id);
  const outgoingEdges = edges.filter((e) => e.source === node.id);
  const kindStyle = KIND_STYLES[node.kind];

  return (
    <aside
      className={`w-80 shrink-0 border-l flex flex-col z-20 shadow-2xl transition-colors ${
        isDark ? 'bg-zinc-950/95 border-slate-800/80' : 'bg-white border-slate-200'
      }`}
    >
      {/* Header */}
      <div className={`p-4 border-b ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${kindStyle.bg} ${kindStyle.text} ${kindStyle.border}`}
            >
              {node.kind}
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {node.visibility}
            </span>
          </div>
          <button
            onClick={onClose}
            className={`p-0.5 ${
              isDark ? 'text-slate-500 hover:text-slate-200' : 'text-slate-400 hover:text-slate-800'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <h2
          className={`font-mono text-sm font-bold break-all ${
            isDark ? 'text-slate-100' : 'text-slate-900'
          }`}
        >
          {node.id}
        </h2>
        <p className="font-mono text-[11px] text-slate-500 mt-1 truncate">
          {node.file}:{node.line}
        </p>

        <button
          onClick={() => onOpenVsCode(vscodeUrl)}
          className={`mt-3 w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md border text-xs font-medium transition-colors ${
            isDark
              ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
              : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
          }`}
        >
          <ExternalLink className={`w-3.5 h-3.5 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
          {t.openInVsCode}
        </button>
      </div>

      {/* Metrics Grid */}
      <div
        className={`grid grid-cols-3 gap-2 p-3 border-b ${
          isDark ? 'border-slate-800/80 bg-slate-950/60' : 'border-slate-200 bg-slate-50'
        }`}
      >
        <div
          className={`p-2 rounded border text-center ${
            isDark ? 'bg-slate-900/80 border-slate-800/80' : 'bg-white border-slate-200'
          }`}
        >
          <div className="text-[10px] text-slate-500">LOC</div>
          <div
            className={`font-mono text-sm font-bold ${
              isDark ? 'text-slate-200' : 'text-slate-800'
            }`}
          >
            {node.loc}
          </div>
        </div>
        <div
          className={`p-2 rounded border text-center ${
            isDark ? 'bg-slate-900/80 border-slate-800/80' : 'bg-white border-slate-200'
          }`}
        >
          <div className="text-[10px] text-slate-500">Fan-in / Out</div>
          <div className={`font-mono text-sm font-bold ${isDark ? 'text-sky-400' : 'text-sky-600'}`}>
            {fanIn} / {fanOut}
          </div>
        </div>
        <div
          className={`p-2 rounded border text-center ${
            isDark ? 'bg-slate-900/80 border-slate-800/80' : 'bg-white border-slate-200'
          }`}
        >
          <div className="text-[10px] text-slate-500">Arc&lt;Mutex&gt;</div>
          <div
            className={`font-mono text-sm font-bold ${
              node.mutexCount >= 3
                ? 'text-amber-500'
                : isDark
                ? 'text-slate-200'
                : 'text-slate-800'
            }`}
          >
            {node.mutexCount}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div
        className={`flex border-b px-2 pt-2 gap-1 ${
          isDark ? 'border-slate-800/80' : 'border-slate-200'
        }`}
      >
        <button
          onClick={() => onChangeTab('deps')}
          className={`flex-1 pb-2 text-xs font-medium border-b-2 transition-colors ${
            inspectorTab === 'deps'
              ? isDark
                ? 'border-indigo-500 text-indigo-300'
                : 'border-indigo-600 text-indigo-700'
              : 'border-transparent text-slate-500 hover:text-slate-400'
          }`}
        >
          {t.tabDeps}
        </button>
        <button
          onClick={() => onChangeTab('mcp')}
          className={`flex-1 pb-2 text-xs font-medium border-b-2 transition-colors ${
            inspectorTab === 'mcp'
              ? isDark
                ? 'border-indigo-500 text-indigo-300'
                : 'border-indigo-600 text-indigo-700'
              : 'border-transparent text-slate-500 hover:text-slate-400'
          }`}
        >
          {t.tabMcp}
        </button>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {inspectorTab === 'deps' ? (
          <>
            <div>
              <div
                className={`text-[11px] font-semibold mb-2 flex items-center gap-1.5 ${
                  isDark ? 'text-slate-400' : 'text-slate-600'
                }`}
              >
                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-500" />
                {t.incomingTitle(incomingEdges.length)}
              </div>
              <div className="space-y-1">
                {incomingEdges.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">{t.noIncoming}</p>
                ) : (
                  incomingEdges.map((e) => (
                    <button
                      key={e.id}
                      onClick={() => onSelectNodeId(e.source)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded border text-xs font-mono transition-colors ${
                        isDark
                          ? 'bg-slate-900/80 hover:bg-slate-800 border-slate-800 text-slate-300'
                          : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                      }`}
                    >
                      <span className="truncate">{e.source.split('::').pop()}</span>
                      <span className="text-[10px] text-slate-500">{e.kind}</span>
                    </button>
                  ))
                )}
              </div>
            </div>

            <div>
              <div
                className={`text-[11px] font-semibold mb-2 flex items-center gap-1.5 ${
                  isDark ? 'text-slate-400' : 'text-slate-600'
                }`}
              >
                <ArrowUpRight className="w-3.5 h-3.5 text-sky-500" />
                {t.outgoingTitle(outgoingEdges.length)}
              </div>
              <div className="space-y-1">
                {outgoingEdges.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">{t.noOutgoing}</p>
                ) : (
                  outgoingEdges.map((e) => (
                    <button
                      key={e.id}
                      onClick={() => onSelectNodeId(e.target)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded border text-xs font-mono transition-colors ${
                        e.violation
                          ? isDark
                            ? 'bg-rose-950/50 border-rose-500/50 text-rose-300'
                            : 'bg-rose-50 border-rose-300 text-rose-700'
                          : isDark
                          ? 'bg-slate-900/80 hover:bg-slate-800 border-slate-800 text-slate-300'
                          : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                      }`}
                    >
                      <span className="truncate">{e.target.split('::').pop()}</span>
                      <span className="text-[10px] opacity-75">{e.kind}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span
                className={`text-[11px] font-mono ${
                  isDark ? 'text-indigo-300' : 'text-indigo-600'
                }`}
              >
                tool: get_ego_graph(depth={isLiveBackend ? 2 : 1})
              </span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                  isDark
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                ~{Math.ceil(mcpPreviewText.length / 3.5)} tokens
              </span>
            </div>
            <pre
              className={`p-2.5 rounded-lg border text-[11px] font-mono overflow-x-auto leading-relaxed whitespace-pre-wrap ${
                isDark
                  ? 'bg-slate-950 border-slate-800 text-slate-300'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              {mcpPreviewText}
            </pre>
            <button
              onClick={() => onCopy(mcpPreviewText, 'mcp')}
              className={`w-full flex items-center justify-center gap-1.5 py-1.5 rounded text-xs transition-colors ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  : 'bg-slate-900 hover:bg-slate-800 text-white'
              }`}
            >
              {copiedKey === 'mcp' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" /> {t.copiedToClipboard}
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" /> {t.copyMcpContext}
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
