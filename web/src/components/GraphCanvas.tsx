import React, { useCallback, useMemo } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Box,
  ChevronDown,
  ChevronRight,
  Eye,
  Lock,
  Maximize2,
  Minus,
  Plus,
} from 'lucide-react';
import { computeEdgePath, KIND_STYLES, NODE_HEIGHT, NODE_WIDTH } from '../edgePaths';
import type { CrateView, EdgeStyle, EdgeView, NodeView, ViewLevel } from '../types';

const LAYER_BADGE: Record<string, string> = {
  App: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
  Interface: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  Domain: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
  Infra: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  Module: 'bg-slate-800 text-slate-300 border-slate-700',
};

interface FocusSet {
  nodes: Set<string>;
  edges: Set<string>;
  mode: 'diagnostic' | 'ego';
}

interface GraphCanvasProps {
  viewLevel: ViewLevel;
  crates: CrateView[];
  nodes: NodeView[];
  edges: EdgeView[];
  edgeStyle: EdgeStyle;
  showAiDiff: boolean;
  showViolations: boolean;
  showHeatmap: boolean;
  collapsedCrates: Record<string, boolean>;
  selectedNodeId: string | null;
  selectedNodeLabel?: string;
  focusSet: FocusSet | null;
  transform: { x: number; y: number; scale: number };
  isPanning: boolean;
  onMouseDown: (e: React.MouseEvent) => void;
  onMouseMove: (e: React.MouseEvent) => void;
  onMouseUp: () => void;
  onWheel: (e: React.WheelEvent) => void;
  onClearSelection: () => void;
  onCrateDragStart: (e: React.MouseEvent, crate: CrateView) => void;
  onToggleCollapseCrate: (crateId: string) => void;
  onDrillDownCrate: (crateId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onZoomChange: (delta: number) => void;
  onFitView: () => void;
}

export const GraphCanvas: React.FC<GraphCanvasProps> = ({
  viewLevel,
  crates,
  nodes,
  edges,
  edgeStyle,
  showAiDiff,
  showViolations,
  showHeatmap,
  collapsedCrates,
  selectedNodeId,
  selectedNodeLabel,
  focusSet,
  transform,
  isPanning,
  onMouseDown,
  onMouseMove,
  onMouseUp,
  onWheel,
  onClearSelection,
  onCrateDragStart,
  onToggleCollapseCrate,
  onDrillDownCrate,
  onSelectNode,
  onZoomChange,
  onFitView,
}) => {
  const getHeatmapStyle = useCallback(
    (node: NodeView) => {
      if (!showHeatmap) return '';
      const score = node.loc + node.mutexCount * 120 + node.unsafeCount * 200;
      if (score >= 600) return 'bg-rose-950/85 border-rose-500/70';
      if (score >= 350) return 'bg-amber-950/75 border-amber-500/60';
      return 'bg-emerald-950/50 border-emerald-700/50';
    },
    [showHeatmap]
  );

  const reverseEdgeIds = useMemo(() => {
    const pairSeen = new Set<string>();
    const rev = new Set<string>();
    for (const e of edges) {
      const forward = `${e.source}:::${e.target}`;
      const backward = `${e.target}:::${e.source}`;
      if (pairSeen.has(backward)) {
        rev.add(e.id);
      } else {
        pairSeen.add(forward);
      }
    }
    return rev;
  }, [edges]);

  const getAnchorPoint = useCallback(
    (id: string) => {
      if (viewLevel === 'overview') {
        const crate = crates.find((c) => c.id === id);
        if (!crate) return { x: 0, y: 0 };
        return { x: crate.x + crate.width / 2, y: crate.y + crate.height / 2 };
      }
      const node = nodes.find((n) => n.id === id);
      if (!node) return { x: 0, y: 0 };
      const crate = crates.find((c) => c.id === node.crateId);
      if (!crate) return { x: 0, y: 0 };
      if (collapsedCrates[crate.id]) {
        return { x: crate.x + crate.width / 2, y: crate.y + 24 };
      }
      return {
        x: crate.x + node.rx + NODE_WIDTH / 2,
        y: crate.y + node.ry + NODE_HEIGHT / 2,
      };
    },
    [viewLevel, nodes, crates, collapsedCrates]
  );

  return (
    <main
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
      onWheel={onWheel}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[data-interactive="true"]')) {
          onClearSelection();
        }
      }}
      className={`flex-1 relative overflow-hidden bg-slate-950 dot-grid ${
        isPanning ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Focus Mode Banner */}
      {focusSet && (
        <div
          data-interactive="true"
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-slate-900/95 border border-indigo-500/50 shadow-xl backdrop-blur"
        >
          <Eye className="w-3.5 h-3.5 text-indigo-400" />
          <span className="text-xs text-slate-200">
            {focusSet.mode === 'diagnostic'
              ? '诊断高亮模式：已聚焦违规链路'
              : `焦点模式 (Ego-Graph)：已高亮 ${selectedNodeLabel || selectedNodeId} 的 1-hop 上下游`}
          </span>
          <button
            onClick={onClearSelection}
            className="text-xs px-2 py-0.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
          >
            清除焦点
          </button>
        </div>
      )}

      {/* Large-graph hint */}
      {nodes.length > 300 && !focusSet && (
        <div
          data-interactive="true"
          className="absolute top-3 right-4 z-30 px-3 py-1.5 rounded-lg bg-amber-950/90 border border-amber-500/50 text-xs text-amber-200"
        >
          当前展开 {nodes.length} 个节点，建议切换至「总体架构 / 局部架构」或点击节点开启焦点模式。
        </div>
      )}

      {/* Transformable Viewport */}
      <div
        style={{
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
          transformOrigin: '0 0',
        }}
        className="absolute inset-0 pointer-events-none"
      >
        {/* 1) Crate Containers / Overview Cards */}
        {crates.map((crate) => {
          const layerClass = LAYER_BADGE[crate.layer] || LAYER_BADGE.Module;

          // LEVEL 1: Overview Crate Card
          if (viewLevel === 'overview') {
            return (
              <div
                key={crate.id}
                data-interactive="true"
                onMouseDown={(e) => onCrateDragStart(e, crate)}
                onDoubleClick={() => onDrillDownCrate(crate.id)}
                style={{
                  left: crate.x,
                  top: crate.y,
                  width: crate.width,
                  height: crate.height,
                }}
                className="absolute pointer-events-auto rounded-xl border border-slate-700/80 hover:border-indigo-500/70 bg-slate-900/90 backdrop-blur-sm shadow-xl cursor-move transition-all duration-200 flex flex-col justify-between p-3.5 z-10"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Box className="w-4 h-4 text-orange-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-mono text-sm font-bold text-slate-100 truncate">
                        {crate.label}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">v{crate.version}</div>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${layerClass}`}
                  >
                    {crate.layer}
                  </span>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-[11px] font-mono">
                  <div className="flex items-center gap-2.5 text-slate-400">
                    <span>{crate.moduleCount} mods</span>
                    <span>{crate.symbolCount} types</span>
                    <span>{crate.totalLoc}L</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {crate.errorCount > 0 && (
                      <span className="flex items-center gap-0.5 text-rose-400">
                        <AlertOctagon className="w-3 h-3" />
                        {crate.errorCount}
                      </span>
                    )}
                    {crate.warnCount > 0 && (
                      <span className="flex items-center gap-0.5 text-amber-400">
                        <AlertTriangle className="w-3 h-3" />
                        {crate.warnCount}
                      </span>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDrillDownCrate(crate.id);
                      }}
                      title="下钻查看局部模块架构"
                      className="flex items-center gap-0.5 px-2 py-0.5 rounded bg-indigo-500/15 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 text-[10px] transition-colors"
                    >
                      下钻 <ArrowRight className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          }

          // LEVEL 2 & 3: Expanded Crate Container
          const isCollapsed = !!collapsedCrates[crate.id];
          const crateNodeCount = nodes.filter((n) => n.crateId === crate.id).length;
          return (
            <div
              key={crate.id}
              data-interactive="true"
              style={{
                left: crate.x,
                top: crate.y,
                width: crate.width,
                height: isCollapsed ? 48 : crate.height,
              }}
              className={`absolute pointer-events-auto rounded-xl border transition-all duration-300 ${
                isCollapsed
                  ? 'bg-slate-900/95 border-slate-700 shadow-lg'
                  : crate.isScopedNeighbor
                  ? 'bg-slate-900/25 border-slate-800/70 border-dashed'
                  : 'bg-slate-900/45 border-slate-800/90 backdrop-blur-sm'
              }`}
            >
              <div
                onMouseDown={(e) => onCrateDragStart(e, crate)}
                className="h-11 px-3 flex items-center justify-between border-b border-slate-800/70 cursor-move"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Box className="w-4 h-4 text-orange-400 shrink-0" />
                  <span className="font-mono text-xs font-semibold text-slate-100 truncate">
                    {crate.label}
                  </span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${layerClass}`}
                  >
                    {crate.layer}
                  </span>
                  {crate.isScopedNeighbor && (
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                      外部关联
                    </span>
                  )}
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapseCrate(crate.id);
                  }}
                  title={isCollapsed ? '展开 Crate 内部节点' : '折叠为模块节点'}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors shrink-0"
                >
                  {isCollapsed ? (
                    <>
                      <ChevronRight className="w-3 h-3" /> 展开 ({crateNodeCount})
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3 h-3" /> 折叠
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}

        {/* 2) SVG Dependency Edge Layer */}
        <svg className="absolute inset-0 overflow-visible w-[3200px] h-[2400px] pointer-events-none">
          <defs>
            <marker
              id="arrow-normal"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
            </marker>
            <marker
              id="arrow-trait"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#a78bfa" />
            </marker>
            <marker
              id="arrow-composes"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
            </marker>
            <marker
              id="arrow-ai"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#34d399" />
            </marker>
            <marker
              id="arrow-violation"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#f43f5e" />
            </marker>
          </defs>

          {edges.map((edge) => {
            if (viewLevel !== 'overview') {
              const srcNode = nodes.find((n) => n.id === edge.source);
              const tgtNode = nodes.find((n) => n.id === edge.target);
              if (!srcNode || !tgtNode) return null;
              if (srcNode.crateId === tgtNode.crateId && collapsedCrates[srcNode.crateId]) {
                return null;
              }
            }

            const p1 = getAnchorPoint(edge.source);
            const p2 = getAnchorPoint(edge.target);
            const { d: pathD, labelX: mx, labelY: my } = computeEdgePath(
              p1,
              p2,
              edgeStyle,
              reverseEdgeIds.has(edge.id)
            );

            const isViolation = Boolean(edge.violation) && showViolations;
            const isAi = Boolean(edge.isAiAdded) && showAiDiff;
            const isTrait =
              edge.kind.startsWith('Implements') || edge.kind.startsWith('SuperTrait');
            const isComposes = edge.kind.startsWith('Composes');

            let stroke = viewLevel === 'overview' ? '#64748b' : '#475569';
            let marker = 'url(#arrow-normal)';
            let strokeWidth = viewLevel === 'overview' ? 2.0 : 1.5;
            let className = 'transition-opacity duration-300';

            if (isViolation) {
              stroke = '#f43f5e';
              marker = 'url(#arrow-violation)';
              strokeWidth = 2.6;
              className += ' animate-violation-pulse';
            } else if (isAi) {
              stroke = '#34d399';
              marker = 'url(#arrow-ai)';
              strokeWidth = 2.2;
              className += ' animate-dash-flow';
            } else if (isTrait) {
              stroke = '#a78bfa';
              marker = 'url(#arrow-trait)';
              strokeWidth = 1.9;
            } else if (isComposes) {
              stroke = '#38bdf8';
              marker = 'url(#arrow-composes)';
              strokeWidth = 1.7;
            }

            const isDimmed = Boolean(focusSet && !focusSet.edges.has(edge.id));
            const showLabel =
              viewLevel === 'overview' ||
              (focusSet && focusSet.edges.has(edge.id)) ||
              (!focusSet && (edges.length <= 28 || isViolation || isTrait));

            const labelWidth = Math.max(58, edge.kind.length * 6.2 + 12);

            return (
              <g
                key={edge.id}
                style={{ opacity: isDimmed ? 0.1 : 1 }}
                className="transition-opacity duration-300"
              >
                <path
                  d={pathD}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeDasharray={isTrait && !isViolation && !isAi ? '5 4' : undefined}
                  markerEnd={marker}
                  className={className}
                />
                {showLabel && (
                  <g transform={`translate(${mx}, ${my})`}>
                    <rect
                      x={-labelWidth / 2}
                      y="-9"
                      width={labelWidth}
                      height="17"
                      rx="4"
                      fill="#020617"
                      stroke={
                        isViolation
                          ? '#f43f5e'
                          : isAi
                          ? '#10b981'
                          : isComposes
                          ? '#0284c7'
                          : '#1e293b'
                      }
                      strokeWidth="1"
                    />
                    <text
                      textAnchor="middle"
                      y="3"
                      className="font-mono text-[9px]"
                      fill={
                        isViolation
                          ? '#fda4af'
                          : isAi
                          ? '#6ee7b7'
                          : isTrait
                          ? '#c4b5fd'
                          : isComposes
                          ? '#7dd3fc'
                          : '#94a3b8'
                      }
                    >
                      {edge.kind}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>

        {/* 3) Module / Type Symbol Cards */}
        {viewLevel !== 'overview' &&
          nodes.map((node) => {
            if (collapsedCrates[node.crateId]) return null;
            const crate = crates.find((c) => c.id === node.crateId);
            if (!crate) return null;

            const style = KIND_STYLES[node.kind];
            const isSelected = selectedNodeId === node.id;
            const isDimmed = Boolean(focusSet && !focusSet.nodes.has(node.id));
            const hasWarning = node.mutexCount >= 3 || node.unsafeCount > 0;
            const heatStyle = getHeatmapStyle(node);

            return (
              <div
                key={node.id}
                data-interactive="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectNode(node.id);
                }}
                style={{
                  left: crate.x + node.rx,
                  top: crate.y + node.ry,
                  width: NODE_WIDTH,
                  height: NODE_HEIGHT,
                  opacity: isDimmed ? 0.14 : 1,
                }}
                className={`absolute pointer-events-auto rounded-lg border px-2.5 py-2 cursor-pointer transition-all duration-200 flex flex-col justify-between ${
                  heatStyle || 'bg-slate-900/95 border-slate-700/80'
                } ${
                  isSelected
                    ? 'ring-2 ring-indigo-500 border-indigo-400 shadow-lg shadow-indigo-500/20 scale-[1.03] z-20'
                    : 'hover:border-slate-500 z-10'
                } ${
                  node.isAiAdded && showAiDiff
                    ? 'border-emerald-500/80 shadow-[0_0_16px_rgba(16,185,129,0.22)]'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-4 h-4 rounded text-[10px] font-mono font-bold flex items-center justify-center shrink-0 border ${style.bg} ${style.text} ${style.border}`}
                    >
                      {style.badge}
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-100 truncate">
                      {node.label}
                    </span>
                  </div>
                  {hasWarning && (
                    <span title="存在并发锁或 unsafe 告警" className="shrink-0">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span className="text-slate-500">{node.visibility}</span>
                  <div className="flex items-center gap-1.5">
                    <span>{node.loc}L</span>
                    {node.mutexCount > 0 && (
                      <span
                        className="flex items-center gap-0.5 text-amber-400/90"
                        title="Arc<Mutex/RwLock> 数量"
                      >
                        <Lock className="w-2.5 h-2.5" />
                        {node.mutexCount}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
      </div>

      {/* Bottom-left Zoom Controls & Legend */}
      <div data-interactive="true" className="absolute bottom-4 left-4 z-30 flex items-end gap-3">
        <div className="flex items-center gap-1 bg-zinc-950/90 border border-slate-800 rounded-lg p-1 shadow-xl">
          <button
            onClick={() => onZoomChange(-0.12)}
            className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
            title="缩小"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-mono text-slate-400 w-10 text-center">
            {Math.round(transform.scale * 100)}%
          </span>
          <button
            onClick={() => onZoomChange(0.12)}
            className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
            title="放大"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-slate-800 mx-0.5" />
          <button
            onClick={onFitView}
            className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
            title="适应画布"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-3 bg-zinc-950/90 border border-slate-800 rounded-lg px-3 py-1.5 text-[11px] text-slate-400 shadow-xl">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-violet-400 inline-block" /> Trait 实现
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-sky-400 inline-block" /> 字段组合
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> AI / Git 变更
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-rose-500 inline-block" /> 违规 / 环
          </span>
        </div>
      </div>
    </main>
  );
};
