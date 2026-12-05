import { NODE_HEIGHT, NODE_WIDTH } from './edgePaths';
import type {
  BackendDiagnostic,
  BackendGraphEdge,
  BackendGraphNode,
  BackendGraphSnapshot,
  BackendNodeKind,
  CrateView,
  DiagnosticView,
  EdgeView,
  NodeKindName,
  NodeView,
} from './types';

const LAYER_RANK: Record<string, number> = {
  App: 0,
  Interface: 1,
  Domain: 2,
  Infra: 3,
  Module: 4,
};

function parseKind(kind: BackendNodeKind): {
  isCrate: boolean;
  kindName: NodeKindName;
  visibility: string;
  version: string;
  layer: string;
} {
  if (kind === 'Module') {
    return { isCrate: false, kindName: 'Module', visibility: 'pub(crate)', version: '0.1.0', layer: 'Module' };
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

/**
 * Converts a backend GraphSnapshot (or updated raw arrays) into layered CrateView[],
 * NodeView[], EdgeView[], and DiagnosticView[] while preserving existing dragged crate positions.
 */
export function layoutBackendGraph(
  rawNodes: BackendGraphNode[],
  rawEdges: BackendGraphEdge[],
  rawDiagnostics: BackendDiagnostic[],
  existingCratePos?: Map<string, { x: number; y: number }>,
  showModules = false
): {
  crates: CrateView[];
  nodes: NodeView[];
  edges: EdgeView[];
  diagnostics: DiagnosticView[];
} {
  const crateNodes = rawNodes.filter((n) => typeof n.kind === 'object' && 'Crate' in n.kind);
  const entityNodes = rawNodes.filter((n) => {
    if (typeof n.kind === 'object' && 'Crate' in n.kind) return false;
    if (!showModules && n.kind === 'Module') {
      // Keep module nodes only if the crate has no Struct/Enum/Trait items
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

  // Group entities by crate
  const byCrate = new Map<string, BackendGraphNode[]>();
  for (const c of crateNodes) {
    byCrate.set(c.id, []);
  }
  for (const n of entityNodes) {
    const list = byCrate.get(n.crate_id) ?? [];
    list.push(n);
    byCrate.set(n.crate_id, list);
  }

  // Group crates by architectural layer for clean top-down layered arrangement
  const cratesByRank = new Map<number, BackendGraphNode[]>();
  for (const c of crateNodes) {
    const info = parseKind(c.kind);
    const rank = LAYER_RANK[info.layer] ?? 4;
    const list = cratesByRank.get(rank) ?? [];
    list.push(c);
    cratesByRank.set(rank, list);
  }

  const sortedRanks = Array.from(cratesByRank.keys()).sort((a, b) => a - b);
  const crates: CrateView[] = [];
  const nodes: NodeView[] = [];

  const GAP_X = 48;
  const GAP_Y = 56;
  const PAD_X = 20;
  const HEADER_H = 56;
  const CELL_GAP_X = 18;
  const CELL_GAP_Y = 16;

  let currentY = 40;

  for (const rank of sortedRanks) {
    const rowCrates = (cratesByRank.get(rank) ?? []).sort((a, b) => a.id.localeCompare(b.id));
    let rowMaxHeight = 0;

    // Precompute box sizes
    const sized = rowCrates.map((c) => {
      const members = (byCrate.get(c.id) ?? []).sort((a, b) => a.label.localeCompare(b.label));
      const cols = members.length <= 2 ? Math.max(1, members.length) : members.length <= 6 ? 2 : 3;
      const rows = Math.max(1, Math.ceil(members.length / cols));
      const width = Math.max(260, PAD_X * 2 + cols * NODE_WIDTH + (cols - 1) * CELL_GAP_X);
      const height = HEADER_H + rows * NODE_HEIGHT + (rows - 1) * CELL_GAP_Y + 22;
      rowMaxHeight = Math.max(rowMaxHeight, height);
      return { c, members, cols, width, height };
    });

    const totalRowWidth =
      sized.reduce((acc, s) => acc + s.width, 0) + Math.max(0, sized.length - 1) * GAP_X;
    let cursorX = Math.max(40, Math.round((1160 - totalRowWidth) / 2));

    for (const item of sized) {
      const info = parseKind(item.c.kind);
      const preserved = existingCratePos?.get(item.c.id);
      const cx = preserved ? preserved.x : cursorX;
      const cy = preserved ? preserved.y : currentY;

      crates.push({
        id: item.c.id,
        label: item.c.label,
        version: info.version,
        layer: info.layer,
        x: cx,
        y: cy,
        width: item.width,
        height: item.height,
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

  const visibleNodeIds = new Set(nodes.map((n) => n.id));
  const edges: EdgeView[] = rawEdges
    .filter((e) => e.kind !== 'ModDecl' && visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target))
    .map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      kind: mapEdgeKind(e.kind),
      isAiAdded: e.diff_status === 'Added' || e.diff_status === 'Modified',
      violation: e.violation ?? undefined,
    }));

  return {
    crates,
    nodes,
    edges,
    diagnostics: mapDiagnostics(rawDiagnostics),
  };
}

export function applySnapshotToLayout(
  snapshot: BackendGraphSnapshot,
  existingCratePos?: Map<string, { x: number; y: number }>,
  showModules = false
) {
  return layoutBackendGraph(
    snapshot.nodes,
    snapshot.edges,
    snapshot.diagnostics,
    existingCratePos,
    showModules
  );
}
