'use client';

import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import '@xyflow/react/dist/style.css';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  useReactFlow,
  MarkerType,
  Node,
  Edge,
  NodeChange,
  EdgeChange,
  applyNodeChanges,
  applyEdgeChanges,
} from '@xyflow/react';

import type { ArchitectureNode, ArchitectureEdge, FileTreeNode } from '@/types';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EvidenceBadge } from '@/components/ui/EvidenceBadge';
import {
  Network,
  Layers,
  ArrowRight,
  ArrowLeft,
  FileCode,
  Maximize2,
  Minimize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Search,
  FolderGit2,
  AlertTriangle,
  X,
  Eye,
  EyeOff,
  Zap,
  PanelRightClose,
  PanelRightOpen,
  Loader2,
  Info,
  CheckCircle2,
  Focus,
} from 'lucide-react';

import {
  buildArchitectureGraphModel,
  computeDagreLayout,
  getFunctionalArea,
  type NormalizedGraphNode,
  type NormalizedGraphEdge,
} from '@/lib/analysis/architecture-graph-model';
import { getGraphCategoryStyle } from '@/lib/analysis/graph-visual-theme';
import {
  ArchitectureNodeComponent,
  type ArchitectureNodeData,
} from '@/components/graph/ArchitectureNodeComponent';
import {
  ArchitectureEdgeComponent,
  type ArchitectureEdgeData,
} from '@/components/graph/ArchitectureEdgeComponent';

export interface ArchitectureGraphProps {
  projectId?: string;
  nodes?: ArchitectureNode[];
  edges?: ArchitectureEdge[];
  dependencyEdges?: any[];
  cycles?: string[][];
  fileTree?: FileTreeNode[];
  selectedNodeId?: string;
  projectName?: string;
  framework?: string;
  externalDependencies?: string[];
  packageUsageMap?: Record<string, string[]>;
  onSelectNode?: (nodeId: string) => void;
  onSelectFile?: (filePath: string) => void;
  onExploreFolder?: (folderPath: string) => void;
  onNavigateToImpact?: (targetPath: string) => void;
  hasProject?: boolean;
  isAnalyzing?: boolean;
  onConnectRepo?: () => void;
}

export interface ImpactOverlayState {
  targetId: string;
  targetPath: string;
  targetName: string;
  blastRating: string;
  directNodeIds: Set<string>;
  transitiveNodeIds: Set<string>;
  directCount: number;
  transitiveCount: number;
  isLoading: boolean;
  error?: string | null;
}

const nodeTypes = {
  architectureNode: ArchitectureNodeComponent,
};

const edgeTypes = {
  architectureEdge: ArchitectureEdgeComponent,
};

function formatHumanPartType(type: string, isEntryPoint: boolean, isExternal?: boolean): string {
  return getGraphCategoryStyle(type, isEntryPoint, isExternal).shortLabel;
}

/**
 * Inner Flow Canvas with interactive React Flow state & controls
 */
