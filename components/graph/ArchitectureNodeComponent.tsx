'use client';

import React, { memo } from 'react';
import { Handle, Position, NodeProps } from '@xyflow/react';
import {
  Terminal,
  Database,
  Layers,
  Component,
  Server,
  FileCode,
  Shield,
  FolderGit2,
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  Box,
  Wrench,
  FlaskConical,
  Image as ImageIcon,
} from 'lucide-react';
import type { NormalizedGraphNode } from '@/lib/analysis/architecture-graph-model';
import { getGraphCategoryStyle, type GraphCategoryStyle } from '@/lib/analysis/graph-visual-theme';

export interface ArchitectureNodeData extends NormalizedGraphNode {
  direction?: 'TB' | 'LR';
  targetPosition?: Position;
  sourcePosition?: Position;
  isSelected?: boolean;
  isDimmed?: boolean;
  isDirectTarget?: boolean; // Outbound from selected ("Uses")
  isDirectSource?: boolean; // Inbound to selected ("Used by")
  isImpactTarget?: boolean;
  isImpactDirect?: boolean;
  isImpactTransitive?: boolean;
  isSearchMatch?: boolean;
  onDrillDown?: (path: string) => void;
  width?: number;
  height?: number;
  [key: string]: any;
}

function getNodeIcon(style: GraphCategoryStyle, type: string) {
  const iconClass = `w-3.5 h-3.5 ${style.iconTextClass}`;
  switch (style.category) {
    case 'external':
      return <ExternalLink className={iconClass} />;
    case 'root':
      return <Box className={`w-4 h-4 ${style.iconTextClass}`} />;
    case 'entry':
      return (type || '').toLowerCase().includes('api') || (type || '').toLowerCase().includes('server')
        ? <Server className={iconClass} />
        : <Terminal className={iconClass} />;
    case 'database':
      return <Database className={iconClass} />;
    case 'logic':
      return <Shield className={iconClass} />;
    case 'utilities':
      return <Wrench className={iconClass} />;
    case 'tests':
      return <FlaskConical className={iconClass} />;
    case 'assets':
      return <ImageIcon className={iconClass} />;
    case 'file':
      return <FileCode className={iconClass} />;
    case 'area':
    default:
      return (type || '').toLowerCase().includes('component')
        ? <Component className={iconClass} />
        : <Layers className={iconClass} />;
  }
}

