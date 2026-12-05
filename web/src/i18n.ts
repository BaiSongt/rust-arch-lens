export type Lang = 'zh' | 'en';
export type Theme = 'dark' | 'light';

export interface Translations {
  liveWorkspace: string;
  demoModeLabel: string;
  wsConnected: string;
  demoBadge: string;
  edgeStyleTitle: string;
  polyline: string;
  curve: string;
  bezier: string;
  aiDiff: string;
  violations: string;
  heatmap: string;
  exportBtn: string;
  resetTitle: string;
  switchLangTitle: string;
  switchToLight: string;
  switchToDark: string;
  // View Control Bar
  overviewTitle: string;
  modulesTitle: string;
  typesTitle: string;
  scopeLabel: string;
  scopeAll: string;
  depsCount: (n: number) => string;
  edgesCount: (n: number) => string;
  // Left Sidebar
  searchPlaceholder: string;
  workspaceCrates: (n: number) => string;
  symbolsUnit: (n: number) => string;
  gitDiffDotTitle: string;
  guardrailsTitle: string;
  archHealthy: string;
  // Canvas
  diagFocusBanner: string;
  egoFocusBanner: (label: string) => string;
  clearFocus: string;
  largeGraphHint: (n: number) => string;
  drillDown: string;
  drillDownTitle: string;
  externalNeighbor: string;
  expandCrateTitle: string;
  collapseCrateTitle: string;
  expandLabel: (n: number) => string;
  collapseLabel: string;
  lockUnsafeWarnTitle: string;
  mutexCountTitle: string;
  zoomOut: string;
  zoomIn: string;
  fitView: string;
  legendTrait: string;
  legendComposes: string;
  legendDiff: string;
  legendViolation: string;
  // Inspector
  openInVsCode: string;
  tabDeps: string;
  tabMcp: string;
  incomingTitle: (n: number) => string;
  outgoingTitle: (n: number) => string;
  noIncoming: string;
  noOutgoing: string;
  copiedToClipboard: string;
  copyMcpContext: string;
  // Export Modal
  exportModalTitle: string;
  downloadFile: (ext: string) => string;
  copiedShort: string;
  copySource: string;
  // Toasts
  toastCopiedTitle: string;
  toastCopiedMsg: string;
  toastResetTitle: string;
  toastResetMsg: string;
  toastVsCodeTitle: string;
  toastPatchTitle: (ms: number) => string;
  toastPatchMsg: (up: number, rm: number, errs: number) => string;
}

const ZH: Translations = {
  liveWorkspace: '实时工作区',
  demoModeLabel: '交互演示模式',
  wsConnected: 'WS 已连接',
  demoBadge: '演示模式',
  edgeStyleTitle: '切换架构图连线风格',
  polyline: '折线',
  curve: '曲线',
  bezier: '贝塞尔',
  aiDiff: '变更 Diff',
  violations: '违规红线',
  heatmap: '复杂度热度',
  exportBtn: '导出图表',
  resetTitle: '重置画布与数据',
  switchLangTitle: '切换语言 (中/EN)',
  switchToLight: '切换为浅色主题',
  switchToDark: '切换为暗色主题',
  overviewTitle: '总体架构',
  modulesTitle: '局部架构',
  typesTitle: '类型关系',
  scopeLabel: '范围:',
  scopeAll: '全部',
  depsCount: (n) => `${n} 条依赖`,
  edgesCount: (n) => `${n} 条边`,
  searchPlaceholder: '搜索 Crate / Struct / Trait...',
  workspaceCrates: (n) => `Workspace Crates (${n})`,
  symbolsUnit: (n) => `${n} 符号`,
  gitDiffDotTitle: 'Git / AI 新增变更',
  guardrailsTitle: '防跑偏诊断 (Guardrails)',
  archHealthy: '架构健康：未检测到循环依赖、分层违规或 Rust 异味',
  diagFocusBanner: '诊断高亮模式：已聚焦违规链路',
  egoFocusBanner: (label) => `焦点模式 (Ego-Graph)：已高亮 ${label} 的 1-hop 上下游`,
  clearFocus: '清除焦点',
  largeGraphHint: (n) =>
    `当前展开 ${n} 个节点，建议切换至「总体架构 / 局部架构」或点击节点开启焦点模式。`,
  drillDown: '下钻',
  drillDownTitle: '下钻查看局部模块架构',
  externalNeighbor: '外部关联',
  expandCrateTitle: '展开 Crate 内部节点',
  collapseCrateTitle: '折叠为模块节点',
  expandLabel: (n) => `展开 (${n})`,
  collapseLabel: '折叠',
  lockUnsafeWarnTitle: '存在并发锁或 unsafe 告警',
  mutexCountTitle: 'Arc<Mutex/RwLock> 数量',
  zoomOut: '缩小',
  zoomIn: '放大',
  fitView: '适应画布',
  legendTrait: 'Trait 实现',
  legendComposes: '字段组合',
  legendDiff: 'AI / Git 变更',
  legendViolation: '违规 / 环',
  openInVsCode: '在 VS Code 中打开',
  tabDeps: '依赖关系',
  tabMcp: 'MCP 上下文预览',
  incomingTitle: (n) => `被谁依赖 (Incoming · ${n})`,
  outgoingTitle: (n) => `依赖外部 (Outgoing · ${n})`,
  noIncoming: '无上游依赖',
  noOutgoing: '无外部依赖',
  copiedToClipboard: '已复制到剪贴板',
  copyMcpContext: '复制 AI 上下文摘要',
  exportModalTitle: '导出架构图源码',
  downloadFile: (ext) => `下载 .${ext}`,
  copiedShort: '已复制',
  copySource: '复制源码',
  toastCopiedTitle: '已复制',
  toastCopiedMsg: '内容已复制到剪贴板。',
  toastResetTitle: '工作区已重置',
  toastResetMsg: '已恢复最新图谱快照与默认分层布局。',
  toastVsCodeTitle: '唤起本地 VS Code',
  toastPatchTitle: (ms) => `WebSocket 增量更新 (${ms}ms)`,
  toastPatchMsg: (up, rm, errs) =>
    `增量补丁：+${up} / -${rm} 节点，当前 ${errs} 条违规告警。`,
};

