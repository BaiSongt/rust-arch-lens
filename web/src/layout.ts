import { NODE_HEIGHT, NODE_WIDTH } from './edgePaths';
import type {
  BackendDiagnostic,
  BackendGraphEdge,
  BackendGraphNode,
  BackendNodeKind,
  CrateView,
  DiagnosticView,
  EdgeKindFilter,
  EdgeView,
  NodeKindName,
  NodeView,
  ViewLevel,
} from './types';

const LAYER_RANK: Record<string, number> = {
  App: 0,
  Interface: 1,
  Domain: 2,
  Infra: 3,
  Module: 4,
};

export interface LayoutOptions {
  viewLevel: ViewLevel;
  scopeCrateId: string | null;
  edgeKindFilter: EdgeKindFilter;
  existingCratePos?: Map<string, { x: number; y: number }>;
}

function parseKind(kind: BackendNodeKind): {
  isCrate: boolean;
  kindName: NodeKindName;
  visibility: string;
  version: string;
  layer: string;
} {
  if (kind === 'Module') {
    return {
      isCrate: false,
      kindName: 'Module',
      visibility: 'pub(crate)',
      version: '0.1.0',
      layer: 'Module',
    };
  }
  if ('Crate' in kind) {
    return {
      isCrate: true,
      kindName: 'Module',
      visibility: 'pub',
      version: kind.Crate.version,
      layer: kind.Crate.layer,
    };
  }
  if ('Struct' in kind) {
    return {
      isCrate: false,
      kindName: 'Struct',
      visibility: formatVisibility(kind.Struct.visibility),
      version: '',
      layer: '',
    };
  }
  if ('Enum' in kind) {
    return {
      isCrate: false,
      kindName: 'Enum',
      visibility: formatVisibility(kind.Enum.visibility),
      version: '',
      layer: '',
    };
  }
  if ('Trait' in kind) {
    return {
      isCrate: false,
      kindName: 'Trait',
      visibility: formatVisibility(kind.Trait.visibility),
      version: '',
      layer: '',
    };
  }
  return { isCrate: false, kindName: 'Module', visibility: 'private', version: '', layer: '' };
}

function formatVisibility(v: string): string {
  switch (v) {
    case 'Pub':
      return 'pub';
    case 'PubCrate':
      return 'pub(crate)';
    case 'PubSuper':
      return 'pub(super)';
    default:
      return 'private';
  }
}

function mapEdgeKind(kind: string): string {
  switch (kind) {
    case 'ImplementsTrait':
      return 'Implements';
    case 'ComposesField':
      return 'Composes';
    case 'SuperTrait':
      return 'SuperTrait';
    case 'CrateDep':
      return 'CrateDep';
    case 'ModDecl':
      return 'ModDecl';
    default:
      return 'Imports';
  }
}

export function mapDiagnostics(diags: BackendDiagnostic[]): DiagnosticView[] {
  return diags.map((d) => ({
    id: d.id,
    severity: d.severity === 'error' ? 'ERROR' : d.severity === 'warning' ? 'WARN' : 'INFO',
    code: d.rule,
    title: d.title,
    detail: d.message,
    nodeIds: d.nodes || [],
    edgeIds: d.edges || [],
  }));
}

function computeCrateStats(
  rawNodes: BackendGraphNode[],
  rawDiagnostics: BackendDiagnostic[]
): Map<
  string,
  { moduleCount: number; symbolCount: number; totalLoc: number; errorCount: number; warnCount: number }
> {
  const stats = new Map<
    string,
    { moduleCount: number; symbolCount: number; totalLoc: number; errorCount: number; warnCount: number }
  >();
  const ensure = (cid: string) => {
    let s = stats.get(cid);
    if (!s) {
      s = { moduleCount: 0, symbolCount: 0, totalLoc: 0, errorCount: 0, warnCount: 0 };
      stats.set(cid, s);
    }
    return s;
  };

  const nodeCrateMap = new Map<string, string>();
  for (const n of rawNodes) {
    nodeCrateMap.set(n.id, n.crate_id);
    const s = ensure(n.crate_id);
    if (n.kind === 'Module') {
      s.moduleCount += 1;
      s.totalLoc += n.metrics.loc;
    } else if (typeof n.kind === 'object' && !('Crate' in n.kind)) {
      s.symbolCount += 1;
    }
  }

  for (const d of rawDiagnostics) {
    const affectedCrates = new Set<string>();
    for (const nid of d.nodes) {
      const cid = nodeCrateMap.get(nid);
      if (cid) affectedCrates.add(cid);
    }
    for (const cid of affectedCrates) {
      const s = ensure(cid);
      if (d.severity === 'error') s.errorCount += 1;
      else if (d.severity === 'warning') s.warnCount += 1;
    }
  }

  return stats;
}

