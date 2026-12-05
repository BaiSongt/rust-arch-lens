import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExportModal } from './components/ExportModal';
import { GraphCanvas } from './components/GraphCanvas';
import { HeaderBar } from './components/HeaderBar';
import { InspectorPanel } from './components/InspectorPanel';
import { LeftSidebar } from './components/LeftSidebar';
import { ViewControlBar } from './components/ViewControlBar';
import { DEMO_SNAPSHOT } from './demoData';
import { I18N, type Lang, type Theme } from './i18n';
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

function loadInitialLang(): Lang {
  try {
    const saved = localStorage.getItem('arch-lens-lang');
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {
    // ignore storage errors
  }
  return 'zh';
}

function loadInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem('arch-lens-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

export default function App() {
  // Language & Theme
  const [lang, setLang] = useState<Lang>(loadInitialLang);
  const [theme, setTheme] = useState<Theme>(loadInitialTheme);
  const t = I18N[lang];
  const isDark = theme === 'dark';

  useEffect(() => {
    try {
      localStorage.setItem('arch-lens-lang', lang);
    } catch {}
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem('arch-lens-theme', theme);
    } catch {}
  }, [theme]);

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
  const [latencyMs, setLatencyMs] = useState(24);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const addToast = useCallback(
    (title: string, message: string, variant: ToastItem['variant'] = 'info') => {
      const id = `${Date.now()}-${Math.random()}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, message, variant }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id));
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
    const fitScale = Math.min(1.0, Math.max(0.35, Math.min(availW / contentW, availH / contentH)));
    const offsetX = Math.round((availW - (maxX - minX) * fitScale) / 2 - minX * fitScale);
    const offsetY = Math.round(
      Math.max(20, (availH - (maxY - minY) * fitScale) / 2 - minY * fitScale)
    );
    setTransform({ x: offsetX, y: offsetY, scale: Number(fitScale.toFixed(2)) });
  }, []);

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
        t.toastPatchTitle(patch.latency_ms),
        t.toastPatchMsg(patch.upserted_nodes.length, patch.removed_nodes.length, errorCount),
        errorCount > 0 ? 'error' : 'success'
      );
    },
    [addToast, t]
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
      addToast(t.toastCopiedTitle, t.toastCopiedMsg, 'success');
    },
    [addToast, t]
  );

  // Canvas drag, pan & smooth cursor-centered mouse wheel zoom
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

  const handleWheelZoom = useCallback((cursorX: number, cursorY: number, deltaY: number) => {
    setTransform((prev) => {
      const factor = deltaY < 0 ? 1.1 : 0.9;
      const nextScale = Math.min(2.0, Math.max(0.3, Number((prev.scale * factor).toFixed(3))));
      if (nextScale === prev.scale) return prev;
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: Math.round(cursorX - (cursorX - prev.x) * ratio),
        y: Math.round(cursorY - (cursorY - prev.y) * ratio),
      };
    });
  }, []);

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

  const handleReset = () => {
    cratePositionsRef.current.clear();
    setDragOverrides({});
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
    addToast(t.toastResetTitle, t.toastResetMsg, 'info');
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
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden select-none transition-colors ${
        isDark
          ? 'bg-slate-950 text-slate-100'
          : 'theme-light bg-slate-50 text-slate-900'
      }`}
    >
      {/* 1. Top Header Bar */}
      <HeaderBar
        workspaceName={workspaceName}
        wsStatus={wsStatus}
        latencyMs={latencyMs}
        edgeStyle={edgeStyle}
        showAiDiff={showAiDiff}
        showViolations={showViolations}
        showHeatmap={showHeatmap}
        lang={lang}
        theme={theme}
        t={t}
        onChangeEdgeStyle={setEdgeStyle}
        onToggleAiDiff={() => setShowAiDiff((v) => !v)}
        onToggleViolations={() => setShowViolations((v) => !v)}
        onToggleHeatmap={() => setShowHeatmap((v) => !v)}
        onToggleLang={() => setLang((prev) => (prev === 'zh' ? 'en' : 'zh'))}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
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
        theme={theme}
        t={t}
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
          theme={theme}
          t={t}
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
          theme={theme}
          t={t}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onWheelZoom={handleWheelZoom}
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
              scale: Math.min(2.0, Math.max(0.3, Number((p.scale + delta).toFixed(2)))),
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
            theme={theme}
            t={t}
            onChangeTab={setInspectorTab}
            onSelectNodeId={(id) => setSelectedNodeId(id)}
            onClose={() => setSelectedNodeId(null)}
            onCopy={handleCopy}
            onOpenVsCode={(url) => {
              addToast(t.toastVsCodeTitle, url, 'info');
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
        theme={theme}
        t={t}
        onClose={() => setExportModalOpen(false)}
        onCopy={handleCopy}
      />

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto px-3.5 py-2.5 rounded-lg border shadow-2xl backdrop-blur text-xs ${
              toast.variant === 'error'
                ? isDark
                  ? 'bg-rose-950/90 border-rose-500/60 text-rose-100'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
                : toast.variant === 'success'
                ? isDark
                  ? 'bg-emerald-950/90 border-emerald-500/60 text-emerald-100'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : isDark
                ? 'bg-slate-900/95 border-slate-700 text-slate-100'
                : 'bg-white border-slate-300 text-slate-900'
            }`}
          >
            <div className="font-mono font-semibold mb-0.5">{toast.title}</div>
            <div className="opacity-85 leading-snug">{toast.message}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
