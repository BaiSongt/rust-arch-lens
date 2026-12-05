import React, { useEffect, useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, X } from 'lucide-react';
import type { CrateView, EdgeView, NodeView, ViewLevel } from '../types';

interface ExportModalProps {
  open: boolean;
  isLiveBackend: boolean;
  viewLevel: ViewLevel;
  crates: CrateView[];
  nodes: NodeView[];
  edges: EdgeView[];
  copiedKey: string | null;
  onClose: () => void;
  onCopy: (text: string, key: string) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  isLiveBackend,
  viewLevel,
  crates,
  nodes,
  edges,
  copiedKey,
  onClose,
  onCopy,
}) => {
  const [format, setFormat] = useState<'mermaid' | 'd2' | 'dot'>('mermaid');
  const [liveExport, setLiveExport] = useState<string | null>(null);

  const exportDepth = viewLevel === 'overview' ? 1 : viewLevel === 'modules' ? 2 : 3;

  useEffect(() => {
    if (!open || !isLiveBackend) {
      setLiveExport(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/export/${format}?depth=${exportDepth}`)
      .then((res) => (res.ok ? res.text() : null))
      .then((txt) => {
        if (!cancelled && txt) setLiveExport(txt);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, isLiveBackend, format, exportDepth]);

  const localExported = useMemo(() => {
    if (format === 'mermaid') {
      const lines = ['graph TD'];
      crates.forEach((c) => {
        lines.push(`  subgraph ${c.id.replace(/-/g, '_')}["${c.label} (${c.layer})"]`);
        nodes
          .filter((n) => n.crateId === c.id)
          .forEach((n) => {
            lines.push(`    ${n.id.replace(/[^a-zA-Z0-9_]/g, '_')}["${n.label} : ${n.kind}"]`);
          });
        lines.push('  end');
      });
      edges.forEach((e) => {
        const s = e.source.replace(/[^a-zA-Z0-9_]/g, '_');
        const t = e.target.replace(/[^a-zA-Z0-9_]/g, '_');
        const arrow = e.kind === 'Implements' ? '-.->|Implements|' : `-->|${e.kind}|`;
        lines.push(`  ${s} ${arrow} ${t}`);
      });
      return lines.join('\n');
    }

    if (format === 'd2') {
      const lines = ['direction: down'];
      crates.forEach((c) => {
        lines.push(`${c.id}: "${c.label} (${c.layer})" {`);
        nodes
          .filter((n) => n.crateId === c.id)
          .forEach((n) => {
            lines.push(`  ${n.label}: "${n.label} (${n.kind})"`);
          });
        lines.push('}');
      });
      edges.forEach((e) => {
        const srcNode = nodes.find((n) => n.id === e.source);
        const tgtNode = nodes.find((n) => n.id === e.target);
        if (srcNode && tgtNode) {
          const style = e.violation ? ' { style.stroke: "#f43f5e" }' : '';
          lines.push(
            `${srcNode.crateId}.${srcNode.label} -> ${tgtNode.crateId}.${tgtNode.label}: "${e.kind}"${style}`
          );
        }
      });
      return lines.join('\n');
    }

    const lines = ['digraph rust_arch_lens {', '  rankdir=TB;'];
    edges.forEach((e) => {
      lines.push(`  "${e.source}" -> "${e.target}" [label="${e.kind}"];`);
    });
    lines.push('}');
    return lines.join('\n');
  }, [crates, nodes, edges, format]);

  if (!open) return null;

  const code = liveExport || localExported;
  const ext = format === 'mermaid' ? 'mmd' : format;

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `architecture.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-zinc-950 border border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-indigo-400" />
            <span className="text-sm font-semibold text-slate-100">导出架构图源码</span>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-200">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 pt-3 flex items-center justify-between gap-2">
          <div className="flex gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800">
            {(['mermaid', 'd2', 'dot'] as const).map((fmt) => (
              <button
                key={fmt}
                onClick={() => setFormat(fmt)}
                className={`px-3 py-1 rounded text-xs font-mono transition-colors ${
                  format === fmt ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {fmt === 'mermaid' ? 'Mermaid (.mmd)' : fmt === 'd2' ? 'D2 (.d2)' : 'DOT (.dot)'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleDownload}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
            >
              <Download className="w-3.5 h-3.5" /> 下载 .{ext}
            </button>
            <button
              onClick={() => onCopy(code, 'export')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
            >
              {copiedKey === 'export' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" /> 已复制
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" /> 复制源码
                </>
              )}
            </button>
          </div>
        </div>

        <div className="p-4 flex-1 overflow-auto">
          <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-300 leading-relaxed">
            {code}
          </pre>
        </div>
      </div>
    </div>
  );
};
