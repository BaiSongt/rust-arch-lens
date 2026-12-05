import React, { useCallback, useEffect, useMemo, useRef } from 'react';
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
import type { Theme, Translations } from '../i18n';
import type { CrateView, EdgeStyle, EdgeView, NodeView, ViewLevel } from '../types';

function getLayerBadgeClass(layer: string, isDark: boolean): string {
  const darkMap: Record<string, string> = {
    App: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
    Interface: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    Domain: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
    Infra: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    Module: 'bg-slate-800 text-slate-300 border-slate-700',
  };
  const lightMap: Record<string, string> = {
    App: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    Interface: 'bg-sky-50 text-sky-700 border-sky-200',
    Domain: 'bg-violet-50 text-violet-700 border-violet-200',
    Infra: 'bg-amber-50 text-amber-700 border-amber-200',
    Module: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  const map = isDark ? darkMap : lightMap;
  return map[layer] || map.Module;
}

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
  theme: Theme;
  t: Translations;
  onMouseDown: (e: React.MouseEvent) => void;
  onMouseMove: (e: React.MouseEvent) => void;
  onMouseUp: () => void;
  onWheelZoom: (cursorX: number, cursorY: number, deltaY: number) => void;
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
  theme,
  t,
  onMouseDown,
  onMouseMove,
  onMouseUp,
  onWheelZoom,
  onClearSelection,
  onCrateDragStart,
  onToggleCollapseCrate,
  onDrillDownCrate,
  onSelectNode,
  onZoomChange,
  onFitView,
}) => {
  const isDark = theme === 'dark';
  const canvasRef = useRef<HTMLElement | null>(null);

  // Non-passive wheel listener for smooth cursor-centered zoom without needing Ctrl
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      onWheelZoom(mx, my, e.deltaY);
    };
    el.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleNativeWheel);
    };
  }, [onWheelZoom]);

  const getHeatmapStyle = useCallback(
    (node: NodeView) => {
      if (!showHeatmap) return '';
      const score = node.loc + node.mutexCount * 120 + node.unsafeCount * 200;
      if (isDark) {
        if (score >= 600) return 'bg-rose-950/85 border-rose-500/70';
        if (score >= 350) return 'bg-amber-950/75 border-amber-500/60';
        return 'bg-emerald-950/50 border-emerald-700/50';
      }
      if (score >= 600) return 'bg-rose-50 border-rose-400';
      if (score >= 350) return 'bg-amber-50 border-amber-400';
      return 'bg-emerald-50 border-emerald-400';
    },
    [showHeatmap, isDark]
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
      ref={canvasRef}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[data-interactive="true"]')) {
          onClearSelection();
        }
      }}
      className={`flex-1 relative overflow-hidden dot-grid transition-colors ${
        isDark ? 'bg-slate-950' : 'bg-slate-100/80'
      } ${isPanning ? 'cursor-grabbing' : 'cursor-grab'}`}
    >
      {/* Focus Mode Banner */}
      {focusSet && (
        <div
          data-interactive="true"
          className={`absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-3.5 py-1.5 rounded-full border shadow-xl backdrop-blur ${
            isDark
              ? 'bg-slate-900/95 border-indigo-500/50 text-slate-200'
              : 'bg-white/95 border-indigo-300 text-slate-800'
          }`}
        >
          <Eye className={`w-3.5 h-3.5 ${isDark ? 'text-indigo-400' : 'text-indigo-600'}`} />
          <span className="text-xs">
            {focusSet.mode === 'diagnostic'
              ? t.diagFocusBanner
              : t.egoFocusBanner(selectedNodeLabel || selectedNodeId || '')}
          </span>
          <button
            onClick={onClearSelection}
            className={`text-xs px-2 py-0.5 rounded-full transition-colors ${
              isDark
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            {t.clearFocus}
          </button>
        </div>
      )}

      {/* Large-graph hint */}
      {nodes.length > 300 && !focusSet && (
        <div
          data-interactive="true"
          className={`absolute top-3 right-4 z-30 px-3 py-1.5 rounded-lg border text-xs ${
            isDark
              ? 'bg-amber-950/90 border-amber-500/50 text-amber-200'
              : 'bg-amber-50 border-amber-300 text-amber-800'
          }`}
        >
          {t.largeGraphHint(nodes.length)}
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
          const layerClass = getLayerBadgeClass(crate.layer, isDark);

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
                className={`absolute pointer-events-auto rounded-xl border backdrop-blur-sm cursor-move transition-all duration-200 flex flex-col justify-between p-3.5 z-10 ${
                  isDark
                    ? 'border-slate-700/80 hover:border-indigo-500/70 bg-slate-900/90 shadow-xl'
                    : 'border-slate-300/90 hover:border-indigo-400 bg-white/95 shadow-md'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Box
                      className={`w-4 h-4 shrink-0 ${
                        isDark ? 'text-orange-400' : 'text-orange-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <div
                        className={`font-mono text-sm font-bold truncate ${
                          isDark ? 'text-slate-100' : 'text-slate-900'
                        }`}
                      >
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

                <div
                  className={`flex items-center justify-between pt-2 border-t text-[11px] font-mono ${
                    isDark ? 'border-slate-800/80' : 'border-slate-200'
                  }`}
                >
                  <div
                    className={`flex items-center gap-2.5 ${
                      isDark ? 'text-slate-400' : 'text-slate-600'
                    }`}
                  >
                    <span>{crate.moduleCount} mods</span>
                    <span>{crate.symbolCount} types</span>
                    <span>{crate.totalLoc}L</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {crate.errorCount > 0 && (
                      <span className="flex items-center gap-0.5 text-rose-500">
                        <AlertOctagon className="w-3 h-3" />
                        {crate.errorCount}
                      </span>
                    )}
                    {crate.warnCount > 0 && (
                      <span className="flex items-center gap-0.5 text-amber-500">
                        <AlertTriangle className="w-3 h-3" />
                        {crate.warnCount}
                      </span>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDrillDownCrate(crate.id);
                      }}
                      title={t.drillDownTitle}
                      className={`flex items-center gap-0.5 px-2 py-0.5 rounded border text-[10px] transition-colors ${
                        isDark
                          ? 'bg-indigo-500/15 hover:bg-indigo-500/30 text-indigo-300 border-indigo-500/30'
                          : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200'
                      }`}
                    >
                      {t.drillDown} <ArrowRight className="w-2.5 h-2.5" />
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
                  ? isDark
                    ? 'bg-slate-900/95 border-slate-700 shadow-lg'
                    : 'bg-white border-slate-300 shadow-md'
                  : crate.isScopedNeighbor
                  ? isDark
                    ? 'bg-slate-900/25 border-slate-800/70 border-dashed'
                    : 'bg-white/55 border-slate-300 border-dashed'
                  : isDark
                  ? 'bg-slate-900/45 border-slate-800/90 backdrop-blur-sm'
                  : 'bg-white/80 border-slate-300/90 backdrop-blur-sm shadow-xs'
              }`}
            >
              <div
                onMouseDown={(e) => onCrateDragStart(e, crate)}
                className={`h-11 px-3 flex items-center justify-between border-b cursor-move ${
                  isDark ? 'border-slate-800/70' : 'border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Box
                    className={`w-4 h-4 shrink-0 ${
                      isDark ? 'text-orange-400' : 'text-orange-500'
                    }`}
                  />
                  <span
                    className={`font-mono text-xs font-semibold truncate ${
                      isDark ? 'text-slate-100' : 'text-slate-900'
                    }`}
                  >
                    {crate.label}
                  </span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${layerClass}`}
                  >
                    {crate.layer}
                  </span>
                  {crate.isScopedNeighbor && (
                    <span
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                        isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {t.externalNeighbor}
                    </span>
                  )}
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapseCrate(crate.id);
                  }}
                  title={isCollapsed ? t.expandCrateTitle : t.collapseCrateTitle}
                  className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] transition-colors shrink-0 ${
                    isDark
                      ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  {isCollapsed ? (
                    <>
                      <ChevronRight className="w-3 h-3" /> {t.expandLabel(crateNodeCount)}
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3 h-3" /> {t.collapseLabel}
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
              <path d="M 0 1 L 10 5 L 0 9 z" fill={isDark ? '#64748b' : '#64748b'} />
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
              <path d="M 0 1 L 10 5 L 0 9 z" fill={isDark ? '#a78bfa' : '#7c3aed'} />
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
              <path d="M 0 1 L 10 5 L 0 9 z" fill={isDark ? '#38bdf8' : '#0284c7'} />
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
              <path d="M 0 1 L 10 5 L 0 9 z" fill={isDark ? '#34d399' : '#059669'} />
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

            let stroke =
              viewLevel === 'overview'
                ? isDark
                  ? '#64748b'
                  : '#64748b'
                : isDark
                ? '#475569'
                : '#94a3b8';
            let marker = 'url(#arrow-normal)';
            let strokeWidth = viewLevel === 'overview' ? 2.0 : 1.5;
            let className = 'transition-opacity duration-300';

            if (isViolation) {
              stroke = '#f43f5e';
              marker = 'url(#arrow-violation)';
              strokeWidth = 2.6;
              className += ' animate-violation-pulse';
            } else if (isAi) {
              stroke = isDark ? '#34d399' : '#059669';
              marker = 'url(#arrow-ai)';
              strokeWidth = 2.2;
              className += ' animate-dash-flow';
            } else if (isTrait) {
              stroke = isDark ? '#a78bfa' : '#7c3aed';
              marker = 'url(#arrow-trait)';
              strokeWidth = 1.9;
            } else if (isComposes) {
              stroke = isDark ? '#38bdf8' : '#0284c7';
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
                      fill={isDark ? '#020617' : '#ffffff'}
                      stroke={
                        isViolation
                          ? '#f43f5e'
                          : isAi
                          ? '#10b981'
                          : isComposes
                          ? '#0284c7'
                          : isDark
                          ? '#1e293b'
                          : '#cbd5e1'
                      }
                      strokeWidth="1"
                    />
                    <text
                      textAnchor="middle"
                      y="3"
                      className="font-mono text-[9px]"
                      fill={
                        isViolation
                          ? isDark
                            ? '#fda4af'
                            : '#e11d48'
                          : isAi
                          ? isDark
                            ? '#6ee7b7'
                            : '#047857'
                          : isTrait
                          ? isDark
                            ? '#c4b5fd'
                            : '#6d28d9'
                          : isComposes
                          ? isDark
                            ? '#7dd3fc'
                            : '#0369a1'
                          : isDark
                          ? '#94a3b8'
                          : '#475569'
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
                  heatStyle ||
                  (isDark
                    ? 'bg-slate-900/95 border-slate-700/80'
                    : 'bg-white border-slate-200 shadow-xs')
                } ${
                  isSelected
                    ? 'ring-2 ring-indigo-500 border-indigo-400 shadow-lg shadow-indigo-500/20 scale-[1.03] z-20'
                    : isDark
                    ? 'hover:border-slate-500 z-10'
                    : 'hover:border-indigo-300 z-10'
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
                    <span
                      className={`font-mono text-xs font-semibold truncate ${
                        isDark ? 'text-slate-100' : 'text-slate-900'
                      }`}
                    >
                      {node.label}
                    </span>
                  </div>
                  {hasWarning && (
                    <span title={t.lockUnsafeWarnTitle} className="shrink-0">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                    </span>
                  )}
                </div>

                <div
                  className={`flex items-center justify-between text-[10px] font-mono ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  <span className="opacity-80">{node.visibility}</span>
                  <div className="flex items-center gap-1.5">
                    <span>{node.loc}L</span>
                    {node.mutexCount > 0 && (
                      <span
                        className="flex items-center gap-0.5 text-amber-500"
                        title={t.mutexCountTitle}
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
        <div
          className={`flex items-center gap-1 border rounded-lg p-1 shadow-xl ${
            isDark ? 'bg-zinc-950/90 border-slate-800' : 'bg-white/95 border-slate-200'
          }`}
        >
          <button
            onClick={() => onZoomChange(-0.12)}
            className={`p-1.5 rounded ${
              isDark
                ? 'hover:bg-slate-800 text-slate-300'
                : 'hover:bg-slate-100 text-slate-700'
            }`}
            title={t.zoomOut}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span
            className={`text-[11px] font-mono w-10 text-center ${
              isDark ? 'text-slate-400' : 'text-slate-600'
            }`}
          >
            {Math.round(transform.scale * 100)}%
          </span>
          <button
            onClick={() => onZoomChange(0.12)}
            className={`p-1.5 rounded ${
              isDark
                ? 'hover:bg-slate-800 text-slate-300'
                : 'hover:bg-slate-100 text-slate-700'
            }`}
            title={t.zoomIn}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <div className={`w-px h-4 mx-0.5 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
          <button
            onClick={onFitView}
            className={`p-1.5 rounded ${
              isDark
                ? 'hover:bg-slate-800 text-slate-300'
                : 'hover:bg-slate-100 text-slate-700'
            }`}
            title={t.fitView}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div
          className={`hidden sm:flex items-center gap-3 border rounded-lg px-3 py-1.5 text-[11px] shadow-xl ${
            isDark
              ? 'bg-zinc-950/90 border-slate-800 text-slate-400'
              : 'bg-white/95 border-slate-200 text-slate-600'
          }`}
        >
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-violet-500 inline-block" /> {t.legendTrait}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-sky-500 inline-block" /> {t.legendComposes}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-emerald-500 inline-block" /> {t.legendDiff}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-rose-500 inline-block" /> {t.legendViolation}
          </span>
        </div>
      </div>
    </main>
  );
};
