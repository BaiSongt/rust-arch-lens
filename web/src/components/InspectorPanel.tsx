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
  onChangeTab,
  onSelectNodeId,
  onClose,
  onCopy,
  onOpenVsCode,
}) => {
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
    <aside className="w-80 shrink-0 bg-zinc-950/95 border-l border-slate-800/80 flex flex-col z-20 shadow-2xl">
      {/* Header */}
      <div className="p-4 border-b border-slate-800/80">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${kindStyle.bg} ${kindStyle.text} ${kindStyle.border}`}
            >
              {node.kind}
            </span>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-300">
              {node.visibility}
            </span>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-200 p-0.5">
            <X className="w-4 h-4" />
          </button>
        </div>

        <h2 className="font-mono text-sm font-bold text-slate-100 break-all">{node.id}</h2>
        <p className="font-mono text-[11px] text-slate-500 mt-1 truncate">
          {node.file}:{node.line}
        </p>

        <button
          onClick={() => onOpenVsCode(vscodeUrl)}
          className="mt-3 w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5 text-sky-400" />
          在 VS Code 中打开
        </button>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-3 gap-2 p-3 border-b border-slate-800/80 bg-slate-950/60">
        <div className="p-2 rounded bg-slate-900/80 border border-slate-800/80 text-center">
          <div className="text-[10px] text-slate-500">LOC</div>
          <div className="font-mono text-sm font-bold text-slate-200">{node.loc}</div>
        </div>
        <div className="p-2 rounded bg-slate-900/80 border border-slate-800/80 text-center">
          <div className="text-[10px] text-slate-500">Fan-in / Out</div>
          <div className="font-mono text-sm font-bold text-sky-400">
            {fanIn} / {fanOut}
          </div>
        </div>
        <div className="p-2 rounded bg-slate-900/80 border border-slate-800/80 text-center">
          <div className="text-[10px] text-slate-500">Arc&lt;Mutex&gt;</div>
          <div
            className={`font-mono text-sm font-bold ${
              node.mutexCount >= 3 ? 'text-amber-400' : 'text-slate-200'
            }`}
          >
            {node.mutexCount}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-800/80 px-2 pt-2 gap-1">
        <button
          onClick={() => onChangeTab('deps')}
          className={`flex-1 pb-2 text-xs font-medium border-b-2 transition-colors ${
            inspectorTab === 'deps'
              ? 'border-indigo-500 text-indigo-300'
              : 'border-transparent text-slate-500 hover:text-slate-300'
          }`}
        >
          依赖关系
        </button>
        <button
          onClick={() => onChangeTab('mcp')}
          className={`flex-1 pb-2 text-xs font-medium border-b-2 transition-colors ${
            inspectorTab === 'mcp'
              ? 'border-indigo-500 text-indigo-300'
              : 'border-transparent text-slate-500 hover:text-slate-300'
          }`}
        >
          MCP 上下文预览
        </button>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {inspectorTab === 'deps' ? (
          <>
            <div>
              <div className="text-[11px] font-semibold text-slate-400 mb-2 flex items-center gap-1.5">
                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400" />
                被谁依赖 (Incoming · {incomingEdges.length})
              </div>
              <div className="space-y-1">
                {incomingEdges.length === 0 ? (
                  <p className="text-xs text-slate-600 italic">无上游依赖</p>
                ) : (
                  incomingEdges.map((e) => (
                    <button
                      key={e.id}
                      onClick={() => onSelectNodeId(e.source)}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-xs font-mono text-slate-300 transition-colors"
                    >
                      <span className="truncate">{e.source.split('::').pop()}</span>
                      <span className="text-[10px] text-slate-500">{e.kind}</span>
                    </button>
                  ))
                )}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-slate-400 mb-2 flex items-center gap-1.5">
                <ArrowUpRight className="w-3.5 h-3.5 text-sky-400" />
                依赖外部 (Outgoing · {outgoingEdges.length})
              </div>
              <div className="space-y-1">
                {outgoingEdges.length === 0 ? (
                  <p className="text-xs text-slate-600 italic">无外部依赖</p>
                ) : (
                  outgoingEdges.map((e) => (
                    <button
                      key={e.id}
                      onClick={() => onSelectNodeId(e.target)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded border text-xs font-mono transition-colors ${
                        e.violation
                          ? 'bg-rose-950/50 border-rose-500/50 text-rose-300'
                          : 'bg-slate-900/80 hover:bg-slate-800 border-slate-800 text-slate-300'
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
              <span className="text-[11px] font-mono text-indigo-300">
                tool: get_ego_graph(depth={isLiveBackend ? 2 : 1})
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                ~{Math.ceil(mcpPreviewText.length / 3.5)} tokens
              </span>
            </div>
            <pre className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300 overflow-x-auto leading-relaxed whitespace-pre-wrap">
              {mcpPreviewText}
            </pre>
            <button
              onClick={() => onCopy(mcpPreviewText, 'mcp')}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition-colors"
            >
              {copiedKey === 'mcp' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" /> 已复制到剪贴板
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" /> 复制 AI 上下文摘要
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
