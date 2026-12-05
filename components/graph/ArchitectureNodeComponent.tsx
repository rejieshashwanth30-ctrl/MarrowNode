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
  Code2,
  Box,
} from 'lucide-react';
import type { NormalizedGraphNode } from '@/lib/analysis/architecture-graph-model';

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

function formatHumanRoleLabel(type: string, isEntryPoint: boolean, isExternal?: boolean): string {
  if (isExternal) return 'EXTERNAL PACKAGE';
  if (type === 'Root') return 'PROJECT ROOT';
  if (isEntryPoint) return 'STARTING POINT';
  const lower = (type || '').toLowerCase();
  if (lower.includes('db') || lower.includes('database') || lower.includes('prisma') || lower.includes('model')) {
    return 'DATABASE AREA';
  }
  if (lower.includes('component') || lower.includes('ui') || lower.includes('view')) {
    return 'UI COMPONENTS';
  }
  if (lower.includes('service') || lower.includes('auth') || lower.includes('core')) {
    return 'CORE LOGIC';
  }
  if (lower.includes('util') || lower.includes('helper') || lower.includes('common')) {
    return 'SHARED UTILITIES';
  }
  if (lower.includes('test')) return 'TESTS';
  if (lower.includes('asset') || lower.includes('public')) return 'ASSETS';
  if (lower.includes('file')) return 'FILE';
  return 'PROJECT AREA';
}

