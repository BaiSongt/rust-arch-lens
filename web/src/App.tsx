import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExportModal } from './components/ExportModal';
import { GraphCanvas } from './components/GraphCanvas';
import { HeaderBar } from './components/HeaderBar';
import { InspectorPanel } from './components/InspectorPanel';
import { LeftSidebar } from './components/LeftSidebar';
import { ViewControlBar } from './components/ViewControlBar';
import { DEMO_SNAPSHOT } from './demoData';
import { layoutByViewLevel } from './layout';
import type {
  BackendDiagnostic,
  BackendGraphEdge,
  BackendGraphNode,
  BackendGraphPatch,
  BackendGraphSnapshot,
  CrateView,
  DiagnosticView,
  EdgeKindFilter,
  EdgeStyle,
  EdgeView,
  NodeView,
  ToastItem,
  ViewLevel,
} from './types';

const DEFAULT_EDGE_FILTER: EdgeKindFilter = {
  Implements: true,
  SuperTrait: true,
  Composes: true,
  Imports: true,
};

export default function App() {
  // Backend connection & raw canonical graph state
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'demo'>('connecting');
  const [workspaceName, setWorkspaceName] = useState(DEMO_SNAPSHOT.workspace_name);
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [rawNodes, setRawNodes] = useState<BackendGraphNode[]>(DEMO_SNAPSHOT.nodes);
  const [rawEdges, setRawEdges] = useState<BackendGraphEdge[]>(DEMO_SNAPSHOT.edges);
  const [rawDiagnostics, setRawDiagnostics] = useState<BackendDiagnostic[]>(
    DEMO_SNAPSHOT.diagnostics
  );

  // Display Hierarchy Level, Crate Scope & Type Edge Filters
  const [viewLevel, setViewLevel] = useState<ViewLevel>('overview');
  const [scopeCrateId, setScopeCrateId] = useState<string | null>(null);
  const [edgeKindFilter, setEdgeKindFilter] = useState<EdgeKindFilter>(DEFAULT_EDGE_FILTER);

  // Dragged crate overrides per view level
  const cratePositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const [dragOverrides, setDragOverrides] = useState<Record<string, { x: number; y: number }>>({});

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
  const [transform, setTransform] = useState({ x: 20, y: 20, scale: 0.92 });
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

  // Derive positioned view model from raw backend graph + active display level / scope / filters
  const projected = useMemo(() => {
    const base = layoutByViewLevel(rawNodes, rawEdges, rawDiagnostics, {
      viewLevel,
      scopeCrateId,
      edgeKindFilter,
      existingCratePos: cratePositionsRef.current,
    });
    const cratesWithDrags: CrateView[] = base.crates.map((c) => {
      const ov = dragOverrides[c.id];
      return ov ? { ...c, x: ov.x, y: ov.y } : c;
    });
    return { ...base, crates: cratesWithDrags };
  }, [rawNodes, rawEdges, rawDiagnostics, viewLevel, scopeCrateId, edgeKindFilter, dragOverrides]);

  const { crates, nodes, edges, diagnostics, allCrateIds } = projected;

  // Auto-fit viewport to currently rendered crates
  const fitViewportToCrates = useCallback((targetCrates: CrateView[]) => {
    if (targetCrates.length === 0) return;
    const minX = Math.min(...targetCrates.map((c) => c.x));
    const minY = Math.min(...targetCrates.map((c) => c.y));
    const maxX = Math.max(...targetCrates.map((c) => c.x + c.width));
    const maxY = Math.max(...targetCrates.map((c) => c.y + c.height));
    const availW = Math.max(600, window.innerWidth - 320);
    const availH = Math.max(460, window.innerHeight - 135);
    const contentW = Math.max(1, maxX - minX + 80);
    const contentH = Math.max(1, maxY - minY + 80);
    const fitScale = Math.min(1.0, Math.max(0.42, Math.min(availW / contentW, availH / contentH)));
    const offsetX = Math.round((availW - (maxX - minX) * fitScale) / 2 - minX * fitScale);
    const offsetY = Math.round(
      Math.max(20, (availH - (maxY - minY) * fitScale) / 2 - minY * fitScale)
    );
    setTransform({ x: offsetX, y: offsetY, scale: Number(fitScale.toFixed(2)) });
  }, []);

  // Re-fit smoothly whenever display level or crate scope changes
  useEffect(() => {
    fitViewportToCrates(crates);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewLevel, scopeCrateId, wsStatus]);

  const ingestSnapshot = useCallback((snap: BackendGraphSnapshot) => {
    setWorkspaceName(snap.workspace_name);
    setWorkspaceRoot(snap.workspace_root);
    setRawNodes(snap.nodes);
    setRawEdges(snap.edges);
    setRawDiagnostics(snap.diagnostics);
  }, []);

  const ingestPatch = useCallback(
    (patch: BackendGraphPatch) => {
      setLatencyMs(Math.max(1, patch.latency_ms));
      setRawNodes((prev) => {
        const map = new Map(prev.map((n) => [n.id, n]));
        patch.removed_nodes.forEach((id) => map.delete(id));
        patch.upserted_nodes.forEach((n) => map.set(n.id, n));
        return Array.from(map.values());
      });
      setRawEdges((prev) => {
        const map = new Map(prev.map((e) => [e.id, e]));
        patch.removed_edges.forEach((id) => map.delete(id));
        patch.upserted_edges.forEach((e) => map.set(e.id, e));
        return Array.from(map.values());
      });
      setRawDiagnostics(patch.diagnostics);

      const errorCount = patch.diagnostics.filter((d) => d.severity === 'error').length;
      addToast(
        `WebSocket GraphPatch (${patch.latency_ms}ms)`,
        `增量更新：+${patch.upserted_nodes.length} / -${patch.removed_nodes.length} 节点，当前 ${errorCount} 条违规告警。`,
        errorCount > 0 ? 'error' : 'success'
      );
    },
    [addToast]
  );

  // Connect to live Rust backend (/api/snapshot + /ws), fallback to DEMO_SNAPSHOT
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
        if (alive) setWsStatus('demo');
      }
    };

    connect();
    return () => {
      alive = false;
      if (ws) ws.close();
    };
  }, [ingestSnapshot, ingestPatch]);

  const handleChangeViewLevel = useCallback((level: ViewLevel) => {
    cratePositionsRef.current.clear();
    setDragOverrides({});
    setSelectedNodeId(null);
    setActiveDiagId(null);
    setCollapsedCrates({});
    if (level === 'overview') {
      setScopeCrateId(null);
    }
    setViewLevel(level);
  }, []);

  const handleChangeScopeCrate = useCallback((crateId: string | null) => {
    cratePositionsRef.current.clear();
    setDragOverrides({});
    setSelectedNodeId(null);
    setActiveDiagId(null);
    setScopeCrateId(crateId);
  }, []);

  const handleDrillDownCrate = useCallback((crateId: string) => {
    cratePositionsRef.current.clear();
    setDragOverrides({});
    setSelectedNodeId(null);
    setActiveDiagId(null);
    setScopeCrateId(crateId);
    setViewLevel('modules');
  }, []);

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

  // Canvas drag & pan handlers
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
      const nx = Math.round(origX + dx);
      const ny = Math.round(origY + dy);
      cratePositionsRef.current.set(id, { x: nx, y: ny });
      setDragOverrides((prev) => ({ ...prev, [id]: { x: nx, y: ny } }));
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

  // Metrics & Focus Mode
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

  // Simulate AI GraphPatch on raw backend graph (works seamlessly across all 3 display levels!)
  const handleSimulateAiPatch = () => {
    const nextPatch = patchCount + 1;
    setPatchCount(nextPatch);
    const simulatedLatency = Math.floor(18 + Math.random() * 24);
    setLatencyMs(simulatedLatency);

    const newNodeId = 'arch_core::ai_ctx::AiContextBuilder';
    const newModId = 'arch_core::ai_ctx';
    const infraTarget =
      rawNodes.find(
        (n) => n.crate_id === 'arch-parser' && typeof n.kind === 'object' && 'Struct' in n.kind
      ) || rawNodes.find((n) => n.crate_id === 'arch-parser');
    const coreTarget =
      rawNodes.find((n) => n.label === 'CodeGraph') ||
      rawNodes.find((n) => n.crate_id === 'arch-core' && n.kind !== 'Module');

    if (!infraTarget || !coreTarget) return;

    if (nextPatch % 2 === 1) {
      const addedNodes: BackendGraphNode[] = [
        {
          id: newModId,
          label: 'ai_ctx',
          parent_id: 'arch-core',
          crate_id: 'arch-core',
          kind: 'Module',
          location: { file: 'crates/arch-core/src/ai_ctx.rs', line: 1, col: 1 },
          metrics: { loc: 168, fan_in: 0, fan_out: 2, mutex_count: 2, unsafe_count: 0 },
          diff_status: 'Added',
        },
        {
          id: newNodeId,
          label: 'AiContextBuilder',
          parent_id: newModId,
          crate_id: 'arch-core',
          kind: { Struct: { visibility: 'Pub' } },
          location: { file: 'crates/arch-core/src/ai_ctx.rs', line: 11, col: 1 },
          metrics: { loc: 168, fan_in: 0, fan_out: 2, mutex_count: 2, unsafe_count: 0 },
          diff_status: 'Added',
        },
      ];
      const addedEdges: BackendGraphEdge[] = [
        {
          id: 'e-ai-1',
          source: newNodeId,
          target: coreTarget.id,
          kind: 'ComposesField',
          diff_status: 'Added',
          violation: null,
        },
        {
          id: 'e-ai-violation',
          source: newNodeId,
          target: infraTarget.id,
          kind: 'Imports',
          diff_status: 'Added',
          violation: 'ArchRuleViolation',
        },
      ];
      const addedDiag: BackendDiagnostic = {
        id: 'diag-ai-1',
        rule: 'ArchRuleViolation',
        severity: 'error',
        title: `AI 新增跨层依赖: AiContextBuilder -> ${infraTarget.label}`,
        message: 'GraphPatch 拦截：arch-core (Domain) 禁止直接访问 arch-parser (Infra)！',
        nodes: [newNodeId, newModId, infraTarget.id],
        edges: ['e-ai-violation'],
      };

      setRawNodes((prev) => [...prev.filter((n) => n.id !== newNodeId && n.id !== newModId), ...addedNodes]);
      setRawEdges((prev) => [
        ...prev.filter((e) => e.id !== 'e-ai-1' && e.id !== 'e-ai-violation'),
        ...addedEdges,
      ]);
      setRawDiagnostics((prev) => [addedDiag, ...prev.filter((d) => d.id !== 'diag-ai-1')]);
      setShowAiDiff(true);
      setShowViolations(true);
      addToast(
        `WebSocket GraphPatch (${simulatedLatency}ms)`,
        '检测到 AI 新增 AiContextBuilder，并触发 1 条分层越界告警！',
        'error'
      );
    } else {
      setRawEdges((prev) => prev.filter((e) => e.id !== 'e-ai-violation'));
      setRawDiagnostics((prev) => prev.filter((d) => d.id !== 'diag-ai-1'));
      addToast(
        `WebSocket GraphPatch (${simulatedLatency}ms)`,
        'AI 已移除 AiContextBuilder 越界依赖，架构恢复合规。',
        'success'
      );
    }
  };

  const handleReset = () => {
    cratePositionsRef.current.clear();
    setDragOverrides({});
    setPatchCount(0);
    setSelectedNodeId(null);
    setActiveDiagId(null);
    setCollapsedCrates({});
    setScopeCrateId(null);
    setEdgeKindFilter(DEFAULT_EDGE_FILTER);

    if (wsStatus === 'connected') {
      fetch('/api/snapshot')
        .then((r) => (r.ok ? r.json() : null))
        .then((snap) => {
          if (snap) ingestSnapshot(snap);
        })
        .catch(() => {});
    } else {
      ingestSnapshot(DEMO_SNAPSHOT);
    }
    fitViewportToCrates(crates);
    addToast('工作区已重置', '已恢复最新图谱快照与默认分层布局。', 'info');
  };

  // Sidebar tree reflects all non-Crate symbols for current view level (or types in overview)
  const sidebarNodes = useMemo(() => {
    if (viewLevel !== 'overview') return nodes;
    return layoutByViewLevel(rawNodes, rawEdges, rawDiagnostics, {
      viewLevel: 'types',
      scopeCrateId: null,
      edgeKindFilter: DEFAULT_EDGE_FILTER,
    }).nodes;
  }, [viewLevel, nodes, rawNodes, rawEdges, rawDiagnostics]);

  const filteredNodesByCrate = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const grouped: Record<string, NodeView[]> = {};
    crates.forEach((c) => {
      grouped[c.id] = sidebarNodes.filter(
        (n) =>
          n.crateId === c.id &&
          (!q ||
            n.label.toLowerCase().includes(q) ||
            n.id.toLowerCase().includes(q) ||
            c.label.toLowerCase().includes(q))
      );
    });
    return grouped;
  }, [crates, sidebarNodes, searchQuery]);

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

      {/* 2. Display Level Hierarchy & Scope / Relation Filters */}
      <ViewControlBar
        viewLevel={viewLevel}
        scopeCrateId={scopeCrateId}
        allCrateIds={allCrateIds}
        edgeKindFilter={edgeKindFilter}
        visibleCrateCount={crates.length}
        visibleNodeCount={nodes.length}
        visibleEdgeCount={edges.length}
        onChangeViewLevel={handleChangeViewLevel}
        onChangeScopeCrate={handleChangeScopeCrate}
        onToggleEdgeKind={(kind) =>
          setEdgeKindFilter((prev) => ({ ...prev, [kind]: !prev[kind] }))
        }
      />

      {/* 3. Main 3-Column Layout */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <LeftSidebar
          crates={crates}
          nodes={sidebarNodes}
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
            if (viewLevel === 'overview') {
              setViewLevel('types');
            }
            setSelectedNodeId(node.id);
            setActiveDiagId(null);
            if (collapsedCrates[node.crateId]) {
              setCollapsedCrates((p) => ({ ...p, [node.crateId]: false }));
            }
          }}
          onSelectDiagnostic={(diag: DiagnosticView) => {
            if (viewLevel === 'overview') {
              setViewLevel('modules');
            }
            setActiveDiagId((curr) => (curr === diag.id ? null : diag.id));
            setSelectedNodeId(null);
            setShowViolations(true);
          }}
        />

        <GraphCanvas
          viewLevel={viewLevel}
          crates={crates}
          nodes={nodes}
          edges={edges}
          edgeStyle={edgeStyle}
          showAiDiff={showAiDiff}
          showViolations={showViolations}
          showHeatmap={showHeatmap}
          collapsedCrates={collapsedCrates}
          selectedNodeId={selectedNodeId}
          selectedNodeLabel={selectedNode?.label}
          focusSet={focusSet}
          transform={transform}
          isPanning={isPanning}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onWheel={handleWheel}
          onClearSelection={() => {
            setSelectedNodeId(null);
            setActiveDiagId(null);
          }}
          onCrateDragStart={handleCrateDragStart}
          onToggleCollapseCrate={(crateId) =>
            setCollapsedCrates((prev) => ({ ...prev, [crateId]: !prev[crateId] }))
          }
          onDrillDownCrate={handleDrillDownCrate}
          onSelectNode={(id) => {
            setSelectedNodeId(id);
            setActiveDiagId(null);
          }}
          onZoomChange={(delta) =>
            setTransform((p) => ({
              ...p,
              scale: Math.min(1.6, Math.max(0.4, Number((p.scale + delta).toFixed(2)))),
            }))
          }
          onFitView={() => fitViewportToCrates(crates)}
        />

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
        viewLevel={viewLevel}
        crates={crates}
        nodes={sidebarNodes}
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