const EN: Translations = {
  liveWorkspace: 'Live Workspace',
  demoModeLabel: 'Interactive Demo',
  wsConnected: 'WS Connected',
  demoBadge: 'Demo Mode',
  edgeStyleTitle: 'Switch edge routing style',
  polyline: 'Polyline',
  curve: 'Curve',
  bezier: 'Bezier',
  aiDiff: 'Git / AI Diff',
  violations: 'Violations',
  heatmap: 'Heatmap',
  exportBtn: 'Export',
  resetTitle: 'Reset canvas & reload snapshot',
  switchLangTitle: 'Switch language (EN/中文)',
  switchToLight: 'Switch to Light theme',
  switchToDark: 'Switch to Dark theme',
  overviewTitle: 'Overview',
  modulesTitle: 'Local Modules',
  typesTitle: 'Type Relations',
  scopeLabel: 'Scope:',
  scopeAll: 'All',
  depsCount: (n) => `${n} deps`,
  edgesCount: (n) => `${n} edges`,
  searchPlaceholder: 'Search Crate / Struct / Trait...',
  workspaceCrates: (n) => `Workspace Crates (${n})`,
  symbolsUnit: (n) => `${n} symbols`,
  gitDiffDotTitle: 'Git / AI change',
  guardrailsTitle: 'Guardrails',
  archHealthy: 'Architecture healthy: 0 cycles, 0 layer violations, 0 Rust smells',
  diagFocusBanner: 'Diagnostic Highlight: focused on offending dependency chain',
  egoFocusBanner: (label) => `Focus Mode (Ego-Graph): 1-hop neighborhood of ${label}`,
  clearFocus: 'Clear Focus',
  largeGraphHint: (n) =>
    `${n} nodes visible — switch to Overview / Local Modules or click a node to focus.`,
  drillDown: 'Drill',
  drillDownTitle: 'Drill down into local module architecture',
  externalNeighbor: 'External',
  expandCrateTitle: 'Expand crate nodes',
  collapseCrateTitle: 'Collapse crate',
  expandLabel: (n) => `Expand (${n})`,
  collapseLabel: 'Collapse',
  lockUnsafeWarnTitle: 'Lock proliferation or unsafe warning',
  mutexCountTitle: 'Arc<Mutex/RwLock> count',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  fitView: 'Fit to view',
  legendTrait: 'Trait Impl',
  legendComposes: 'Composes',
  legendDiff: 'AI / Git Diff',
  legendViolation: 'Violation / Cycle',
  openInVsCode: 'Open in VS Code',
  tabDeps: 'Dependencies',
  tabMcp: 'MCP Preview',
  incomingTitle: (n) => `Incoming (${n})`,
  outgoingTitle: (n) => `Outgoing (${n})`,
  noIncoming: 'No incoming dependencies',
  noOutgoing: 'No outgoing dependencies',
  copiedToClipboard: 'Copied to clipboard',
  copyMcpContext: 'Copy AI Context Summary',
  exportModalTitle: 'Export Architecture Diagram',
  downloadFile: (ext) => `Download .${ext}`,
  copiedShort: 'Copied',
  copySource: 'Copy Source',
  toastCopiedTitle: 'Copied',
  toastCopiedMsg: 'Copied content to clipboard.',
  toastResetTitle: 'Workspace Reset',
  toastResetMsg: 'Restored latest graph snapshot and default layered layout.',
  toastVsCodeTitle: 'Opening in VS Code',
  toastPatchTitle: (ms) => `WebSocket GraphPatch (${ms}ms)`,
  toastPatchMsg: (up, rm, errs) =>
    `Incremental update: +${up} / -${rm} nodes, ${errs} active violation(s).`,
};

export const I18N: Record<Lang, Translations> = { zh: ZH, en: EN };