function getNodeIcon(type: string, isEntryPoint: boolean, isExternal?: boolean) {
  if (isExternal) {
    return <ExternalLink className="w-3.5 h-3.5 text-text-muted dark:text-[#9AC6A7]" />;
  }
  if (type === 'Root') {
    return <Box className="w-4 h-4 text-forest dark:text-[#9AC6A7]" />;
  }
  if (isEntryPoint) {
    return <Terminal className="w-3.5 h-3.5 text-forest dark:text-[#9AC6A7]" />;
  }
  const lower = (type || '').toLowerCase();
  if (lower.includes('db') || lower.includes('database') || lower.includes('prisma') || lower.includes('model')) {
    return <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34D399]" />;
  }
  if (lower.includes('api') || lower.includes('route') || lower.includes('server')) {
    return <Server className="w-3.5 h-3.5 text-forest dark:text-[#9AC6A7]" />;
  }
  if (lower.includes('component') || lower.includes('ui') || lower.includes('view')) {
    return <Component className="w-3.5 h-3.5 text-teal-600 dark:text-[#2DD4BF]" />;
  }
  if (lower.includes('auth') || lower.includes('security') || lower.includes('service')) {
    return <Shield className="w-3.5 h-3.5 text-copper dark:text-[#E69E7B]" />;
  }
  if (lower.includes('util') || lower.includes('helper') || lower.includes('common')) {
    return <Layers className="w-3.5 h-3.5 text-text-muted dark:text-[#A1A1AA]" />;
  }
  if (lower.includes('file')) {
    return <FileCode className="w-3.5 h-3.5 text-forest dark:text-[#9AC6A7]" />;
  }
  return <Layers className="w-3.5 h-3.5 text-forest dark:text-[#9AC6A7]" />;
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

  // Distinct high-contrast border & ring classes based on selection, impact, search, and role
  let borderRingClass =
    'border-border-strong dark:border-[#3A4D41] hover:border-forest dark:hover:border-[#9AC6A7]';

  if (isImpactTarget) {
    borderRingClass =
      'border-copper dark:border-[#FB923C] ring-2 ring-copper/45 dark:ring-[#FB923C]/45 shadow-lg';
  } else if (isImpactDirect) {
    borderRingClass =
      'border-copper/85 dark:border-[#F59E0B] ring-2 ring-copper/30 dark:ring-[#F59E0B]/35 shadow-md';
  } else if (isImpactTransitive) {
    borderRingClass =
      'border-amber-500/80 dark:border-[#FBBF24] ring-1.5 ring-amber-500/25 dark:ring-[#FBBF24]/30';
  } else if (isSelected) {
    borderRingClass =
      'border-forest dark:border-[#34D399] ring-2 ring-forest/40 dark:ring-[#34D399]/40 shadow-lg';
  } else if (isSearchMatch) {
    borderRingClass =
      'border-forest dark:border-[#6EE7B7] ring-2 ring-forest/35 dark:ring-[#6EE7B7]/35 shadow-md';
  } else if (isDirectTarget) {
    borderRingClass =
      'border-forest dark:border-[#34D399] ring-1.5 ring-forest/30 dark:ring-[#34D399]/35';
  } else if (isDirectSource) {
    borderRingClass =
      'border-copper dark:border-[#FB923C] ring-1.5 ring-copper/30 dark:ring-[#FB923C]/35';
  } else if (nodeData.isEntryPoint) {
    borderRingClass =
      'border-forest/70 dark:border-[#689A78] hover:border-forest dark:hover:border-[#9AC6A7]';
  } else if (isExternal) {
    borderRingClass =
      'border-dashed border-border-strong dark:border-[#496050] hover:border-forest dark:hover:border-[#9AC6A7]';
  }

  const dimClass = isDimmed ? 'opacity-35 hover:opacity-85' : 'opacity-100';

  // 1. ROOT PROJECT NODE (Large, distinctive, prominent)
  if (isRoot) {
    return (
      <div
        className={`relative w-[300px] rounded-2xl border-2 bg-gradient-to-b from-surface to-surface-subtle dark:from-[#1F3126] dark:to-[#152019] p-4 shadow-md font-sans transition-all duration-200 select-none ${borderRingClass} ${dimClass}`}
      >
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-forest/15 dark:bg-[#243B2C] flex items-center justify-center shrink-0 text-forest dark:text-[#9AC6A7]">
              <Box className="w-3.5 h-3.5" />
            </div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-forest dark:text-[#9AC6A7]">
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
          className="!w-3 !h-3 !bg-forest dark:!bg-[#34D399] !border-2 !border-surface dark:!border-[#152019] transition-all"
        />
      </div>
    );
  }

  // 2. EXTERNAL DEPENDENCY NODE (Distinctive dashed styling)
  if (isExternal) {
    return (
      <div
        className={`relative w-[224px] rounded-xl border border-dashed bg-surface dark:bg-[#17211B] p-3 shadow-xs font-sans transition-all duration-200 select-none ${borderRingClass} ${dimClass}`}
      >
        <Handle
          type="target"
          position={targetPos}
          id="target"
          className="!w-2.5 !h-2.5 !bg-forest dark:!bg-[#88A892] !border-2 !border-surface dark:!border-[#17211B]"
        />

        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-6 h-6 rounded-md bg-surface-muted dark:bg-[#233229] flex items-center justify-center shrink-0">
            <ExternalLink className="w-3.5 h-3.5 text-forest dark:text-[#9AC6A7]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] text-text-muted dark:text-[#9FB3A6] uppercase tracking-wider font-bold">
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
          className="!w-2.5 !h-2.5 !bg-forest dark:!bg-[#88A892] !border-2 !border-surface dark:!border-[#17211B]"
        />
      </div>
    );
  }

  // 3. FILE NODE (Clean, readable, code-focused)
  if (isFile) {
    return (
      <div
        className={`relative w-[246px] rounded-xl border bg-surface dark:bg-[#18221C] p-3 shadow-xs font-sans transition-all duration-200 select-none ${borderRingClass} ${dimClass}`}
      >
        <Handle
          type="target"
          position={targetPos}
          id="target"
          className="!w-2.5 !h-2.5 !bg-forest dark:!bg-[#34D399] !border-2 !border-surface dark:!border-[#18221C]"
        />

        <div className="flex items-center justify-between gap-2 mb-1 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="w-5 h-5 rounded bg-forest/10 dark:bg-[#233329] flex items-center justify-center shrink-0">
              <FileCode className="w-3.5 h-3.5 text-forest dark:text-[#9AC6A7]" />
            </div>
            <span className="text-[13px] font-bold text-text-primary dark:text-white truncate" title={nodeData.name}>
              {nodeData.name}
            </span>
          </div>

          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-surface-muted text-text-secondary dark:bg-[#24322A] dark:text-[#C5D1C8]">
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
          className="!w-2.5 !h-2.5 !bg-forest dark:!bg-[#34D399] !border-2 !border-surface dark:!border-[#18221C]"
        />
      </div>
    );
  }

  // 4. ARCHITECTURE / MODULE NODE (Standard functional area)
  const cardWidthClass = nodeData.isEntryPoint ? 'w-[272px]' : 'w-[264px]';

  return (
    <div
      className={`relative ${cardWidthClass} rounded-xl border bg-surface dark:bg-[#18221C] p-3.5 shadow-sm font-sans transition-all duration-200 select-none ${borderRingClass} ${dimClass}`}
    >
      {/* Target Handle (Inbound) */}
      <Handle
        type="target"
        position={targetPos}
        id="target"
        className="!w-2.5 !h-2.5 !bg-forest dark:!bg-[#34D399] !border-2 !border-surface dark:!border-[#18221C] transition-all"
      />

      {/* Node Header Row: Icon + Type Badge + Status Indicator */}
      <div className="flex items-center justify-between gap-1.5 mb-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="w-5 h-5 rounded-md bg-forest/10 dark:bg-[#233329] flex items-center justify-center shrink-0">
            {getNodeIcon(nodeData.type, nodeData.isEntryPoint, false)}
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted dark:text-[#98ABA0] truncate">
            {formatHumanRoleLabel(nodeData.type, nodeData.isEntryPoint, false)}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isImpactTarget && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-copper text-white dark:bg-[#4A2511] dark:text-[#FDBA74]">
              Selected
            </span>
          )}
          {isImpactDirect && !isImpactTarget && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-copper/15 text-copper dark:bg-[#3A2013] dark:text-[#FB923C]">
              Direct Connection
            </span>
          )}
          {isImpactTransitive && !isImpactDirect && !isImpactTarget && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-amber-500/15 text-amber-700 dark:bg-[#3A280A] dark:text-[#FCD34D]">
              Indirect Connection
            </span>
          )}
          {nodeData.isEntryPoint && !isImpactTarget && !isImpactDirect && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-forest/15 text-forest dark:bg-[#22392B] dark:text-[#6EE7B7] flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-forest dark:bg-[#34D399]" />
              <span>Starting Point</span>
            </span>
          )}
          {nodeData.isCycle && (
            <span
              title="This project area is part of a circular dependency"
              className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-copper/15 text-copper dark:bg-[#382115] dark:text-[#FB923C] flex items-center gap-0.5"
            >
              <AlertTriangle className="w-2.5 h-2.5" />
              <span>Circular</span>
            </span>
          )}
          {nodeData.isIsolated && !nodeData.isEntryPoint && !isImpactTarget && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-surface-muted text-text-secondary dark:bg-[#243028] dark:text-[#A9B9AE]">
              Standalone
            </span>
          )}
        </div>
      </div>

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
      <div className="flex items-center justify-between pt-2 border-t border-border/80 dark:border-[#2E3E34] text-[11px] font-sans">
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
          className="mt-2 pt-1.5 border-t border-dashed border-border/70 dark:border-[#2E3E34] flex items-center justify-between text-[11px] text-forest dark:text-[#86EFAC] hover:underline cursor-pointer group"
        >
          <span className="font-medium flex items-center gap-1">
            <FolderGit2 className="w-3 h-3 shrink-0" />
            <span>Explore area</span>
          </span>
          <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
        </div>
      )}

      {/* Source Handle (Outbound) */}
      <Handle
        type="source"
        position={sourcePos}
        id="source"
        className="!w-2.5 !h-2.5 !bg-forest dark:!bg-[#34D399] !border-2 !border-surface dark:!border-[#18221C] transition-all"
      />
    </div>
  );
});