function ArchitectureFlowCanvas({
  modelResult,
  activeId,
  focusRequest,
  searchFilter,
  impactOverlay,
  onClearSearch,
  onClearImpact,
  onSelectNode,
  onDrillDown,
  direction,
  showLabels,
}: {
  modelResult: ReturnType<typeof buildArchitectureGraphModel>;
  activeId: string | null;
  focusRequest: { nodeId: string; seq: number } | null;
  searchFilter: string;
  impactOverlay: ImpactOverlayState | null;
  onClearSearch: () => void;
  onClearImpact: () => void;
  onSelectNode: (id: string | null) => void;
  onDrillDown: (path: string) => void;
  direction: 'TB' | 'LR';
  showLabels: boolean;
}) {
  const { fitView, zoomIn, zoomOut } = useReactFlow();
  const [showMobileLegend, setShowMobileLegend] = useState(false);

  // Compute Dagre hierarchical layout
  const { layoutNodes, layoutEdges } = useMemo(() => {
    return computeDagreLayout(modelResult.nodes, modelResult.edges, {
      direction,
    });
  }, [modelResult.nodes, modelResult.edges, direction]);

  // Identify connected nodes & edges when a node is actively selected
  const { outboundTargetIds, inboundSourceIds, connectedEdgeIds } = useMemo(() => {
    const outTargets = new Set<string>();
    const inSources = new Set<string>();
    const connEdges = new Set<string>();

    if (activeId) {
      for (const e of modelResult.edges) {
        if (e.source === activeId) {
          outTargets.add(e.target);
          connEdges.add(e.id);
        }
        if (e.target === activeId) {
          inSources.add(e.source);
          connEdges.add(e.id);
        }
      }
    }

    return {
      outboundTargetIds: outTargets,
      inboundSourceIds: inSources,
      connectedEdgeIds: connEdges,
    };
  }, [activeId, modelResult.edges]);

  // Non-destructive search matches
  const hasActiveSearch = Boolean(searchFilter.trim());
  const searchMatchIds = useMemo(() => {
    if (!hasActiveSearch) return new Set<string>();
    const q = searchFilter.trim().toLowerCase();
    const matches = new Set<string>();
    for (const n of modelResult.nodes) {
      if (
        n.name.toLowerCase().includes(q) ||
        n.path.toLowerCase().includes(q) ||
        n.type.toLowerCase().includes(q) ||
        n.description.toLowerCase().includes(q) ||
        n.relatedFiles?.some((f) => f.toLowerCase().includes(q))
      ) {
        matches.add(n.id);
      }
    }
    return matches;
  }, [hasActiveSearch, searchFilter, modelResult.nodes]);

  const hasImpactOverlay = Boolean(impactOverlay && !impactOverlay.isLoading && !impactOverlay.error);

  // Map into React Flow Node objects with interactive states
  // IMPORTANT: When no node is selected, no search is active, and no impact overlay is active,
  // zero nodes are dimmed so the entire graph reads crisp and clear on initial load.
  const flowNodes: Node[] = useMemo(() => {
    return layoutNodes.map((ln) => {
      const isSelected = ln.id === activeId;
      const isDirectTarget = outboundTargetIds.has(ln.id);
      const isDirectSource = inboundSourceIds.has(ln.id);
      const isConnectedToSelected = isSelected || isDirectTarget || isDirectSource;

      const isSearchMatch = hasActiveSearch && searchMatchIds.has(ln.id);
      const isImpactTarget = Boolean(hasImpactOverlay && impactOverlay?.targetId === ln.id);
      const isImpactDirect = Boolean(hasImpactOverlay && impactOverlay?.directNodeIds.has(ln.id));
      const isImpactTransitive = Boolean(
        hasImpactOverlay && impactOverlay?.transitiveNodeIds.has(ln.id)
      );
      const isImpactRelated = isImpactTarget || isImpactDirect || isImpactTransitive;

      let isDimmed = false;
      if (hasImpactOverlay) {
        isDimmed = !isImpactRelated;
      } else if (hasActiveSearch && activeId) {
        isDimmed = !isConnectedToSelected && !isSearchMatch;
      } else if (hasActiveSearch) {
        isDimmed = searchMatchIds.size > 0 && !isSearchMatch;
      } else if (activeId) {
        isDimmed = !isConnectedToSelected;
      }

      return {
        id: ln.id,
        type: 'architectureNode',
        position: ln.position,
        targetPosition: ln.targetPosition,
        sourcePosition: ln.sourcePosition,
        data: {
          ...ln.data,
          isSelected,
          isDimmed,
          isDirectTarget,
          isDirectSource,
          isImpactTarget,
          isImpactDirect,
          isImpactTransitive,
          isSearchMatch,
          onDrillDown,
        } as ArchitectureNodeData,
      };
    });
  }, [
    layoutNodes,
    activeId,
    outboundTargetIds,
    inboundSourceIds,
    hasActiveSearch,
    searchMatchIds,
    hasImpactOverlay,
    impactOverlay,
    onDrillDown,
  ]);

  // Map into React Flow Edge objects with directional clarity
  const flowEdges: Edge[] = useMemo(() => {
    return layoutEdges.map((le) => {
      const isConnected = connectedEdgeIds.has(le.id);
      const isOutbound = activeId ? le.source === activeId : false;
      const isInbound = activeId ? le.target === activeId : false;

      const edgeDirectImpact = Boolean(
        hasImpactOverlay &&
          ((le.source === impactOverlay?.targetId && impactOverlay?.directNodeIds.has(le.target)) ||
            (le.target === impactOverlay?.targetId && impactOverlay?.directNodeIds.has(le.source)) ||
            (impactOverlay?.directNodeIds.has(le.source) && le.target === impactOverlay?.targetId))
      );
      const edgeTransitiveImpact = Boolean(
        hasImpactOverlay &&
          !edgeDirectImpact &&
          (impactOverlay?.directNodeIds.has(le.source) ||
            impactOverlay?.directNodeIds.has(le.target) ||
            impactOverlay?.transitiveNodeIds.has(le.source) ||
            impactOverlay?.transitiveNodeIds.has(le.target))
      );

      let isDimmed = false;
      if (hasImpactOverlay) {
        isDimmed = !edgeDirectImpact && !edgeTransitiveImpact;
      } else if (hasActiveSearch && !activeId) {
        isDimmed =
          searchMatchIds.size > 0 &&
          !searchMatchIds.has(le.source) &&
          !searchMatchIds.has(le.target);
      } else if (activeId) {
        isDimmed = !isConnected;
      }

      const arrowColor =
        edgeDirectImpact || isInbound
          ? '#D97742'
          : isOutbound
          ? '#34A874'
          : edgeTransitiveImpact
          ? '#D4942A'
          : le.data?.isCycle
          ? '#C94A38'
          : le.data?.isExternal
          ? '#7B8794'
          : '#4C7C62';

      return {
        id: le.id,
        source: le.source,
        target: le.target,
        type: 'architectureEdge',
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16,
          height: 16,
          color: arrowColor,
        },
        data: {
          ...le.data,
          isOutboundFromSelected: isOutbound,
          isInboundToSelected: isInbound,
          isImpactDirect: edgeDirectImpact,
          isImpactTransitive: edgeTransitiveImpact,
          isDimmed,
          showLabelAlways: showLabels,
        } as ArchitectureEdgeData,
      };
    });
  }, [
    layoutEdges,
    connectedEdgeIds,
    activeId,
    showLabels,
    hasActiveSearch,
    searchMatchIds,
    hasImpactOverlay,
    impactOverlay,
  ]);

  const [nodes, setNodes] = useState<Node[]>(flowNodes);
  const [edges, setEdges] = useState<Edge[]>(flowEdges);

  useEffect(() => {
    setNodes(flowNodes);
    setEdges(flowEdges);
  }, [flowNodes, flowEdges]);

  // Controlled fitView: runs ONLY on structural layout/mode/level/direction changes (never on click or search)
  useEffect(() => {
    const timer = setTimeout(() => {
      fitView({
        padding: 0.14,
        maxZoom: 1.35,
        minZoom: 0.35,
        duration: 320,
      });
    }, 50);
    return () => clearTimeout(timer);
  }, [fitView, modelResult.levelTitle, direction, modelResult.depthMode, modelResult.nodes.length]);

  // Focus specific node when user clicks a dependency pill in the Inspector Panel
  useEffect(() => {
    if (!focusRequest?.nodeId) return;
    const timer = setTimeout(() => {
      fitView({
        nodes: [{ id: focusRequest.nodeId }],
        padding: 0.45,
        maxZoom: 1.15,
        duration: 350,
      });
    }, 30);
    return () => clearTimeout(timer);
  }, [focusRequest, fitView]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => setNodes((nds) => applyNodeChanges(changes, nds)),
    []
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => setEdges((eds) => applyEdgeChanges(changes, eds)),
    []
  );

  const onNodeClick = useCallback(
    (_: React.MouseEvent, node: Node) => {
      onSelectNode(node.id);
    },
    [onSelectNode]
  );

  const onPaneClick = useCallback(() => {
    onSelectNode(null);
  }, [onSelectNode]);

  return (
    <div className="w-full h-full relative select-none">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        minZoom={0.2}
        maxZoom={2.2}
        fitView
        fitViewOptions={{ padding: 0.14, maxZoom: 1.35, minZoom: 0.35 }}
        proOptions={{ hideAttribution: true }}
        className="touch-none"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.1} className="opacity-45 dark:opacity-30" />
      </ReactFlow>

      {/* Non-destructive Search Empty State Toast */}
      {hasActiveSearch && searchMatchIds.size === 0 && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-surface/95 dark:bg-[#18221C]/95 border border-border dark:border-[#3A4D41] shadow-md text-xs">
          <Search className="w-3.5 h-3.5 text-text-muted shrink-0" />
          <span className="text-text-secondary dark:text-[#DCE5DF]">
            No parts match <strong className="text-text-primary dark:text-white">&ldquo;{searchFilter}&rdquo;</strong>
          </span>
          <button
            type="button"
            onClick={onClearSearch}
            className="px-2 py-0.5 rounded bg-forest/15 text-forest dark:bg-[#23392C] dark:text-[#6EE7B7] font-medium hover:underline"
          >
            Reset
          </button>
        </div>
      )}

      {/* Inline Impact Blast Radius Banner */}
      {impactOverlay && (
        <div className="absolute top-3 right-3 z-20 max-w-xs sm:max-w-sm rounded-xl bg-surface/95 dark:bg-[#18221C]/95 backdrop-blur-xs border border-copper/50 dark:border-[#FB923C]/50 shadow-md px-3 py-2 text-xs">
          {impactOverlay.isLoading ? (
            <div className="flex items-center gap-2 text-text-secondary dark:text-[#DCE5DF]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-copper dark:text-[#FB923C]" />
              <span>Checking possible impact for {impactOverlay.targetName}…</span>
            </div>
          ) : impactOverlay.error ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-copper dark:text-[#FB923C]">{impactOverlay.error}</span>
              <button
                type="button"
                onClick={onClearImpact}
                className="p-0.5 text-text-muted hover:text-text-primary dark:hover:text-white"
                aria-label="Clear impact overlay"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-semibold text-text-primary dark:text-white">
                  <Zap className="w-3.5 h-3.5 text-copper dark:text-[#FB923C] shrink-0" />
                  <span className="truncate">Possible Impact: {impactOverlay.targetName}</span>
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-copper/15 text-copper dark:bg-[#3A2013] dark:text-[#FDBA74]">
                    {impactOverlay.blastRating}
                  </span>
                </div>
                <div className="text-[11px] text-text-secondary dark:text-[#B5C6BB] mt-0.5">
                  {impactOverlay.directCount} direct connection{impactOverlay.directCount === 1 ? '' : 's'} · {impactOverlay.transitiveCount} indirect connection{impactOverlay.transitiveCount === 1 ? '' : 's'}
                </div>
              </div>
              <button
                type="button"
                onClick={onClearImpact}
                className="p-1 rounded hover:bg-surface-subtle dark:hover:bg-[#233229] text-text-muted hover:text-text-primary dark:hover:text-white shrink-0"
                title="Clear impact highlight"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Embedded Quick Canvas Controls */}
      <div className="absolute bottom-3 left-3 flex items-center gap-1 p-1 bg-surface/95 dark:bg-[#18221C]/95 backdrop-blur-xs border border-border dark:border-[#3A4D41] rounded-lg shadow-sm z-10">
        <button
          type="button"
          onClick={() => fitView({ padding: 0.14, maxZoom: 1.35, minZoom: 0.35, duration: 350 })}
          title="Fit graph in view"
          className="px-2.5 py-1.5 sm:px-2 sm:py-1 min-h-[36px] sm:min-h-0 rounded hover:bg-surface-subtle dark:hover:bg-[#24322A] text-text-secondary dark:text-[#D5DFD8] hover:text-text-primary dark:hover:text-white transition-colors flex items-center gap-1 text-xs sm:text-[11px] font-medium"
        >
          <Focus className="w-3.5 h-3.5" />
          <span>Fit</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onSelectNode(null);
            onClearImpact();
            fitView({ padding: 0.14, maxZoom: 1.35, minZoom: 0.35, duration: 350 });
          }}
          title="Reset zoom, selection, and overlays"
          aria-label="Reset zoom, selection, and overlays"
          className="p-2 sm:p-1.5 min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0 flex items-center justify-center rounded hover:bg-surface-subtle dark:hover:bg-[#24322A] text-text-secondary dark:text-[#D5DFD8] hover:text-text-primary dark:hover:text-white transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-border dark:bg-[#3A4D41]" />
        <button
          type="button"
          onClick={() => zoomIn({ duration: 250 })}
          title="Zoom in"
          aria-label="Zoom in"
          className="p-2 sm:p-1.5 min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0 flex items-center justify-center rounded hover:bg-surface-subtle dark:hover:bg-[#24322A] text-text-secondary dark:text-[#D5DFD8] hover:text-text-primary dark:hover:text-white transition-colors"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomOut({ duration: 250 })}
          title="Zoom out"
          aria-label="Zoom out"
          className="p-2 sm:p-1.5 min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0 flex items-center justify-center rounded hover:bg-surface-subtle dark:hover:bg-[#24322A] text-text-secondary dark:text-[#D5DFD8] hover:text-text-primary dark:hover:text-white transition-colors"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Collapsible Semantic Canvas Legend Overlay */}
      <div className="absolute top-3 left-3 right-3 z-10 flex flex-col items-start gap-1.5 pointer-events-none">
        <button
          type="button"
          onClick={() => setShowMobileLegend((prev) => !prev)}
          aria-expanded={showMobileLegend}
          title={showMobileLegend ? 'Hide legend' : 'Show legend'}
          className="pointer-events-auto sm:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-lg bg-surface/95 dark:bg-[#18221C]/95 backdrop-blur-xs border border-border dark:border-[#3A4D41] text-text-secondary dark:text-[#DCE5DF] hover:text-text-primary dark:hover:text-white shadow-sm text-xs font-medium"
        >
          <Info className="w-3.5 h-3.5 text-forest dark:text-[#86BA9B]" />
          <span>{showMobileLegend ? 'Hide Legend' : 'Legend'}</span>
        </button>

        <div
          className={`${
            showMobileLegend ? 'flex' : 'hidden sm:flex'
          } pointer-events-auto flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5 max-w-full bg-surface/95 dark:bg-[#18221C]/95 backdrop-blur-xs border border-border dark:border-[#3A4D41] rounded-xl text-[11px] text-text-secondary dark:text-[#DCE5DF] shadow-sm`}
        >
          <span className="flex items-center gap-1.5 font-medium text-emerald-800 dark:text-emerald-300">
            <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400 shrink-0" /> Starting Point
          </span>
          <span className="flex items-center gap-1.5 font-medium text-sky-800 dark:text-sky-300">
            <span className="w-2 h-2 rounded-full bg-sky-600 dark:bg-sky-400 shrink-0" /> Project Area
          </span>
          <span className="flex items-center gap-1.5 font-medium text-violet-800 dark:text-violet-300">
            <span className="w-2 h-2 rounded-full bg-violet-600 dark:bg-violet-400 shrink-0" /> Core Logic
          </span>
          <span className="flex items-center gap-1.5 font-medium text-teal-800 dark:text-teal-300">
            <span className="w-2 h-2 rounded-full bg-teal-600 dark:bg-teal-400 shrink-0" /> Database
          </span>
          <span className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-300">
            <span className="w-2 h-2 rounded-full bg-amber-600 dark:bg-amber-400 shrink-0" /> Shared Utilities
          </span>
          <span className="hidden sm:inline-block w-px h-3 bg-border dark:bg-[#3A4D41]" aria-hidden="true" />
          <span className="flex items-center gap-1.5 font-medium text-[#2E7D54] dark:text-[#5EEAD4]">
            <span className="w-3 h-0.5 bg-[#34A874] shrink-0" /> Depends on
          </span>
          <span className="flex items-center gap-1.5 font-medium text-[#B8592C] dark:text-[#FDBA74]">
            <span className="w-3 h-0.5 bg-[#D97742] shrink-0" /> Used by
          </span>
          <span className="flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
            <span className="w-3 border-t-2 border-dashed border-[#7B8794] shrink-0" /> External Package
          </span>
          {modelResult.cyclesDetectedCount > 0 && (
            <span className="flex items-center gap-1.5 font-medium text-[#B84130] dark:text-[#FCA5A5]">
              <span className="w-2 h-2 rounded-full bg-[#C94A38] shrink-0" /> Circular Dependency · {modelResult.cyclesDetectedCount} connection{modelResult.cyclesDetectedCount === 1 ? '' : 's'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function ArchitectureGraph({
  projectId,
  nodes = [],
  edges = [],
  dependencyEdges = [],
  cycles = [],
  fileTree = [],
  selectedNodeId,
  projectName = 'Project Root',
  framework,
  externalDependencies = [],
  packageUsageMap,
  onSelectNode,
  onSelectFile,
  onExploreFolder,
  onNavigateToImpact,
  hasProject = false,
  isAnalyzing = false,
  onConnectRepo,
}: ArchitectureGraphProps) {
  // IMPORTANT: Initial selection defaults to null (or explicit selectedNodeId) so the entire graph opens crisp without initial dimming.
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(
    selectedNodeId || null
  );
  const [activeLevel, setActiveLevel] = useState<string>('root');
  const [depthMode, setDepthMode] = useState<'architecture' | 'modules' | 'files'>('architecture');
  const [direction, setDirection] = useState<'TB' | 'LR'>('TB');
  const [hideIsolated, setHideIsolated] = useState<boolean>(false);
  const [showLabels, setShowLabels] = useState<boolean>(false);
  const [showInspector, setShowInspector] = useState<boolean>(true);
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [showMobileDetails, setShowMobileDetails] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [focusRequest, setFocusRequest] = useState<{ nodeId: string; seq: number } | null>(null);
  const [impactOverlay, setImpactOverlay] = useState<ImpactOverlayState | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Synchronize internal selection with external prop
  useEffect(() => {
    if (selectedNodeId) {
      setInternalSelectedId(selectedNodeId);
    }
  }, [selectedNodeId]);

  // Reset drill-down & overlays if project switches
  useEffect(() => {
    setActiveLevel('root');
    setInternalSelectedId(null);
    setImpactOverlay(null);
    setSearchFilter('');
  }, [projectId, nodes]);

  // Build the normalized graph model (non-destructive search: pass '' so graph topology remains intact)
  const modelResult = useMemo(() => {
    return buildArchitectureGraphModel({
      nodes,
      edges,
      dependencyEdges,
      cycles,
      fileTree,
      activeLevel,
      hideIsolated,
      searchFilter: '',
      depthMode,
      projectName,
      framework,
      externalDependencies,
      packageUsageMap,
    });
  }, [
    nodes,
    edges,
    dependencyEdges,
    cycles,
    fileTree,
    activeLevel,
    hideIsolated,
    depthMode,
    projectName,
    framework,
    externalDependencies,
    packageUsageMap,
  ]);

  // Selected node metadata (only populated when user actively selects a node)
  const activeId = internalSelectedId;
  const activeNode = useMemo(() => {
    if (!activeId) return null;
    return modelResult.nodes.find((n) => n.id === activeId) || null;
  }, [modelResult.nodes, activeId]);

  const searchMatchCount = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return 0;
    return modelResult.nodes.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        n.path.toLowerCase().includes(q) ||
        n.type.toLowerCase().includes(q) ||
        n.description.toLowerCase().includes(q) ||
        n.relatedFiles?.some((f) => f.toLowerCase().includes(q))
    ).length;
  }, [searchFilter, modelResult.nodes]);

  const handleSelectNode = useCallback(
    (id: string | null) => {
      setInternalSelectedId(id);
      if (id) {
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          setShowMobileDetails(true);
        }
        if (onSelectNode) {
          onSelectNode(id);
        }
      }
    },
    [onSelectNode]
  );

  const handleFocusAndSelectNode = useCallback(
    (id: string) => {
      handleSelectNode(id);
      setFocusRequest((prev) => ({ nodeId: id, seq: (prev?.seq || 0) + 1 }));
    },
    [handleSelectNode]
  );

  const handleDrillDown = useCallback((path: string) => {
    setActiveLevel(path);
    setDepthMode('modules');
    setInternalSelectedId(null);
    setImpactOverlay(null);
    setSearchFilter('');
  }, []);

  const handleBackToProject = useCallback(() => {
    setActiveLevel('root');
    setDepthMode('architecture');
    setInternalSelectedId(null);
    setImpactOverlay(null);
    setSearchFilter('');
  }, []);

  // Fetch inline Change Impact blast radius directly from verified API
  const handleShowInlineImpact = useCallback(
    async (node: NormalizedGraphNode) => {
      if (impactOverlay?.targetId === node.id && !impactOverlay.isLoading) {
        setImpactOverlay(null);
        return;
      }

      if (!projectId) {
        onNavigateToImpact?.(node.path);
        return;
      }

      // Determine verified target path for /api/projects/[id]/impact
      let queryTarget = node.path;
      if (node.path === '/') {
        queryTarget = node.relatedFiles?.[0] || 'package.json';
      } else if (node.path.startsWith('package:')) {
        queryTarget = node.relatedFiles?.[0] || 'package.json';
      }

      setImpactOverlay({
        targetId: node.id,
        targetPath: queryTarget,
        targetName: node.name,
        blastRating: 'LOADING',
        directNodeIds: new Set(),
        transitiveNodeIds: new Set(),
        directCount: 0,
        transitiveCount: 0,
        isLoading: true,
        error: null,
      });

      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/impact?target=${encodeURIComponent(queryTarget)}&changeType=interface`,
          { credentials: 'include' }
        );
        const data = await res.json();
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || 'Could not compute blast radius.');
        }

        const resolveConsumerNodeId = (consumerPath: string): string | null => {
          if (depthMode === 'files') {
            return `file-${consumerPath}`;
          }
          if (modelResult.isDrillDown) {
            const matched = modelResult.nodes.find(
              (n) => consumerPath === n.path || consumerPath.startsWith(`${n.path}/`)
            );
            return matched ? matched.id : null;
          }
          const area = getFunctionalArea(consumerPath, { isFilePath: true });
          return area.areaId;
        };

        const directIds = new Set<string>();
        const transitiveIds = new Set<string>();

        for (const item of data.directConsumers || []) {
          const nid = resolveConsumerNodeId(item.path);
          if (nid && nid !== node.id) directIds.add(nid);
        }
        for (const item of data.transitiveConsumers || []) {
          const nid = resolveConsumerNodeId(item.path);
          if (nid && nid !== node.id && !directIds.has(nid)) transitiveIds.add(nid);
        }

        setImpactOverlay({
          targetId: node.id,
          targetPath: queryTarget,
          targetName: node.name,
          blastRating: data.blastRating || 'ISOLATED',
          directNodeIds: directIds,
          transitiveNodeIds: transitiveIds,
          directCount: data.directConsumersCount ?? directIds.size,
          transitiveCount: data.transitiveConsumersCount ?? transitiveIds.size,
          isLoading: false,
          error: null,
        });
      } catch (err: any) {
        setImpactOverlay({
          targetId: node.id,
          targetPath: queryTarget,
          targetName: node.name,
          blastRating: 'ERROR',
          directNodeIds: new Set(),
          transitiveNodeIds: new Set(),
          directCount: 0,
          transitiveCount: 0,
          isLoading: false,
          error: err?.message || 'Unable to compute impact right now.',
        });
      }
    },
    [impactOverlay, projectId, onNavigateToImpact, depthMode, modelResult.isDrillDown, modelResult.nodes]
  );

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  if (isAnalyzing) {
    return (
      <Card className="h-full flex flex-col overflow-hidden font-sans">
        <CardHeader className="bg-surface-subtle dark:bg-[#1A221D]">
          <div className="flex items-center gap-2">
            <Network className="w-4 h-4 text-forest dark:text-[#88B094]" />
            <CardTitle>Project Structure</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="p-8 sm:p-12 flex-1 flex flex-col items-center justify-center text-center space-y-3 min-h-[380px] sm:min-h-[440px] bg-ivory/40 dark:bg-[#101512]">
          <div className="w-12 h-12 rounded-full bg-forest/10 border border-forest/20 flex items-center justify-center text-forest dark:text-[#88B094] animate-spin">
            <Network className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-sm">
            <h3 className="text-sm sm:text-base font-semibold text-text-primary dark:text-white">
              Mapping project structure…
            </h3>
            <p className="text-xs text-text-muted leading-relaxed">
              Tracing how your starting points, project areas, and source files connect.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!nodes || (nodes.length === 0 && dependencyEdges.length === 0)) {
    return (
      <Card className="h-full flex flex-col overflow-hidden font-sans">
        <CardHeader className="bg-surface-subtle dark:bg-[#1A221D]">
          <div className="flex items-center gap-2">
            <Network className="w-4 h-4 text-forest dark:text-[#88B094]" />
            <CardTitle>Project Structure</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="p-8 sm:p-12 flex-1 flex flex-col items-center justify-center text-center space-y-3 min-h-[380px] sm:min-h-[440px] bg-ivory/40 dark:bg-[#101512]">
          <div className="w-12 h-12 rounded-full bg-forest/10 border border-forest/20 flex items-center justify-center text-forest dark:text-[#88B094]">
            <Network className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-sm">
            <h3 className="text-sm sm:text-base font-semibold text-text-primary dark:text-white">
              {hasProject ? 'Project structure is not ready yet' : 'Project structure unavailable'}
            </h3>
            <p className="text-xs text-text-muted leading-relaxed">
              {hasProject
                ? 'Run project analysis from Overview to map how your project areas, starting points, and files connect.'
                : 'Connect and analyze a GitHub repository to explore your project structure.'}
            </p>
          </div>
          {!hasProject && (
            <div className="pt-2">
              <Button
                variant="primary"
                size="sm"
                onClick={onConnectRepo}
                className="text-xs font-sans font-medium"
              >
                Choose repository
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  const activeNodeCategory = activeNode
    ? getGraphCategoryStyle(activeNode.type, activeNode.isEntryPoint, activeNode.isExternal)
    : null;

  const renderInspectorCard = (isMobileSheet = false) =>
    activeNode && activeNodeCategory ? (
      <Card
        className={`flex flex-col font-sans border-border dark:border-[#2C3930] shadow-2xs ${
          isMobileSheet ? 'border-0 shadow-none rounded-none flex-1 min-h-0' : 'h-full'
        }`}
      >
        <CardHeader className="bg-surface-subtle dark:bg-[#1A221D] p-3.5 border-b border-border dark:border-border-dark shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${activeNodeCategory.dotClass}`} />
              <CardTitle className="text-sm font-semibold">Part Details</CardTitle>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge
                variant={activeNode.health === 'stable' ? 'success' : 'forest'}
                size="xs"
                className="font-sans font-medium inline-flex items-center gap-1"
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeNodeCategory.dotClass}`} />
                <span>{formatHumanPartType(activeNode.type, activeNode.isEntryPoint, activeNode.isExternal)}</span>
              </Badge>
              <button
                type="button"
                onClick={() => {
                  handleSelectNode(null);
                  if (isMobileSheet) setShowMobileDetails(false);
                }}
                title={isMobileSheet ? 'Close part details' : 'Clear selection'}
                aria-label={isMobileSheet ? 'Close part details' : 'Clear selection'}
                className="p-1.5 sm:p-0.5 rounded text-text-muted hover:text-text-primary dark:hover:text-white"
              >
                <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>
          </div>
        </CardHeader>

        <CardContent
          className={`p-3.5 sm:p-4 space-y-4 flex-1 overflow-y-auto font-sans min-w-0 ${
            isMobileSheet
              ? 'pb-[calc(1rem+env(safe-area-inset-bottom))]'
              : 'max-h-[calc(100vh-275px)] min-h-[420px]'
          }`}
        >
          {/* Name, Path & Exploration CTA */}
          <div className="min-w-0 space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-base font-bold font-sans text-text-primary dark:text-white break-words min-w-0">
                {activeNode.name}
              </h3>
              <span className="text-xs text-text-muted font-mono shrink-0">
                /{activeNode.path === '/' ? '' : activeNode.path}
              </span>
            </div>

            <p className="text-xs text-text-secondary leading-relaxed dark:text-[#C6CDC7] font-sans break-words">
              {activeNode.description}
            </p>

            {/* Primary Actions: Explore area & Show in Files & Inline Show Impact */}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              {activeNode.hasDrillDown && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    handleDrillDown(activeNode.path);
                    if (isMobileSheet) setShowMobileDetails(false);
                  }}
                  className="h-9 sm:h-8 text-xs font-medium gap-1.5 px-3 bg-forest hover:bg-forest/90 text-white"
                >
                  <FolderGit2 className="w-3.5 h-3.5" />
                  <span>Explore area</span>
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const targetFile =
                    activeNode.type === 'File'
                      ? activeNode.path
                      : activeNode.path.startsWith('package:')
                      ? 'package.json'
                      : activeNode.relatedFiles?.[0] || activeNode.path;
                  onSelectFile?.(targetFile);
                }}
                className="h-9 sm:h-8 text-xs font-medium gap-1.5 px-3"
              >
                <FileCode className="w-3.5 h-3.5 text-text-muted" />
                <span>Show in Files</span>
              </Button>

              {/* Inline Change Impact Overlay Button */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={impactOverlay?.isLoading && impactOverlay?.targetId === activeNode.id}
                onClick={() => handleShowInlineImpact(activeNode)}
                className={`h-9 sm:h-8 text-xs font-medium gap-1.5 px-3 ${
                  impactOverlay?.targetId === activeNode.id
                    ? 'bg-copper/15 text-copper dark:bg-[#3A2013] dark:text-[#FB923C] border-copper/60'
                    : 'text-copper dark:text-[#E69E7B] border-copper/40 hover:bg-copper/10'
                }`}
              >
                {impactOverlay?.isLoading && impactOverlay?.targetId === activeNode.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Zap className="w-3.5 h-3.5" />
                )}
                <span>
                  {impactOverlay?.targetId === activeNode.id && !impactOverlay.isLoading
                    ? 'Hide Impact'
                    : 'Show Impact'}
                </span>
              </Button>
            </div>

            {/* Inline Possible Impact Summary */}
            {impactOverlay?.targetId === activeNode.id && !impactOverlay.isLoading && !impactOverlay.error && (
              <div className="mt-2 p-2.5 rounded-lg bg-copper/10 dark:bg-[#2A1910] border border-copper/30 dark:border-[#FB923C]/30 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-copper dark:text-[#FB923C]">
                    Possible Impact
                  </span>
                  <span className="font-sans text-[11px] font-medium text-text-secondary dark:text-[#DCE5DF]">
                    {impactOverlay.directCount} direct · {impactOverlay.transitiveCount} indirect
                  </span>
                </div>
                {impactOverlay.directCount === 0 && impactOverlay.transitiveCount === 0 && (
                  <p className="text-[11px] text-text-secondary dark:text-[#C5D1C8]">
                    No other analyzed project code directly uses this part.
                  </p>
                )}
                {onNavigateToImpact && (
                  <button
                    type="button"
                    onClick={() => onNavigateToImpact(impactOverlay.targetPath)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-copper dark:text-[#FDBA74] hover:underline"
                  >
                    <span>Open Full Impact Analyzer</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Stats Grid: Human-Readable Metrics */}
          <div className="grid grid-cols-3 gap-2 p-2.5 bg-surface-subtle rounded-lg border border-border dark:bg-[#1A221D] dark:border-border-dark text-center font-sans">
            <div className="min-w-0">
              <span className="text-[10px] uppercase tracking-wider text-text-muted block font-medium">Files</span>
              <span className="text-xs font-semibold text-text-primary dark:text-[#F2F4F0]">
                {activeNode.filesCount}
              </span>
            </div>
            <div className="min-w-0" title="Other project parts that depend on this">
              <span className="text-[10px] uppercase tracking-wider text-text-muted block font-medium">Used by</span>
              <span className="text-xs font-semibold text-copper dark:text-[#E69E7B]">
                {activeNode.fanIn} {activeNode.fanIn === 1 ? 'area' : 'areas'}
              </span>
            </div>
            <div className="min-w-0" title="Dependencies or areas this part uses">
              <span className="text-[10px] uppercase tracking-wider text-text-muted block font-medium">Depends on</span>
              <span className="text-xs font-semibold text-forest dark:text-[#9AC6A7]">
                {activeNode.fanOut} {activeNode.fanOut === 1 ? 'area' : 'areas'}
              </span>
            </div>
          </div>

          {/* Directional Relationships: Depends on vs Used by */}
          <div className="space-y-3 pt-1 border-t border-border dark:border-border-dark text-xs font-sans">
            <div>
              <span className="text-[11px] uppercase tracking-wider text-text-muted block mb-1.5 flex items-center gap-1 font-medium">
                <ArrowRight className="w-3.5 h-3.5 text-forest dark:text-[#9AC6A7] shrink-0" />
                <span>Depends on ({activeNode.dependencies.length})</span>
              </span>
              {activeNode.dependencies.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {activeNode.dependencies.map((depName) => (
                    <button
                      key={depName}
                      type="button"
                      onClick={() => {
                        const target = modelResult.nodes.find(
                          (n) =>
                            n.name.toLowerCase() === depName.toLowerCase() ||
                            n.path.toLowerCase() === depName.toLowerCase() ||
                            n.id.includes(depName.toLowerCase())
                        );
                        if (target) handleFocusAndSelectNode(target.id);
                      }}
                      className="px-2 py-1 rounded-md font-sans text-xs bg-surface border border-border hover:border-forest text-text-primary dark:bg-[#1C2620] dark:border-[#324237] dark:text-[#EEF2ED] dark:hover:bg-[#233028] font-medium break-words transition-colors"
                    >
                      → {depName}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-text-muted text-xs italic font-sans block">
                  None (does not depend on other analyzed areas)
                </span>
              )}
            </div>

            <div>
              <span className="text-[11px] uppercase tracking-wider text-text-muted block mb-1.5 flex items-center gap-1 font-medium">
                <ArrowLeft className="w-3.5 h-3.5 text-copper dark:text-[#E69E7B] shrink-0" />
                <span>Used by ({activeNode.dependents.length})</span>
              </span>
              {activeNode.dependents.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {activeNode.dependents.map((depName) => (
                    <button
                      key={depName}
                      type="button"
                      onClick={() => {
                        const target = modelResult.nodes.find(
                          (n) =>
                            n.name.toLowerCase() === depName.toLowerCase() ||
                            n.path.toLowerCase() === depName.toLowerCase() ||
                            n.id.includes(depName.toLowerCase())
                        );
                        if (target) handleFocusAndSelectNode(target.id);
                      }}
                      className="px-2 py-1 rounded-md font-sans text-xs bg-surface border border-border hover:border-copper text-text-primary dark:bg-[#1C2620] dark:border-[#324237] dark:text-[#EEF2ED] dark:hover:bg-[#233028] font-medium break-words transition-colors"
                    >
                      ← {depName}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-text-muted text-xs italic font-sans block">
                  None (no other analyzed code directly uses this)
                </span>
              )}
            </div>
          </div>

          {/* Related Source Files */}
          {activeNode.relatedFiles && activeNode.relatedFiles.length > 0 && (
            <div className="pt-2 border-t border-border dark:border-border-dark font-sans">
              <span className="text-[11px] uppercase tracking-wider text-text-muted block mb-2 flex items-center gap-1 font-medium">
                <FileCode className="w-3.5 h-3.5 text-forest dark:text-[#9AC6A7]" />
                <span>Source Files ({activeNode.relatedFiles.length})</span>
              </span>
              <div className="space-y-1.5">
                {activeNode.relatedFiles.map((file) => (
                  <EvidenceBadge
                    key={file}
                    type="file"
                    label={file}
                    onClick={() => onSelectFile?.(file)}
                    className="w-full justify-between cursor-pointer"
                  />
                ))}
              </div>
            </div>
          )}

          {/* Technical Details Accordion */}
          <details className="pt-2 border-t border-border dark:border-border-dark text-xs text-text-muted">
            <summary className="cursor-pointer font-medium hover:text-text-primary dark:hover:text-white select-none text-[11px] flex items-center justify-between py-1">
              <span>Technical details</span>
            </summary>
            <div className="mt-2 p-2.5 rounded-lg bg-surface-subtle dark:bg-[#141A16] font-mono text-[10px] space-y-1 text-text-muted">
              <div>Node ID: {activeNode.id}</div>
              <div>Node Type: {activeNode.type}</div>
              <div>Area Path: {activeNode.path}</div>
              <div>Inbound Fan-In (Used by): {activeNode.fanIn}</div>
              <div>Outbound Fan-Out (Uses): {activeNode.fanOut}</div>
              {impactOverlay?.targetId === activeNode.id && !impactOverlay.isLoading && (
                <div>Blast Radius Rating: {impactOverlay.blastRating}</div>
              )}
              {activeNode.loc > 0 && <div>Indexed LOC: {activeNode.loc.toLocaleString()} lines</div>}
              {activeNode.isCycle && <div className="text-copper">Status: Involved in circular dependency cycle</div>}
              {activeNode.isIsolated && <div>Status: Isolated (0 analyzed edges)</div>}
            </div>
          </details>
        </CardContent>
      </Card>
    ) : (
      <Card
        className={`flex flex-col font-sans border-border dark:border-[#2C3930] shadow-2xs ${
          isMobileSheet ? 'border-0 shadow-none rounded-none flex-1 min-h-0' : 'h-full'
        }`}
      >
        <CardHeader className="bg-surface-subtle dark:bg-[#1A221D] p-3.5 border-b border-border dark:border-border-dark shrink-0">
          <div className="flex items-center justify-between gap-2 w-full">
            <div className="flex items-center gap-2 min-w-0">
              <Network className="w-4 h-4 text-forest dark:text-[#9AC6A7] shrink-0" />
              <CardTitle className="text-sm font-semibold">Project Structure Overview</CardTitle>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Badge variant="forest" size="xs" className="font-sans font-medium">
                {modelResult.depthMode === 'architecture'
                  ? 'Overview'
                  : modelResult.depthMode === 'modules'
                  ? 'Project Areas'
                  : 'Files'}
              </Badge>
              {isMobileSheet && (
                <button
                  type="button"
                  onClick={() => setShowMobileDetails(false)}
                  aria-label="Close structure overview"
                  className="p-1.5 rounded text-text-muted hover:text-text-primary dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent
          className={`p-3.5 sm:p-4 space-y-4 flex-1 overflow-y-auto font-sans text-xs ${
            isMobileSheet
              ? 'pb-[calc(1rem+env(safe-area-inset-bottom))]'
              : 'max-h-[calc(100vh-275px)]'
          }`}
        >
          <p className="text-text-secondary dark:text-[#C6CDC7] leading-relaxed">
            Select any project part to see what it depends on, what uses it, its source files, and its possible impact.
          </p>

          <div className="grid grid-cols-3 gap-2 p-2.5 rounded-lg bg-surface-subtle dark:bg-[#1A221D] border border-border dark:border-border-dark text-center">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-text-muted block">Project Parts</span>
              <span className="text-sm font-bold text-text-primary dark:text-white tabular-nums">
                {modelResult.nodes.length}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider text-text-muted block">Connections</span>
              <span className="text-sm font-bold text-forest dark:text-[#6EE7B7] tabular-nums">
                {modelResult.totalConnections}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider text-text-muted block">Circular</span>
              <span
                className={`text-sm font-bold tabular-nums ${
                  modelResult.cyclesDetectedCount > 0
                    ? 'text-[#C94A38] dark:text-[#FCA5A5]'
                    : 'text-text-secondary dark:text-[#C5D1C8]'
                }`}
              >
                {modelResult.cyclesDetectedCount}
              </span>
            </div>
          </div>

          {/* Quick Jump: Main Project Areas */}
          <div>
            <span className="text-[10px] uppercase tracking-wider text-text-muted font-semibold block mb-2">
              Main project areas ({modelResult.nodes.filter((n) => !n.isIsolated).length})
            </span>
            <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
              {modelResult.nodes
                .filter((n) => !n.isExternal)
                .slice(0, 12)
                .map((node) => {
                  const partStyle = getGraphCategoryStyle(node.type, node.isEntryPoint, node.isExternal);
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => handleFocusAndSelectNode(node.id)}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-surface dark:bg-[#17211B] border border-border dark:border-[#2E3E34] hover:border-forest dark:hover:border-[#6EE7B7] text-left transition-colors"
                    >
                      <div className="min-w-0 flex items-start gap-2">
                        <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${partStyle.dotClass}`} />
                        <div className="min-w-0">
                          <div className="font-semibold text-text-primary dark:text-white truncate">
                            {node.name}
                          </div>
                          <div className="text-[10px] font-sans text-text-muted truncate">
                            {partStyle.shortLabel} · {node.filesCount} files · Used by {node.fanIn}
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-text-muted shrink-0" />
                    </button>
                  );
                })}
            </div>
          </div>

          {modelResult.cyclesDetectedCount === 0 && (
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-forest/10 dark:bg-[#192D21] text-forest dark:text-[#6EE7B7] text-[11px]">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Zero circular dependencies found across analyzed project areas.</span>
            </div>
          )}
        </CardContent>
      </Card>
    );

  return (
    <div ref={containerRef} className="space-y-4 font-sans">
      {/* Top Header Card: Title, Breadcrumbs, Segmented Depth Switcher & Toolbar */}
      <Card className="overflow-hidden font-sans border-border dark:border-[#2C3930]">
        <CardHeader className="bg-surface-subtle dark:bg-[#1A221D] p-3 sm:p-4 border-b border-border dark:border-border-dark">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 w-full min-w-0">
            {/* Title & Drill-down Breadcrumbs */}
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <Network className="w-4 h-4 text-forest dark:text-[#9AC6A7] shrink-0" />
                <CardTitle className="text-base sm:text-lg">Project Structure</CardTitle>

                {modelResult.isDrillDown && (
                  <div className="flex items-center gap-1.5 text-xs text-text-muted font-medium">
                    <span>/</span>
                    <button
                      type="button"
                      onClick={handleBackToProject}
                      className="text-forest dark:text-[#9AC6A7] hover:underline"
                    >
                      Project Structure
                    </button>
                    <span>/</span>
                    <span className="text-text-primary dark:text-white font-mono">{activeLevel}</span>
                  </div>
                )}
              </div>

              <p className="text-xs text-text-muted mt-0.5">
                {modelResult.isDrillDown
                  ? `Showing project code and files inside /${activeLevel}`
                  : depthMode === 'files'
                  ? 'File-level connections across your source code'
                  : 'See the main parts of your project, what each area depends on, and external packages'}
              </p>
            </div>

            {/* Depth View Controls + Toolbar Actions */}
            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:shrink-0 min-w-0">
              {/* Depth Mode Segmented Control */}
              <div className="flex items-center p-0.5 rounded-lg bg-surface border border-border dark:bg-[#121A15] dark:border-[#2C3930] text-xs font-medium max-w-full">
                <button
                  type="button"
                  onClick={() => {
                    setDepthMode('architecture');
                    setActiveLevel('root');
                  }}
                  className={`px-2.5 py-1.5 sm:py-1 rounded-md transition-all whitespace-nowrap ${
                    depthMode === 'architecture' && !modelResult.isDrillDown
                      ? 'bg-forest text-white shadow-2xs dark:bg-forest'
                      : 'text-text-muted hover:text-text-primary dark:hover:text-white'
                  }`}
                >
                  Overview
                </button>
                <button
                  type="button"
                  onClick={() => setDepthMode('modules')}
                  className={`px-2.5 py-1.5 sm:py-1 rounded-md transition-all whitespace-nowrap ${
                    depthMode === 'modules' || modelResult.isDrillDown
                      ? 'bg-forest text-white shadow-2xs dark:bg-forest'
                      : 'text-text-muted hover:text-text-primary dark:hover:text-white'
                  }`}
                >
                  Project Areas
                </button>
                <button
                  type="button"
                  onClick={() => setDepthMode('files')}
                  className={`px-2.5 py-1.5 sm:py-1 rounded-md transition-all whitespace-nowrap ${
                    depthMode === 'files'
                      ? 'bg-forest text-white shadow-2xs dark:bg-forest'
                      : 'text-text-muted hover:text-text-primary dark:hover:text-white'
                  }`}
                >
                  Files
                </button>
              </div>

              {modelResult.isDrillDown && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleBackToProject}
                  className="h-9 sm:h-8 text-xs font-medium gap-1.5 px-3 border-forest/40 text-forest dark:text-[#9AC6A7]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </Button>
              )}

              {/* Search Filter (non-destructive: dims non-matches without destroying graph structure) */}
              <div className="relative flex items-center flex-1 min-w-[140px] sm:flex-initial sm:min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Find project part…"
                  aria-label="Highlight project parts"
                  className="w-full h-9 sm:h-8 pl-8 pr-12 bg-surface border border-border rounded-lg text-xs font-sans text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-forest dark:bg-[#151C17] dark:border-[#3A4D41] dark:text-[#F2F4F0]"
                />
                {searchFilter && (
                  <div className="absolute right-2 flex items-center gap-1">
                    <span className="text-[10px] font-mono text-text-muted">
                      {searchMatchCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSearchFilter('')}
                      className="text-text-muted hover:text-text-primary dark:hover:text-white p-0.5"
                      title="Clear search"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>

              {/* Hide Standalone Parts Toggle */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setHideIsolated(!hideIsolated)}
                title={hideIsolated ? 'Show all parts including standalone folders' : 'Hide unconnected standalone parts'}
                className={`h-9 sm:h-8 px-2.5 text-xs font-medium gap-1 ${
                  hideIsolated ? 'border-forest text-forest dark:text-[#6EE7B7]' : ''
                }`}
              >
                {hideIsolated ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{hideIsolated ? 'Show all' : 'Hide standalone'}</span>
              </Button>

              {/* Labels Toggle */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowLabels(!showLabels)}
                title="Toggle connection labels"
                className={`h-9 sm:h-8 px-2.5 text-xs font-medium gap-1 ${
                  showLabels ? 'border-forest text-forest dark:text-[#6EE7B7]' : ''
                }`}
              >
                <span>Labels</span>
              </Button>

              {/* Layout Direction Toggle */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDirection(direction === 'TB' ? 'LR' : 'TB')}
                title={`Switch layout to ${direction === 'TB' ? 'Left-to-Right' : 'Top-to-Bottom'}`}
                className="h-9 sm:h-8 px-2.5 text-xs font-mono font-medium"
              >
                <span>{direction === 'TB' ? '↓ TB' : '→ LR'}</span>
              </Button>

              {/* Toggle Inspector Drawer */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowInspector(!showInspector)}
                title={showInspector ? 'Expand graph width (hide details panel)' : 'Show details panel'}
                className="h-8 px-2.5 text-xs font-medium hidden lg:flex items-center gap-1"
              >
                {showInspector ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
                <span className="hidden xl:inline">{showInspector ? 'Expand' : 'Details'}</span>
              </Button>

              {/* Fullscreen Button */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={toggleFullscreen}
                title={isFullscreen ? 'Exit fullscreen' : 'View graph fullscreen'}
                className="h-8 px-2.5 text-xs font-medium hidden sm:flex items-center"
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* Main Grid: Interactive Canvas (9 or 12 cols) + Collapsible Inspector Pane (3 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 font-sans items-start">
        {/* Graph Canvas Container */}
        <div className={`${showInspector ? 'lg:col-span-9' : 'lg:col-span-12'} min-w-0`}>
          <Card className="flex flex-col overflow-hidden font-sans border-border dark:border-[#2C3930]">
            <CardContent
              className={`p-0 relative ${
                isFullscreen
                  ? 'h-[calc(100vh-115px)]'
                  : 'h-[390px] min-h-[340px] sm:h-[560px] sm:min-h-[520px] lg:h-[calc(100vh-225px)] lg:min-h-[580px]'
              } bg-ivory/40 dark:bg-[#0D1310] overflow-hidden`}
            >
              {modelResult.nodes.length === 0 ? (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-3">
                  <Layers className="w-7 h-7 text-text-muted opacity-50" />
                  <div className="space-y-1 max-w-sm">
                    <div className="text-sm font-medium text-text-primary dark:text-white">
                      No matching architecture parts
                    </div>
                    <p className="text-xs text-text-muted">
                      No nodes are visible with the current isolation filter.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSearchFilter('');
                      setHideIsolated(false);
                    }}
                    className="text-xs"
                  >
                    Reset filters
                  </Button>
                </div>
              ) : (
                <ReactFlowProvider>
                  <ArchitectureFlowCanvas
                    key={`${activeLevel}-${direction}-${hideIsolated}-${depthMode}`}
                    modelResult={modelResult}
                    activeId={activeId}
                    focusRequest={focusRequest}
                    searchFilter={searchFilter}
                    impactOverlay={impactOverlay}
                    onClearSearch={() => setSearchFilter('')}
                    onClearImpact={() => setImpactOverlay(null)}
                    onSelectNode={handleSelectNode}
                    onDrillDown={handleDrillDown}
                    direction={direction}
                    showLabels={showLabels}
                  />
                </ReactFlowProvider>
              )}
            </CardContent>
          </Card>

          {/* Mobile Compact Summary Bar + Bottom Sheet Trigger (never squeezes desktop sidebar onto narrow screens) */}
          <div className="mt-2.5 lg:hidden">
            <button
              type="button"
              onClick={() => setShowMobileDetails(true)}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-border dark:border-[#2C3930] bg-surface dark:bg-[#151C17] flex items-center justify-between gap-2 text-left shadow-2xs hover:border-forest/60 transition-colors"
            >
              <div className="min-w-0 flex items-center gap-2">
                {activeNodeCategory ? (
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${activeNodeCategory.dotClass}`} />
                ) : (
                  <Network className="w-4 h-4 text-forest dark:text-[#9AC6A7] shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-text-primary dark:text-white truncate">
                    {activeNode ? activeNode.name : 'Project Structure Overview'}
                  </div>
                  <div className="text-[11px] text-text-muted truncate">
                    {activeNode
                      ? `${formatHumanPartType(activeNode.type, activeNode.isEntryPoint, activeNode.isExternal)} · ${activeNode.filesCount} files · Used by ${activeNode.fanIn}`
                      : `${modelResult.nodes.length} parts · ${modelResult.totalConnections} connections · ${modelResult.cyclesDetectedCount} circular`}
                  </div>
                </div>
              </div>
              <span className="text-xs font-medium text-forest dark:text-[#86BA9B] shrink-0">
                {activeNode ? 'Details' : 'Explore'} →
              </span>
            </button>
          </div>
        </div>

        {/* Desktop Right Sidebar — Project Structure Overview / Part Details */}
        {showInspector && (
          <div className="hidden lg:block lg:col-span-3 min-w-0">
            {renderInspectorCard(false)}
          </div>
        )}
      </div>

      {/* Mobile / Tablet Bottom Sheet for Part Details & Project Structure Overview */}
      {showMobileDetails && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex flex-col justify-end font-sans"
          role="dialog"
          aria-modal="true"
          aria-label={activeNode ? `Details for ${activeNode.name}` : 'Project Structure Overview'}
        >
          <div
            className="fixed inset-0 bg-charcoal/50 backdrop-blur-[1px]"
            onClick={() => setShowMobileDetails(false)}
          />
          <div className="relative z-10 w-full max-h-[82vh] bg-surface dark:bg-[#131815] border-t border-border dark:border-[#2C3930] rounded-t-2xl shadow-xl flex flex-col overflow-hidden animate-in slide-in-from-bottom duration-200">
            <div className="flex justify-center pt-2 pb-1 shrink-0 bg-surface-subtle dark:bg-[#1A221D]">
              <span className="w-10 h-1 rounded-full bg-border-strong dark:bg-[#3A4D41]" aria-hidden="true" />
            </div>
            {renderInspectorCard(true)}
          </div>
        </div>
      )}
    </div>
  );
}