export const ArchitectureNodeComponent = memo(function ArchitectureNodeComponent({
  data,
  selected,
}: NodeProps) {
  const nodeData = data as unknown as ArchitectureNodeData;
  const isSelected = selected || nodeData.isSelected;
  const isDimmed = Boolean(nodeData.isDimmed);
  const isDirectTarget = Boolean(nodeData.isDirectTarget);
  const isDirectSource = Boolean(nodeData.isDirectSource);
  const isImpactTarget = Boolean(nodeData.isImpactTarget);
  const isImpactDirect = Boolean(nodeData.isImpactDirect);
  const isImpactTransitive = Boolean(nodeData.isImpactTransitive);
  const isSearchMatch = Boolean(nodeData.isSearchMatch);

  const targetPos = nodeData.targetPosition || Position.Top;
  const sourcePos = nodeData.sourcePosition || Position.Bottom;

  const isRoot = nodeData.type === 'Root';
  const isExternal = Boolean(nodeData.isExternal);
  const isFile = nodeData.type === 'File';
  const categoryStyle = getGraphCategoryStyle(nodeData.type, nodeData.isEntryPoint, isExternal);

  // Explicit human-readable category label lookup (retains accessible non-color label)
  const roleBadgeLabel =
    categoryStyle.category === 'external'
      ? 'EXTERNAL PACKAGE'
      : categoryStyle.category === 'entry'
      ? 'STARTING POINT'
      : categoryStyle.category === 'area'
      ? 'PROJECT AREA'
      : categoryStyle.badgeLabel;

  // Distinct high-contrast border & ring classes based on selection, impact, search, and cycle
  let borderRingClass =
    'border-border-strong dark:border-[#34443A] hover:border-forest dark:hover:border-[#8BB99A]';

  if (isImpactTarget) {
    borderRingClass =
      'border-[#C26A3D] dark:border-[#D97742] ring-2 ring-[#C26A3D]/35 dark:ring-[#D97742]/40 shadow-md';
  } else if (isImpactDirect) {
    borderRingClass =
      'border-[#C26A3D]/85 dark:border-[#D97742] ring-2 ring-[#C26A3D]/25 dark:ring-[#D97742]/30 shadow-sm';
  } else if (isImpactTransitive) {
    borderRingClass =
      'border-amber-500/80 dark:border-[#D4942A] ring-1.5 ring-amber-500/20 dark:ring-[#D4942A]/25';
  } else if (isSelected) {
    borderRingClass =
      'border-[#2E7D54] dark:border-[#34A874] ring-2 ring-[#2E7D54]/35 dark:ring-[#34A874]/35 shadow-md';
  } else if (isSearchMatch) {
    borderRingClass =
      'border-[#2E7D54] dark:border-[#5CA37D] ring-2 ring-[#2E7D54]/30 dark:ring-[#5CA37D]/30 shadow-sm';
  } else if (isDirectTarget) {
    borderRingClass =
      'border-[#2E7D54] dark:border-[#34A874] ring-1.5 ring-[#2E7D54]/25 dark:ring-[#34A874]/30';
  } else if (isDirectSource) {
    borderRingClass =
      'border-[#C26A3D] dark:border-[#D97742] ring-1.5 ring-[#C26A3D]/25 dark:ring-[#D97742]/30';
  } else if (nodeData.isCycle) {
    borderRingClass =
      'border-[#C94A38]/70 dark:border-[#E06D44]/70 hover:border-[#C94A38] dark:hover:border-[#E06D44]';
  } else if (isExternal) {
    borderRingClass =
      'border-dashed border-slate-300 dark:border-slate-600 hover:border-slate-500 dark:hover:border-slate-400';
  }

  const leftAccentOverride = nodeData.isCycle && !isExternal
    ? 'border-l-[3px] border-l-[#C94A38] dark:border-l-[#E06D44]'
    : categoryStyle.leftAccentClass;

  const dimClass = isDimmed ? 'opacity-35 hover:opacity-85' : 'opacity-100';

  // 1. ROOT PROJECT NODE (Primary deep forest neutral accent)
  if (isRoot) {
    return (
      <div
        className={`relative w-[300px] rounded-2xl border-2 ${categoryStyle.leftAccentClass} ${categoryStyle.cardTintClass} p-4 shadow-md font-sans transition-all duration-200 select-none ${borderRingClass} ${dimClass}`}
      >
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-6 h-6 rounded-lg ${categoryStyle.iconBgClass} flex items-center justify-center shrink-0`}>
              {getNodeIcon(categoryStyle, nodeData.type)}
            </div>
            <span className={`text-[11px] font-bold uppercase tracking-wider ${categoryStyle.labelTextClass}`}>
              PROJECT ROOT
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-forest/15 text-forest dark:bg-[#243B2C] dark:text-[#A7D3B4]">
            {nodeData.technology || 'Workspace'}
          </span>
        </div>

        <div className="text-[15px] font-extrabold text-text-primary dark:text-white truncate mb-1" title={nodeData.name}>
          {nodeData.name}
        </div>
        <p className="text-[11px] text-text-secondary dark:text-[#BFD0C4] leading-snug line-clamp-1 mb-2.5">
          {nodeData.description}
        </p>

        <div className="flex items-center justify-between pt-2 border-t border-border/80 dark:border-[#324638] text-[11px] font-mono text-text-secondary dark:text-[#DCE6DF]">
          <span className="font-semibold">
            {nodeData.filesCount} files
          </span>
          <span className="text-forest dark:text-[#86EFAC]">
            {nodeData.fanOut} connections →
          </span>
        </div>

        <Handle
          type="source"
          position={sourcePos}
          id="source"
          className="!w-3 !h-3 !bg-forest dark:!bg-[#34A874] !border-2 !border-surface dark:!border-[#152019] transition-all"
        />
      </div>
    );
  }

  // 2. EXTERNAL DEPENDENCY NODE (Distinctive subtle slate-gray dashed styling)
  if (isExternal) {
    return (
      <div
        className={`relative w-[224px] rounded-xl border ${categoryStyle.cardTintClass} p-3 shadow-xs font-sans transition-all duration-200 select-none ${borderRingClass} ${dimClass}`}
      >
        <Handle
          type="target"
          position={targetPos}
          id="target"
          className="!w-2.5 !h-2.5 !bg-slate-500 dark:!bg-slate-400 !border-2 !border-surface dark:!border-[#16191D]"
        />

        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`w-6 h-6 rounded-md ${categoryStyle.iconBgClass} flex items-center justify-center shrink-0`}>
            {getNodeIcon(categoryStyle, nodeData.type)}
          </div>
          <div className="min-w-0 flex-1">
            <div className={`text-[10px] ${categoryStyle.labelTextClass} uppercase tracking-wider font-bold`}>
              EXTERNAL PACKAGE
            </div>
            <div
              className="text-[13px] font-bold text-text-primary dark:text-white truncate mt-0.5"
              title={nodeData.name}
            >
              {nodeData.name}
            </div>
            <div className="text-[10px] text-text-secondary dark:text-[#A8B9AE] font-medium mt-0.5">
              Used by {nodeData.fanIn} {nodeData.fanIn === 1 ? 'project area' : 'project areas'}
            </div>
          </div>
        </div>

        <Handle
          type="source"
          position={sourcePos}
          id="source"
          className="!w-2.5 !h-2.5 !bg-slate-500 dark:!bg-slate-400 !border-2 !border-surface dark:!border-[#16191D]"
        />
      </div>
    );
  }

  // 3. FILE NODE (Subtle blue-slate accent, readable code-focused card)
  if (isFile) {
    return (
      <div
        className={`relative w-[246px] rounded-xl border ${leftAccentOverride} ${categoryStyle.cardTintClass} p-3 shadow-xs font-sans transition-all duration-200 select-none ${borderRingClass} ${dimClass}`}
      >
        <Handle
          type="target"
          position={targetPos}
          id="target"
          className="!w-2.5 !h-2.5 !bg-[#2E7D54] dark:!bg-[#34A874] !border-2 !border-surface dark:!border-[#151D22]"
        />

        <div className="flex items-center justify-between gap-2 mb-1 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <div className={`w-5 h-5 rounded ${categoryStyle.iconBgClass} flex items-center justify-center shrink-0`}>
              {getNodeIcon(categoryStyle, nodeData.type)}
            </div>
            <span className="text-[13px] font-bold text-text-primary dark:text-white truncate" title={nodeData.name}>
              {nodeData.name}
            </span>
          </div>

          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-surface-muted text-text-secondary dark:bg-[#24322A] dark:text-[#C5D1C8] shrink-0">
            {nodeData.language || 'TS'}
          </span>
        </div>

        <div className="text-[11px] text-text-secondary dark:text-[#A8B9AE] font-mono truncate mb-2" title={nodeData.path}>
          {nodeData.path}
        </div>

        <div className="flex items-center justify-between pt-1.5 border-t border-border/80 dark:border-[#2E3E34] text-[10px] text-text-secondary dark:text-[#C5D1C8] font-sans font-medium">
          <span>Used by: {nodeData.fanIn}</span>
          <span>Uses: {nodeData.fanOut}</span>
        </div>

        <Handle
          type="source"
          position={sourcePos}
          id="source"
          className="!w-2.5 !h-2.5 !bg-[#2E7D54] dark:!bg-[#34A874] !border-2 !border-surface dark:!border-[#151D22]"
        />
      </div>
    );
  }

  // 4. ARCHITECTURE / FUNCTIONAL AREA NODE (Semantic tint + left accent + icon + clear label)
  const cardWidthClass = nodeData.isEntryPoint ? 'w-[272px]' : 'w-[264px]';

  return (
    <div
      className={`relative ${cardWidthClass} rounded-xl border ${leftAccentOverride} ${categoryStyle.cardTintClass} overflow-hidden shadow-xs font-sans transition-all duration-200 select-none ${borderRingClass} ${dimClass}`}
    >
      {/* Target Handle (Inbound) */}
      <Handle
        type="target"
        position={targetPos}
        id="target"
        className="!w-2.5 !h-2.5 !bg-[#2E7D54] dark:!bg-[#34A874] !border-2 !border-surface dark:!border-[#131B24] transition-all"
      />

      {/* Subtle Tinted Header Strip: Dot + Icon + Category Label + Status Pill */}
      <div className={`px-3 py-2 border-b border-border/55 dark:border-white/5 ${categoryStyle.headerTintClass} flex items-center justify-between gap-1.5 min-w-0`}>
        <div className="flex items-center gap-1.5 min-w-0">
          <div className={`w-5 h-5 rounded-md ${categoryStyle.iconBgClass} flex items-center justify-center shrink-0`}>
            {getNodeIcon(categoryStyle, nodeData.type)}
          </div>
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${categoryStyle.dotClass}`} />
          <span className={`text-[10px] font-bold uppercase tracking-wider truncate ${categoryStyle.labelTextClass}`}>
            {roleBadgeLabel}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isImpactTarget && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-[#C26A3D] text-white dark:bg-[#4A2511] dark:text-[#FDBA74]">
              Selected
            </span>
          )}
          {isImpactDirect && !isImpactTarget && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-[#C26A3D]/15 text-[#9B4922] dark:bg-[#3A2013] dark:text-[#FB923C]">
              Direct Connection
            </span>
          )}
          {isImpactTransitive && !isImpactDirect && !isImpactTarget && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-amber-500/15 text-amber-800 dark:bg-[#3A280A] dark:text-[#FCD34D]">
              Indirect Connection
            </span>
          )}
          {nodeData.isCycle && (
            <span
              title="This project part belongs to a circular dependency"
              className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#FDF1EF] text-[#B33929] border border-[#F0C8C2] dark:bg-[#3B1915] dark:text-[#FCA5A5] dark:border-[#632C25] flex items-center gap-0.5"
            >
              <AlertTriangle className="w-2.5 h-2.5" />
              <span>Circular</span>
            </span>
          )}
          {nodeData.isIsolated && !nodeData.isEntryPoint && !nodeData.isCycle && !isImpactTarget && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-surface/80 text-text-secondary border border-border/70 dark:bg-[#243028] dark:border-[#34443A] dark:text-[#A9B9AE]">
              Standalone
            </span>
          )}
        </div>
      </div>

      {/* Card Body */}
      <div className="p-3">
        {/* Node Name & Area Path */}
        <div className="min-w-0 mb-2">
          <div className="text-[14px] font-bold text-text-primary dark:text-white truncate leading-tight" title={nodeData.name}>
            {nodeData.name}
          </div>
          <div className="text-[11px] text-text-secondary dark:text-[#A8B9AE] font-mono truncate mt-0.5" title={nodeData.path}>
            {nodeData.path}
          </div>
        </div>

        {/* Node Stats Row: Files & Human-Readable Connections */}
        <div className="flex items-center justify-between pt-2 border-t border-border/75 dark:border-white/10 text-[11px] font-sans">
          <span className="font-semibold text-text-secondary dark:text-[#D5DFD8]">
            {nodeData.filesCount} {nodeData.filesCount === 1 ? 'file' : 'files'}
          </span>

          <span className="text-[10px] font-medium text-text-secondary dark:text-[#B5C6BB]">
            Used by: {nodeData.fanIn} · Uses: {nodeData.fanOut}
          </span>
        </div>

        {/* Drill-down prompt if sub-modules exist */}
        {nodeData.hasDrillDown && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              nodeData.onDrillDown?.(nodeData.path);
            }}
            className="mt-2 pt-1.5 border-t border-dashed border-border/70 dark:border-white/10 flex items-center justify-between text-[11px] text-forest dark:text-[#86EFAC] hover:underline cursor-pointer group"
          >
            <span className="font-medium flex items-center gap-1">
              <FolderGit2 className="w-3 h-3 shrink-0" />
              <span>Explore area</span>
            </span>
            <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
          </div>
        )}
      </div>

      {/* Source Handle (Outbound) */}
      <Handle
        type="source"
        position={sourcePos}
        id="source"
        className="!w-2.5 !h-2.5 !bg-[#2E7D54] dark:!bg-[#34A874] !border-2 !border-surface dark:!border-[#131B24] transition-all"
      />
    </div>
  );
});