/**
 * Projects raw backend graph data into one of 3 display hierarchy levels:
 * - `overview`: Macro Crate topology & Crate-to-Crate dependencies
 * - `modules`: Local Module architecture inside Crates (with item edges lifted to modules)
 * - `types`: Fine-grained Struct / Enum / Trait relationships with edge kind filters
 */
export function layoutByViewLevel(
  rawNodes: BackendGraphNode[],
  rawEdges: BackendGraphEdge[],
  rawDiagnostics: BackendDiagnostic[],
  options: LayoutOptions
): {
  crates: CrateView[];
  nodes: NodeView[];
  edges: EdgeView[];
  diagnostics: DiagnosticView[];
  allCrateIds: string[];
} {
  const { viewLevel, scopeCrateId, edgeKindFilter, existingCratePos } = options;
  const diagnostics = mapDiagnostics(rawDiagnostics);
  const nodeById = new Map<string, BackendGraphNode>();
  rawNodes.forEach((n) => nodeById.set(n.id, n));

  const crateNodes = rawNodes
    .filter((n) => typeof n.kind === 'object' && 'Crate' in n.kind)
    .sort((a, b) => a.id.localeCompare(b.id));
  const allCrateIds = crateNodes.map((c) => c.id);
  const crateStats = computeCrateStats(rawNodes, rawDiagnostics);

  // ==========================================================================
  // LEVEL 1: 总体架构 (Overview — Macro Crate Topology)
  // ==========================================================================
  if (viewLevel === 'overview') {
    const cratesByRank = new Map<number, BackendGraphNode[]>();
    for (const c of crateNodes) {
      const info = parseKind(c.kind);
      const rank = LAYER_RANK[info.layer] ?? 4;
      const list = cratesByRank.get(rank) ?? [];
      list.push(c);
      cratesByRank.set(rank, list);
    }

    const CARD_W = 264;
    const CARD_H = 114;
    const GAP_X = 72;
    const GAP_Y = 84;

    const crates: CrateView[] = [];
    const sortedRanks = Array.from(cratesByRank.keys()).sort((a, b) => a - b);
    let currentY = 48;

    for (const rank of sortedRanks) {
      const row = (cratesByRank.get(rank) ?? []).sort((a, b) => a.id.localeCompare(b.id));
      const rowWidth = row.length * CARD_W + Math.max(0, row.length - 1) * GAP_X;
      let cursorX = Math.max(60, Math.round((1160 - rowWidth) / 2));

      for (const c of row) {
        const info = parseKind(c.kind);
        const st = crateStats.get(c.id) ?? {
          moduleCount: 0,
          symbolCount: 0,
          totalLoc: 0,
          errorCount: 0,
          warnCount: 0,
        };
        const preserved = existingCratePos?.get(c.id);
        crates.push({
          id: c.id,
          label: c.label,
          version: info.version,
          layer: info.layer,
          x: preserved ? preserved.x : cursorX,
          y: preserved ? preserved.y : currentY,
          width: CARD_W,
          height: CARD_H,
          ...st,
        });
        cursorX += CARD_W + GAP_X;
      }
      currentY += CARD_H + GAP_Y;
    }

    // Aggregate crate-to-crate edges (CrateDep + lifted cross-crate violation/diff counts)
    const aggMap = new Map<
      string,
      { source: string; target: string; kind: string; count: number; violation?: string; isAiAdded: boolean }
    >();

    for (const e of rawEdges) {
      if (e.kind === 'ModDecl') continue;
      const srcNode = nodeById.get(e.source);
      const tgtNode = nodeById.get(e.target);
      if (!srcNode || !tgtNode) continue;
      if (srcNode.crate_id === tgtNode.crate_id) continue;

      const key = `${srcNode.crate_id}->${tgtNode.crate_id}`;
      const existing = aggMap.get(key);
      const isDiff = e.diff_status === 'Added' || e.diff_status === 'Modified';
      if (existing) {
        if (e.kind !== 'CrateDep') existing.count += 1;
        if (e.violation) existing.violation = e.violation;
        if (isDiff) existing.isAiAdded = true;
      } else {
        aggMap.set(key, {
          source: srcNode.crate_id,
          target: tgtNode.crate_id,
          kind: e.kind === 'ImplementsTrait' ? 'Implements' : 'CrateDep',
          count: e.kind === 'CrateDep' ? 0 : 1,
          violation: e.violation ?? undefined,
          isAiAdded: isDiff,
        });
      }
    }

    const edges: EdgeView[] = Array.from(aggMap.values()).map((a) => ({
      id: `crate:${a.source}->${a.target}`,
      source: a.source,
      target: a.target,
      kind: a.count > 0 ? `${a.kind} (${a.count})` : a.kind,
      weight: a.count,
      isAiAdded: a.isAiAdded,
      violation: a.violation,
    }));

    return { crates, nodes: [], edges, diagnostics, allCrateIds };
  }

  // ==========================================================================
  // LEVEL 2 (局部架构 - Modules) & LEVEL 3 (类型关系 - Types)
  // ==========================================================================
  const liftToModule = (id: string): string => {
    const n = nodeById.get(id);
    if (!n) return id;
    if (n.kind === 'Module' || (typeof n.kind === 'object' && 'Crate' in n.kind)) {
      return n.id;
    }
    return n.parent_id ?? n.id;
  };

  // Candidate entities for current view level
  const allLevelEntities = rawNodes.filter((n) => {
    if (typeof n.kind === 'object' && 'Crate' in n.kind) return false;
    if (viewLevel === 'modules') {
      return n.kind === 'Module';
    }
    // `types` mode: Struct / Enum / Trait (fallback to Module only if crate has zero types)
    if (n.kind === 'Module') {
      const hasTypes = rawNodes.some(
        (other) =>
          other.crate_id === n.crate_id &&
          typeof other.kind === 'object' &&
          !('Crate' in other.kind)
      );
      return !hasTypes;
    }
    return true;
  });

  const allLevelIds = new Set(allLevelEntities.map((n) => n.id));

  // Build candidate edges (lifting to modules in `modules` view, filtering kinds in `types` view)
  const projectedEdges: EdgeView[] = [];
  const seenEdgeKey = new Set<string>();

  for (const e of rawEdges) {
    if (e.kind === 'ModDecl' || e.kind === 'CrateDep') continue;
    const mappedKind = mapEdgeKind(e.kind);

    if (viewLevel === 'types') {
      const allowed = edgeKindFilter[mappedKind as keyof EdgeKindFilter] ?? true;
      if (!allowed) continue;
    }

    const src = viewLevel === 'modules' ? liftToModule(e.source) : e.source;
    const tgt = viewLevel === 'modules' ? liftToModule(e.target) : e.target;
    if (src === tgt || !allLevelIds.has(src) || !allLevelIds.has(tgt)) continue;

    const dedupeKey = `${src}->${tgt}:${mappedKind}`;
    if (seenEdgeKey.has(dedupeKey)) continue;
    seenEdgeKey.add(dedupeKey);

    projectedEdges.push({
      id: viewLevel === 'modules' ? `mod:${dedupeKey}` : e.id,
      source: src,
      target: tgt,
      kind: mappedKind,
      isAiAdded: e.diff_status === 'Added' || e.diff_status === 'Modified',
      violation: e.violation ?? undefined,
    });
  }

  // Apply Crate Scope Filter (if a specific crate is selected, keep it + directly connected neighbor nodes)
  let visibleEntitySet = new Set<string>(allLevelIds);
  if (scopeCrateId) {
    const scopedIds = new Set<string>();
    for (const n of allLevelEntities) {
      if (n.crate_id === scopeCrateId) scopedIds.add(n.id);
    }
    for (const e of projectedEdges) {
      if (scopedIds.has(e.source) || scopedIds.has(e.target)) {
        scopedIds.add(e.source);
        scopedIds.add(e.target);
      }
    }
    visibleEntitySet = scopedIds;
  }

  const visibleEntities = allLevelEntities.filter((n) => visibleEntitySet.has(n.id));
  const visibleEdges = projectedEdges.filter(
    (e) => visibleEntitySet.has(e.source) && visibleEntitySet.has(e.target)
  );

  // Group visible entities by crate
  const byCrate = new Map<string, BackendGraphNode[]>();
  for (const n of visibleEntities) {
    const list = byCrate.get(n.crate_id) ?? [];
    list.push(n);
    byCrate.set(n.crate_id, list);
  }

  const activeCrates = crateNodes.filter(
    (c) => !scopeCrateId || c.id === scopeCrateId || (byCrate.get(c.id)?.length ?? 0) > 0
  );

  const cratesByRank = new Map<number, BackendGraphNode[]>();
  for (const c of activeCrates) {
    const info = parseKind(c.kind);
    const rank = LAYER_RANK[info.layer] ?? 4;
    const list = cratesByRank.get(rank) ?? [];
    list.push(c);
    cratesByRank.set(rank, list);
  }

  const sortedRanks = Array.from(cratesByRank.keys()).sort((a, b) => a - b);
  const crates: CrateView[] = [];
  const nodes: NodeView[] = [];

  const GAP_X = 52;
  const GAP_Y = 60;
  const PAD_X = 20;
  const HEADER_H = 56;
  const CELL_GAP_X = 18;
  const CELL_GAP_Y = 16;

  let currentY = 40;

  for (const rank of sortedRanks) {
    const rowCrates = (cratesByRank.get(rank) ?? []).sort((a, b) => a.id.localeCompare(b.id));
    let rowMaxHeight = 0;

    const sized = rowCrates.map((c) => {
      const members = (byCrate.get(c.id) ?? []).sort((a, b) => a.label.localeCompare(b.label));
      const cols =
        members.length <= 2
          ? Math.max(1, members.length)
          : members.length <= 6
          ? 2
          : members.length <= 12
          ? 3
          : members.length <= 20
          ? 4
          : 5;
      const rows = Math.max(1, Math.ceil(members.length / cols));
      const width = Math.max(260, PAD_X * 2 + cols * NODE_WIDTH + (cols - 1) * CELL_GAP_X);
      const height = HEADER_H + rows * NODE_HEIGHT + (rows - 1) * CELL_GAP_Y + 22;
      rowMaxHeight = Math.max(rowMaxHeight, height);
      return { c, members, cols, width, height };
    });

    const totalRowWidth =
      sized.reduce((acc, s) => acc + s.width, 0) + Math.max(0, sized.length - 1) * GAP_X;
    let cursorX = Math.max(40, Math.round((1280 - totalRowWidth) / 2));

    for (const item of sized) {
      const info = parseKind(item.c.kind);
      const st = crateStats.get(item.c.id) ?? {
        moduleCount: 0,
        symbolCount: 0,
        totalLoc: 0,
        errorCount: 0,
        warnCount: 0,
      };
      const preserved = existingCratePos?.get(item.c.id);
      crates.push({
        id: item.c.id,
        label: item.c.label,
        version: info.version,
        layer: info.layer,
        x: preserved ? preserved.x : cursorX,
        y: preserved ? preserved.y : currentY,
        width: item.width,
        height: item.height,
        ...st,
        isScopedNeighbor: Boolean(scopeCrateId && item.c.id !== scopeCrateId),
      });

      item.members.forEach((m, idx) => {
        const colIdx = idx % item.cols;
        const rowIdx = Math.floor(idx / item.cols);
        const mInfo = parseKind(m.kind);
        nodes.push({
          id: m.id,
          crateId: m.crate_id,
          label: m.label,
          kind: mInfo.kindName,
          visibility: mInfo.visibility,
          file: m.location?.file ?? '',
          absPath: m.location?.abs_path ?? undefined,
          line: m.location?.line ?? 1,
          col: m.location?.col ?? 1,
          rx: PAD_X + colIdx * (NODE_WIDTH + CELL_GAP_X),
          ry: HEADER_H + rowIdx * (NODE_HEIGHT + CELL_GAP_Y),
          loc: m.metrics.loc,
          mutexCount: m.metrics.mutex_count,
          unsafeCount: m.metrics.unsafe_count,
          isAiAdded: m.diff_status === 'Added' || m.diff_status === 'Modified',
          diffStatus: m.diff_status,
        });
      });

      cursorX += item.width + GAP_X;
    }

    currentY += rowMaxHeight + GAP_Y;
  }

  return { crates, nodes, edges: visibleEdges, diagnostics, allCrateIds };
}
