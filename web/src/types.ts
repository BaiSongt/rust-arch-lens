export type NodeKindName = 'Struct' | 'Trait' | 'Enum' | 'Module';
export type EdgeStyle = 'polyline' | 'curve' | 'bezier';
export type ViewLevel = 'overview' | 'modules' | 'types';

export interface EdgeKindFilter {
  Implements: boolean;
  SuperTrait: boolean;
  Composes: boolean;
  Imports: boolean;
}

export interface CrateView {
  id: string;
  label: string;
  version: string;
  layer: string;
  x: number;
  y: number;
  width: number;
  height: number;
  moduleCount: number;
  symbolCount: number;
  totalLoc: number;
  errorCount: number;
  warnCount: number;
  isScopedNeighbor?: boolean;
}

export interface NodeView {
  id: string;
  crateId: string;
  label: string;
  kind: NodeKindName;
  visibility: string;
  file: string;
  absPath?: string;
  line: number;
  col: number;
  rx: number;
  ry: number;
  loc: number;
  mutexCount: number;
  unsafeCount: number;
  isAiAdded: boolean;
  diffStatus: 'Unchanged' | 'Added' | 'Modified';
}

export interface EdgeView {
  id: string;
  source: string;
  target: string;
  kind: string;
  weight?: number;
  isAiAdded?: boolean;
  violation?: string;
}

export interface DiagnosticView {
  id: string;
  severity: 'ERROR' | 'WARN' | 'INFO';
  code: string;
  title: string;
  detail: string;
  nodeIds: string[];
  edgeIds: string[];
}

export interface ToastItem {
  id: string;
  title: string;
  message: string;
  variant: 'info' | 'success' | 'error';
}

// ============================================================================
// Rust Backend Wire Protocol Types (arch-core JSON serialization)
// ============================================================================

export type BackendNodeKind =
  | { Crate: { version: string; layer: string } }
  | 'Module'
  | { Struct: { visibility: string } }
  | { Enum: { visibility: string } }
  | { Trait: { visibility: string } };

export interface BackendGraphNode {
  id: string;
  label: string;
  parent_id: string | null;
  crate_id: string;
  kind: BackendNodeKind;
  location: {
    file: string;
    abs_path?: string | null;
    line: number;
    col: number;
  } | null;
  metrics: {
    loc: number;
    fan_in: number;
    fan_out: number;
    mutex_count: number;
    unsafe_count: number;
  };
  diff_status: 'Unchanged' | 'Added' | 'Modified';
}

export interface BackendGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
  diff_status: 'Unchanged' | 'Added' | 'Modified';
  violation?: string | null;
}

export interface BackendDiagnostic {
  id: string;
  rule: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  message: string;
  nodes: string[];
  edges: string[];
}

export interface BackendGraphSnapshot {
  type: 'GraphSnapshot';
  workspace_name: string;
  workspace_root: string;
  timestamp: number;
  nodes: BackendGraphNode[];
  edges: BackendGraphEdge[];
  diagnostics: BackendDiagnostic[];
  rules_summary: string[];
}

export interface BackendGraphPatch {
  type: 'GraphPatch';
  timestamp: number;
  latency_ms: number;
  removed_nodes: string[];
  upserted_nodes: BackendGraphNode[];
  removed_edges: string[];
  upserted_edges: BackendGraphEdge[];
  diagnostics: BackendDiagnostic[];
}
