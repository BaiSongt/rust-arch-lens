import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronRight,
  Eye,
  Lock,
  Maximize2,
  Minus,
  Plus,
} from 'lucide-react';
import { ExportModal } from './components/ExportModal';
import { HeaderBar } from './components/HeaderBar';
import { InspectorPanel } from './components/InspectorPanel';
import { LeftSidebar } from './components/LeftSidebar';
import {
  INITIAL_CRATES,
  INITIAL_DIAGNOSTICS,
  INITIAL_EDGES,
  INITIAL_NODES,
} from './demoData';
import { computeEdgePath, KIND_STYLES, NODE_HEIGHT, NODE_WIDTH } from './edgePaths';
import { applySnapshotToLayout, layoutBackendGraph } from './layout';
import type {
  BackendDiagnostic,
  BackendGraphEdge,
  BackendGraphNode,
  BackendGraphPatch,
  BackendGraphSnapshot,
  CrateView,
  DiagnosticView,
  EdgeStyle,
  EdgeView,
  NodeView,
  ToastItem,
} from './types';

export default function App() {
  // Backend connection & live raw state
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'demo'>('connecting');
  const [workspaceName, setWorkspaceName] = useState('rust-arch-lens');
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const rawNodesRef = useRef<Map<string, BackendGraphNode>>(new Map());
  const rawEdgesRef = useRef<Map<string, BackendGraphEdge>>(new Map());
  const rawDiagsRef = useRef<BackendDiagnostic[]>([]);
  const cratePositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());

  // Rendered graph state
  const [crates, setCrates] = useState<CrateView[]>(INITIAL_CRATES);
  const [nodes, setNodes] = useState<NodeView[]>(INITIAL_NODES);
  const [edges, setEdges] = useState<EdgeView[]>(INITIAL_EDGES);
  const [diagnostics, setDiagnostics] = useState<DiagnosticView[]>(INITIAL_DIAGNOSTICS);

  // View & layer toggles
  const [edgeStyle, setEdgeStyle] = useState<EdgeStyle>('bezier');
  const [showAiDiff, setShowAiDiff] = useState(true);
  const [showViolations, setShowViolations] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(false);

  // Interaction state
  const [collapsedCrates, setCollapsedCrates] = useState<Record<string, boolean>>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [activeDiagId, setActiveDiagId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTreeCrates, setExpandedTreeCrates] = useState<Record<string, boolean>>({});
  const [inspectorTab, setInspectorTab] = useState<'deps' | 'mcp'>('deps');

  // Canvas pan & zoom
  const [transform, setTransform] = useState({ x: 20, y: 10, scale: 0.9 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0 });
  const draggingCrateRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // Realtime telemetry, export modal, toasts
  const [patchCount, setPatchCount] = useState(0);
  const [latencyMs, setLatencyMs] = useState(24);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const addToast = useCallback(
    (title: string, message: string, variant: ToastItem['variant'] = 'info') => {
      const id = `${Date.now()}-${Math.random()}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, message, variant }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  // Apply full snapshot from Rust backend
  const ingestSnapshot = useCallback((snap: BackendGraphSnapshot) => {
    setWorkspaceName(snap.workspace_name);
    setWorkspaceRoot(snap.workspace_root);

    const nodeMap = new Map<string, BackendGraphNode>();
    snap.nodes.forEach((n) => nodeMap.set(n.id, n));
    rawNodesRef.current = nodeMap;

    const edgeMap = new Map<string, BackendGraphEdge>();
    snap.edges.forEach((e) => edgeMap.set(e.id, e));
    rawEdgesRef.current = edgeMap;
    rawDiagsRef.current = snap.diagnostics;

    const laid = applySnapshotToLayout(snap, cratePositionsRef.current);
    setCrates(laid.crates);
    setNodes(laid.nodes);
    setEdges(laid.edges);
    setDiagnostics(laid.diagnostics);

    setExpandedTreeCrates((prev) => {
      const next = { ...prev };
      laid.crates.forEach((c) => {
        if (next[c.id] === undefined) next[c.id] = true;
      });
      return next;
    });
  }, []);

  // Apply incremental WebSocket GraphPatch from Rust backend
  const ingestPatch = useCallback(
    (patch: BackendGraphPatch) => {
      setLatencyMs(Math.max(1, patch.latency_ms));
      patch.removed_nodes.forEach((id) => rawNodesRef.current.delete(id));
      patch.upserted_nodes.forEach((n) => rawNodesRef.current.set(n.id, n));
      patch.removed_edges.forEach((id) => rawEdgesRef.current.delete(id));
      patch.upserted_edges.forEach((e) => rawEdgesRef.current.set(e.id, e));
      rawDiagsRef.current = patch.diagnostics;

      const laid = layoutBackendGraph(
        Array.from(rawNodesRef.current.values()),
        Array.from(rawEdgesRef.current.values()),
        rawDiagsRef.current,
        cratePositionsRef.current
      );
      setCrates(laid.crates);
      setNodes(laid.nodes);
      setEdges(laid.edges);
      setDiagnostics(laid.diagnostics);

      const errorCount = patch.diagnostics.filter((d) => d.severity === 'error').length;
      addToast(
        `WebSocket GraphPatch (${patch.latency_ms}ms)`,
        `增量更新：+${patch.upserted_nodes.length} / -${patch.removed_nodes.length} 节点，当前 ${errorCount} 条违规告警。`,
        errorCount > 0 ? 'error' : 'success'
      );
    },
    [addToast]
  );

  // Connect to live Rust backend (/api/snapshot + /ws), with clean fallback to interactive demo mode
  useEffect(() => {
    let ws: WebSocket | null = null;
    let alive = true;

    const connect = async () => {
      try {
        const t0 = performance.now();
        const res = await fetch('/api/snapshot');
        if (!res.ok) throw new Error('Backend unavailable');
        const snap: BackendGraphSnapshot = await res.json();
        if (!alive) return;
        setLatencyMs(Math.max(1, Math.round(performance.now() - t0)));
        ingestSnapshot(snap);

        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(`${proto}//${window.location.host}/ws`);
        ws.onopen = () => {
          if (alive) setWsStatus('connected');
        };
        ws.onmessage = (evt) => {
          if (!alive) return;
          try {
            const payload = JSON.parse(evt.data);
            if (payload.type === 'GraphSnapshot') {
              ingestSnapshot(payload as BackendGraphSnapshot);
            } else if (payload.type === 'GraphPatch') {
              ingestPatch(payload as BackendGraphPatch);
            }
          } catch {
            // ignore malformed frame
          }
        };
        ws.onerror = () => {
          if (alive) setWsStatus('demo');
        };
      } catch {
        if (alive) {
          setWsStatus('demo');
        }
      }
    };

    connect();
    return () => {
      alive = false;
      if (ws) ws.close();
    };
  }, [ingestSnapshot, ingestPatch]);

  // Keep crate positions ref synced when user drags crates
  useEffect(() => {
    const map = new Map<string, { x: number; y: number }>();
    crates.forEach((c) => map.set(c.id, { x: c.x, y: c.y }));
    cratePositionsRef.current = map;
  }, [crates]);

  const handleCopy = useCallback(
    (text: string, key: string) => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
      }
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
      addToast('已复制', '内容已复制到剪贴板。', 'success');
    },
    [addToast]
  );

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

  // Canvas drag & pan
  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-interactive="true"]')) return;
    setIsPanning(true);
    panStartRef.current = { x: e.clientX - transform.x, y: e.clientY - transform.y };
  };

  const handleCrateDragStart = (e: React.MouseEvent, crate: CrateView) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.stopPropagation();
    draggingCrateRef.current = {
      id: crate.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: crate.x,
      origY: crate.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (draggingCrateRef.current) {
      const { id, startX, startY, origX, origY } = draggingCrateRef.current;
      const dx = (e.clientX - startX) / transform.scale;
      const dy = (e.clientY - startY) / transform.scale;
      setCrates((prev) =>
        prev.map((c) =>
          c.id === id ? { ...c, x: Math.round(origX + dx), y: Math.round(origY + dy) } : c
        )
      );
      return;
    }
    if (!isPanning) return;
    setTransform((prev) => ({
      ...prev,
      x: e.clientX - panStartRef.current.x,
      y: e.clientY - panStartRef.current.y,
    }));
  };

  const handleMouseUp = () => {
    setIsPanning(false);
    draggingCrateRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.08 : 0.08;
      setTransform((prev) => ({
        ...prev,
        scale: Math.min(1.6, Math.max(0.4, prev.scale + delta)),
      }));
    }
  };

  // Compute Fan-in / Fan-out
  const nodeMetricsMap = useMemo(() => {
    const map: Record<string, { fanIn: number; fanOut: number }> = {};
    nodes.forEach((n) => {
      map[n.id] = { fanIn: 0, fanOut: 0 };
    });
    edges.forEach((e) => {
      if (map[e.source]) map[e.source].fanOut += 1;
      if (map[e.target]) map[e.target].fanIn += 1;
    });
    return map;
  }, [nodes, edges]);

  // Focus Mode (Ego-Graph / Diagnostic highlight)
  const focusSet = useMemo(() => {
    if (activeDiagId) {
      const diag = diagnostics.find((d) => d.id === activeDiagId);
      if (diag) {
        return {
          nodes: new Set(diag.nodeIds),
          edges: new Set(diag.edgeIds),
          mode: 'diagnostic' as const,
        };
      }
    }
    if (selectedNodeId) {
      const hopNodes = new Set([selectedNodeId]);
      const hopEdges = new Set<string>();
      edges.forEach((e) => {
        if (e.source === selectedNodeId || e.target === selectedNodeId) {
          hopNodes.add(e.source);
          hopNodes.add(e.target);
          hopEdges.add(e.id);
        }
      });
      return { nodes: hopNodes, edges: hopEdges, mode: 'ego' as const };
    }
    return null;
  }, [selectedNodeId, activeDiagId, edges, diagnostics]);

  // Detect reciprocal edge pairs so reverse arrows curve away cleanly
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

  // Simulate AI GraphPatch (interactive guardrail demo)
  const handleSimulateAiPatch = () => {
    const nextPatch = patchCount + 1;
    setPatchCount(nextPatch);
    const simulatedLatency = Math.floor(20 + Math.random() * 25);
    setLatencyMs(simulatedLatency);

    const targetCrate = crates.find((c) => c.id === 'arch-core') || crates[0];
    const infraNode = nodes.find((n) => n.crateId === 'arch-parser') || nodes[nodes.length - 1];
    const coreTarget = nodes.find((n) => n.crateId === targetCrate?.id) || nodes[0];
    if (!targetCrate || !infraNode || !coreTarget) return;

    const newNodeId = `${targetCrate.id.replace(/-/g, '_')}::AiContextBuilder`;

    if (nextPatch % 2 === 1) {
      if (!nodes.some((n) => n.id === newNodeId)) {
        const existingInCrate = nodes.filter((n) => n.crateId === targetCrate.id);
        const maxRy = existingInCrate.reduce((m, n) => Math.max(m, n.ry), 56);
        const newRy = maxRy + NODE_HEIGHT + 16;

        setNodes((prev) => [
          ...prev,
          {
            id: newNodeId,
            crateId: targetCrate.id,
            label: 'AiContextBuilder',
            kind: 'Struct',
            visibility: 'pub',
            file: `crates/${targetCrate.id}/src/ai_ctx.rs`,
            line: 11,
            col: 1,
            rx: 20,
            ry: newRy,
            loc: 168,
            mutexCount: 2,
            unsafeCount: 0,
            isAiAdded: true,
            diffStatus: 'Added',
          },
        ]);
        setCrates((prev) =>
          prev.map((c) =>
            c.id === targetCrate.id
              ? { ...c, height: Math.max(c.height, newRy + NODE_HEIGHT + 24) }
              : c
          )
        );
        setEdges((prev) => [
          ...prev,
          {
            id: 'e-ai-1',
            source: newNodeId,
            target: coreTarget.id,
            kind: 'Composes',
            isAiAdded: true,
          },
          {
            id: 'e-ai-violation',
            source: newNodeId,
            target: infraNode.id,
            kind: 'Imports',
            isAiAdded: true,
            violation: 'ArchRuleViolation',
          },
        ]);
        setDiagnostics((prev) => [
          {
            id: 'diag-ai-1',
            severity: 'ERROR',
            code: 'ArchRuleViolation',
            title: `AI 新增跨层依赖: AiContextBuilder -> ${infraNode.label}`,
            detail: `GraphPatch 拦截：${targetCrate.id} 禁止直接访问 ${infraNode.crateId}！`,
            nodeIds: [newNodeId, infraNode.id],
            edgeIds: ['e-ai-violation'],
          },
          ...prev,
        ]);
        setSelectedNodeId(newNodeId);
        setActiveDiagId(null);
        setShowAiDiff(true);
        setShowViolations(true);
        addToast(
          `WebSocket GraphPatch (${simulatedLatency}ms)`,
          '检测到 AI 新增 AiContextBuilder，并触发 1 条分层越界告警！',
          'error'
        );
      }
    } else {
      setEdges((prev) => prev.filter((e) => e.id !== 'e-ai-violation'));
      setDiagnostics((prev) => prev.filter((d) => d.id !== 'diag-ai-1'));
      addToast(
        `WebSocket GraphPatch (${simulatedLatency}ms)`,
        'AI 已移除 AiContextBuilder 越界依赖，架构恢复合规。',
        'success'
      );
    }
  };

  // Reset layout & reload live snapshot if connected
  const handleReset = () => {
    cratePositionsRef.current.clear();
    setPatchCount(0);
    setSelectedNodeId(null);
    setActiveDiagId(null);
    setCollapsedCrates({});
    setTransform({ x: 20, y: 10, scale: 0.9 });

    if (wsStatus === 'connected') {
      fetch('/api/snapshot')
        .then((r) => (r.ok ? r.json() : null))
        .then((snap) => {
          if (snap) ingestSnapshot(snap);
        })
        .catch(() => {});
    } else {
      setCrates(INITIAL_CRATES);
      setNodes(INITIAL_NODES);
      setEdges(INITIAL_EDGES);
      setDiagnostics(INITIAL_DIAGNOSTICS);
    }
    addToast('工作区已重置', '已恢复最新图谱快照与默认分层布局。', 'info');
  };

  const getAnchorPoint = useCallback(
    (nodeId: string) => {
      const node = nodes.find((n) => n.id === nodeId);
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
    [nodes, crates, collapsedCrates]
  );

  const filteredNodesByCrate = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const grouped: Record<string, NodeView[]> = {};
    crates.forEach((c) => {
      grouped[c.id] = nodes.filter(
        (n) =>
          n.crateId === c.id &&
          (!q ||
            n.label.toLowerCase().includes(q) ||
            n.id.toLowerCase().includes(q) ||
            c.label.toLowerCase().includes(q))
      );
    });
    return grouped;
  }, [crates, nodes, searchQuery]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );

  return (
    <div className="h-screen w-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden select-none">
      {/* 1. Top Header Bar */}
      <HeaderBar
        workspaceName={workspaceName}
        wsStatus={wsStatus}
        latencyMs={latencyMs}
        edgeStyle={edgeStyle}
        showAiDiff={showAiDiff}
        showViolations={showViolations}
        showHeatmap={showHeatmap}
        onChangeEdgeStyle={setEdgeStyle}
        onToggleAiDiff={() => setShowAiDiff((v) => !v)}
        onToggleViolations={() => setShowViolations((v) => !v)}
        onToggleHeatmap={() => setShowHeatmap((v) => !v)}
        onSimulateAiPatch={handleSimulateAiPatch}
        onOpenExport={() => setExportModalOpen(true)}
        onReset={handleReset}
      />

      {/* Main 3-column layout */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <LeftSidebar
          crates={crates}
          nodes={nodes}
          diagnostics={diagnostics}
          filteredNodesByCrate={filteredNodesByCrate}
          expandedTreeCrates={expandedTreeCrates}
          selectedNodeId={selectedNodeId}
          activeDiagId={activeDiagId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onToggleTreeCrate={(crateId) =>
            setExpandedTreeCrates((prev) => ({ ...prev, [crateId]: !(prev[crateId] ?? true) }))
          }
          onSelectNode={(node) => {
            setSelectedNodeId(node.id);
            setActiveDiagId(null);
            if (collapsedCrates[node.crateId]) {
              setCollapsedCrates((p) => ({ ...p, [node.crateId]: false }));
            }
          }}
          onSelectDiagnostic={(diag) => {
            setActiveDiagId((curr) => (curr === diag.id ? null : diag.id));
            setSelectedNodeId(null);
            setShowViolations(true);
          }}
        />

        {/* Interactive Graph Canvas */}
        <main
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onWheel={handleWheel}
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest('[data-interactive="true"]')) {
              setSelectedNodeId(null);
              setActiveDiagId(null);
            }
          }}
          className={`flex-1 relative overflow-hidden bg-slate-950 dot-grid ${
            isPanning ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {/* Focus Mode Floating Banner */}
          {focusSet && (
            <div
              data-interactive="true"
              className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-slate-900/95 border border-indigo-500/50 shadow-xl backdrop-blur"
            >
              <Eye className="w-3.5 h-3.5 text-indigo-400" />
              <span className="text-xs text-slate-200">
                {focusSet.mode === 'diagnostic'
                  ? '诊断高亮模式：已聚焦违规链路'
                  : `焦点模式 (Ego-Graph)：已高亮 ${selectedNode?.label} 的 1-hop 上下游`}
              </span>
              <button
                onClick={() => {
                  setSelectedNodeId(null);
                  setActiveDiagId(null);
                }}
                className="text-xs px-2 py-0.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
              >
                清除焦点
              </button>
            </div>
          )}

          {/* Large-graph warning banner (>300 visible nodes) */}
          {nodes.length > 300 && !focusSet && (
            <div
              data-interactive="true"
              className="absolute top-3 right-4 z-30 px-3 py-1.5 rounded-lg bg-amber-950/90 border border-amber-500/50 text-xs text-amber-200"
            >
              当前展开 {nodes.length} 个符号，建议点击节点开启焦点模式或折叠部分 Crate。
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
            {/* 1) Crate Containers */}
            {crates.map((crate) => {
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
                      : 'bg-slate-900/45 border-slate-800/90 backdrop-blur-sm'
                  }`}
                >
                  <div
                    onMouseDown={(e) => handleCrateDragStart(e, crate)}
                    className="h-11 px-3 flex items-center justify-between border-b border-slate-800/70 cursor-move"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Box className="w-4 h-4 text-orange-400 shrink-0" />
                      <span className="font-mono text-xs font-semibold text-slate-100 truncate">
                        {crate.label}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-400 shrink-0">
                        {crate.layer}
                      </span>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setCollapsedCrates((prev) => ({ ...prev, [crate.id]: !prev[crate.id] }));
                      }}
                      title={isCollapsed ? '展开 Crate 内部符号' : '折叠为模块节点'}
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
            <svg className="absolute inset-0 overflow-visible w-[2400px] h-[1800px] pointer-events-none">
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
                const srcNode = nodes.find((n) => n.id === edge.source);
                const tgtNode = nodes.find((n) => n.id === edge.target);
                if (!srcNode || !tgtNode) return null;

                if (srcNode.crateId === tgtNode.crateId && collapsedCrates[srcNode.crateId]) {
                  return null;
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
                const isTrait = edge.kind === 'Implements' || edge.kind === 'SuperTrait';

                let stroke = '#475569';
                let marker = 'url(#arrow-normal)';
                let strokeWidth = 1.5;
                let className = 'transition-opacity duration-300';

                if (isViolation) {
                  stroke = '#f43f5e';
                  marker = 'url(#arrow-violation)';
                  strokeWidth = 2.4;
                  className += ' animate-violation-pulse';
                } else if (isAi) {
                  stroke = '#34d399';
                  marker = 'url(#arrow-ai)';
                  strokeWidth = 2.2;
                  className += ' animate-dash-flow';
                } else if (isTrait) {
                  stroke = '#a78bfa';
                  marker = 'url(#arrow-trait)';
                  strokeWidth = 1.8;
                }

                const isDimmed = Boolean(focusSet && !focusSet.edges.has(edge.id));
                const showLabel =
                  (focusSet && focusSet.edges.has(edge.id)) ||
                  (!focusSet && (edges.length <= 28 || isViolation || isTrait));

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
                          x="-28"
                          y="-9"
                          width="56"
                          height="16"
                          rx="4"
                          fill="#020617"
                          stroke={isViolation ? '#f43f5e' : isAi ? '#10b981' : '#1e293b'}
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

            {/* 3) Rust Symbol Node Cards */}
            {nodes.map((node) => {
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
                    setSelectedNodeId(node.id);
                    setActiveDiagId(null);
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

          {/* Bottom-left Zoom Controls & Mini Legend */}
          <div
            data-interactive="true"
            className="absolute bottom-4 left-4 z-30 flex items-end gap-3"
          >
            <div className="flex items-center gap-1 bg-zinc-950/90 border border-slate-800 rounded-lg p-1 shadow-xl">
              <button
                onClick={() =>
                  setTransform((p) => ({ ...p, scale: Math.max(0.4, p.scale - 0.12) }))
                }
                className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
                title="缩小"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono text-slate-400 w-10 text-center">
                {Math.round(transform.scale * 100)}%
              </span>
              <button
                onClick={() =>
                  setTransform((p) => ({ ...p, scale: Math.min(1.6, p.scale + 0.12) }))
                }
                className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
                title="放大"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <div className="w-px h-4 bg-slate-800 mx-0.5" />
              <button
                onClick={() => setTransform({ x: 20, y: 10, scale: 0.9 })}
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
                <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> AI / Git 变更
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-rose-500 inline-block" /> 违规 / 环
              </span>
            </div>
          </div>
        </main>

        {/* Right Inspector Panel */}
        {selectedNode && (
          <InspectorPanel
            node={selectedNode}
            edges={edges}
            fanIn={nodeMetricsMap[selectedNode.id]?.fanIn || 0}
            fanOut={nodeMetricsMap[selectedNode.id]?.fanOut || 0}
            isLiveBackend={wsStatus === 'connected'}
            workspaceRoot={workspaceRoot}
            inspectorTab={inspectorTab}
            copiedKey={copiedKey}
            onChangeTab={setInspectorTab}
            onSelectNodeId={(id) => setSelectedNodeId(id)}
            onClose={() => setSelectedNodeId(null)}
            onCopy={handleCopy}
            onOpenVsCode={(url) => {
              addToast('唤起本地 VS Code', url, 'info');
              window.location.href = url;
            }}
          />
        )}
      </div>

      {/* Export Modal */}
      <ExportModal
        open={exportModalOpen}
        isLiveBackend={wsStatus === 'connected'}
        crates={crates}
        nodes={nodes}
        edges={edges}
        copiedKey={copiedKey}
        onClose={() => setExportModalOpen(false)}
        onCopy={handleCopy}
      />

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto px-3.5 py-2.5 rounded-lg border shadow-2xl backdrop-blur text-xs ${
              t.variant === 'error'
                ? 'bg-rose-950/90 border-rose-500/60 text-rose-100'
                : t.variant === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/60 text-emerald-100'
                : 'bg-slate-900/95 border-slate-700 text-slate-100'
            }`}
          >
            <div className="font-mono font-semibold mb-0.5">{t.title}</div>
            <div className="opacity-85 leading-snug">{t.message}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
