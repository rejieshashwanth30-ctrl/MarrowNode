'use client';

import React, { memo, useState } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  EdgeProps,
} from '@xyflow/react';
import type { NormalizedGraphEdge } from '@/lib/analysis/architecture-graph-model';

export interface ArchitectureEdgeData extends NormalizedGraphEdge {
  isOutboundFromSelected?: boolean;
  isInboundToSelected?: boolean;
  isImpactDirect?: boolean;
  isImpactTransitive?: boolean;
  isDimmed?: boolean;
  showLabelAlways?: boolean;
  isExternal?: boolean;
  [key: string]: any;
}

export const ArchitectureEdgeComponent = memo(function ArchitectureEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style = {},
  markerEnd,
  data,
  selected,
}: EdgeProps) {
  const [isHovered, setIsHovered] = useState(false);

  const edgeData = data as ArchitectureEdgeData | undefined;
  const isOutbound = edgeData?.isOutboundFromSelected;
  const isInbound = edgeData?.isInboundToSelected;
  const isImpactDirect = edgeData?.isImpactDirect;
  const isImpactTransitive = edgeData?.isImpactTransitive;
  const isDimmed = edgeData?.isDimmed;
  const isCycle = edgeData?.isCycle;
  const isExternal = edgeData?.isExternal;
  const showLabel =
    Boolean(edgeData?.showLabelAlways) ||
    Boolean(selected) ||
    Boolean(isOutbound) ||
    Boolean(isInbound) ||
    Boolean(isImpactDirect) ||
    isHovered;

  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 14,
    offset: 22,
  });

  // Muted, accessible edge stroke colors across light and dark canvases
  let strokeColor = '#4C7C62'; // default internal dependency (muted forest sage)
  let strokeWidth = 1.8;

  if (isImpactDirect || isInbound) {
    strokeColor = '#D97742'; // muted copper-orange for "Used by" & direct impact
    strokeWidth = 2.65;
  } else if (selected || isOutbound) {
    strokeColor = '#34A874'; // clear emerald green for "Depends on"
    strokeWidth = 2.65;
  } else if (isImpactTransitive) {
    strokeColor = '#D4942A'; // warm amber for indirect impact
    strokeWidth = 2.2;
  } else if (isCycle) {
    strokeColor = '#C94A38'; // warning terracotta-red for circular dependency
    strokeWidth = 2.2;
  } else if (isExternal) {
    strokeColor = '#7B8794'; // neutral gray dashed for external package
    strokeWidth = 1.6;
  }

  if (isHovered && !isDimmed) {
    strokeWidth = Math.max(strokeWidth, 2.5);
  }

  const customStyle: React.CSSProperties = {
    ...style,
    stroke: strokeColor,
    strokeWidth,
    opacity: isDimmed ? 0.2 : isHovered ? 1 : 0.9,
    transition: 'stroke 180ms ease, stroke-width 180ms ease, opacity 180ms ease',
    strokeDasharray: isCycle ? '6 4' : isImpactTransitive ? '5 3' : isExternal ? '4 4' : undefined,
  };

  const rawRel = edgeData?.relationship || 'imports';
  const relationshipLabel =
    isInbound || isImpactDirect
      ? 'used by'
      : rawRel === 'imports' || rawRel === 'uses' || rawRel === 'calls'
      ? 'depends on'
      : rawRel === 're-exports'
      ? 'shares'
      : rawRel === 'type-only'
      ? 'types'
      : rawRel === 'configures'
      ? 'sets up'
      : rawRel;
  const connectionCountText =
    edgeData?.connectionCount && edgeData.connectionCount > 1
      ? ` (${edgeData.connectionCount})`
      : '';

  const tooltipText =
    edgeData?.evidence ||
    (edgeData?.symbols && edgeData.symbols.length > 0
      ? `Uses: ${edgeData.symbols.join(', ')}`
      : `${edgeData?.source} depends on ${edgeData?.target}`);

  return (
    <>
      <g
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <BaseEdge
          id={id}
          path={edgePath}
          markerEnd={markerEnd}
          style={customStyle}
          interactionWidth={22}
        />
      </g>
      {showLabel && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: 'all',
            }}
            className="nodrag nopan"
          >
            <div
              onMouseEnter={() => setIsHovered(true)}
              onMouseLeave={() => setIsHovered(false)}
              className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-medium leading-none border shadow-xs select-none backdrop-blur-xs transition-opacity cursor-help ${
                isOutbound
                  ? 'bg-[#2E7D54] text-white border-[#2E7D54] dark:bg-[#163626] dark:border-[#34A874] dark:text-[#6EE7B7]'
                  : isInbound || isImpactDirect
                  ? 'bg-[#C26A3D] text-white border-[#C26A3D] dark:bg-[#3A2013] dark:border-[#D97742] dark:text-[#FDBA74]'
                  : isCycle
                  ? 'bg-[#B84130] text-white border-[#B84130] dark:bg-[#3B1915] dark:border-[#C94A38] dark:text-[#FCA5A5]'
                  : isImpactTransitive
                  ? 'bg-amber-600 text-white border-amber-500 dark:bg-[#3A2608] dark:border-[#D4942A] dark:text-[#FDE68A]'
                  : isExternal
                  ? 'bg-slate-600 text-white border-slate-500 dark:bg-[#1F252C] dark:border-slate-500 dark:text-slate-200'
                  : 'bg-surface/95 text-text-secondary border-border dark:bg-[#18221C]/95 dark:border-[#3A4D41] dark:text-[#DCE5DF]'
              }`}
              title={tooltipText}
            >
              {relationshipLabel}
              {connectionCountText}
            </div>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
