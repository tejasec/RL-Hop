import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NodeSnapshot } from '../sim/simulator';
import {
  ALL_NEIGHBORS,
  NETWORK_EDGES,
  NetworkEdge,
  NodeId,
  QUEUE_CAPACITY,
  ROUTER_NODES,
  formatEdgeLabel,
  getEdgeBetween,
} from '../sim/topology';
import { InfoTooltip, useHoverGuidesEnabled } from './InfoTooltip';
import {
  EdgeStyleOption,
  LAYOUT_COORDINATES,
  LayoutPresetOption,
  NodeShapeOption,
  StyleConfig,
  StyleMenu,
} from './StyleMenu';

export type PlaybackSpeed = 0.5 | 1 | 2;
export type TopologyViewMode = 'overlay' | 'split';

export type HighlightedGraphTarget =
  | { type: 'edge'; edgeId: string }
  | { type: 'node'; nodeId: NodeId }
  | { type: 'route'; nodes: NodeId[] }
  | null;

interface TopologyCardProps {
  qPath: NodeId[];
  dijkstraPath: NodeId[];
  failedLinks: string[];
  flappingLinks: string[];
  reachable: boolean;
  dijkstraRecomputing: boolean;
  dijkstraDrops: number;
  nodes: Record<NodeId, NodeSnapshot>;
  tick: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  styleConfig: StyleConfig;
  isHoveringExplanation: boolean;
  highlightedTarget: HighlightedGraphTarget;
  onChangeStyleConfig: (next: StyleConfig) => void;
  onTogglePlay: () => void;
  onStepTick: () => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
  onToggleEdge: (edgeId: string) => void;
}

interface ShockwaveBurst {
  key: number;
  x: number;
  y: number;
}

interface ShatterBurst {
  key: number;
  x: number;
  y: number;
}

interface SvgHoverTip {
  text: string;
  left: number;
  top: number;
  above: boolean;
}

const SVG_WIDTH = 280;
const SVG_HEIGHT = 155;
const HOP_DURATION_MS = 1100;
const PACKETS_PER_STREAM = 1;
const TRAIL_LENGTH_UNITS = 18;

const SPARK_OFFSETS: Array<{ dx: string; dy: string }> = [
  { dx: '-8px', dy: '-8px' },
  { dx: '8px', dy: '-8px' },
  { dx: '-8px', dy: '8px' },
  { dx: '8px', dy: '8px' },
];

function nodePosForLayout(
  id: NodeId,
  preset: LayoutPresetOption
): { x: number; y: number } {
  const coords = LAYOUT_COORDINATES[preset][id];
  return {
    x: (coords.xPct / 100) * SVG_WIDTH,
    y: (coords.yPct / 100) * SVG_HEIGHT,
  };
}

function buildEdgePathD(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  edgeStyle: EdgeStyleOption
): string {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;

  if (edgeStyle === 'curved') {
    const midY = (p1.y + p2.y) / 2;
    const isCenterHorizontal =
      Math.abs(dy) < 2 && Math.abs(midY - SVG_HEIGHT / 2) < 4;
    if (isCenterHorizontal) {
      return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} L ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
    }
    const bow = midY < SVG_HEIGHT / 2 ? -12 : 12;
    const c1x = p1.x + dx * 0.42;
    const c1y = p1.y + bow;
    const c2x = p1.x + dx * 0.58;
    const c2y = p2.y + bow;
    return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }

  if (edgeStyle === 'circuit') {
    if (Math.abs(dx) < 2 || Math.abs(dy) < 2) {
      return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} L ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
    }
    const elbowX = p1.x + dx * 0.5;
    return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} L ${elbowX.toFixed(2)} ${p1.y.toFixed(2)} L ${elbowX.toFixed(2)} ${p2.y.toFixed(2)} L ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }

  return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} L ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
}

function edgeVisualMidpoint(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  edgeStyle: EdgeStyleOption
): { x: number; y: number } {
  const dy = p2.y - p1.y;
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;

  if (edgeStyle === 'curved') {
    const isCenterHorizontal =
      Math.abs(dy) < 2 && Math.abs(midY - SVG_HEIGHT / 2) < 4;
    if (!isCenterHorizontal) {
      const bow = midY < SVG_HEIGHT / 2 ? -12 : 12;
      return { x: midX, y: midY + bow * 0.75 };
    }
  }
  return { x: midX, y: midY };
}

function isEdgeInPath(edgeId: string, path: NodeId[]): boolean {
  for (let i = 0; i < path.length - 1; i++) {
    const e = getEdgeBetween(path[i], path[i + 1]);
    if (e && e.id === edgeId) return true;
  }
  return false;
}

function isTargetEdgeHighlighted(
  edgeId: string,
  target: HighlightedGraphTarget
): boolean {
  if (!target) return false;
  if (target.type === 'edge') return target.edgeId === edgeId;
  if (target.type === 'route') return isEdgeInPath(edgeId, target.nodes);
  return false;
}

function isTargetNodeHighlighted(
  nodeId: NodeId,
  target: HighlightedGraphTarget
): boolean {
  if (!target) return false;
  if (target.type === 'node') return target.nodeId === nodeId;
  if (target.type === 'route') return target.nodes.includes(nodeId);
  return false;
}

function polygonPoints(
  cx: number,
  cy: number,
  radius: number,
  sides: number,
  startDeg: number
): string {
  const pts: string[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = ((startDeg + (i * 360) / sides) * Math.PI) / 180;
    pts.push(
      `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`
    );
  }
  return pts.join(' ');
}

function computePacketOnSvgPaths(
  path: NodeId[],
  progressNorm: number,
  laneOffsetPx: number,
  failedSet: Set<string>,
  dropAtFailure: boolean,
  edgePathRefs: Record<string, SVGPathElement | null>,
  layoutPreset: LayoutPresetOption
): { hx: number; hy: number; tx: number; ty: number; visible: boolean } {
  if (path.length < 2) {
    return { hx: 0, hy: 0, tx: 0, ty: 0, visible: false };
  }

  const hops = path.length - 1;
  const safeNorm = ((progressNorm % 1) + 1) % 1;
  const scaled = safeNorm * hops;
  const hopIdx = Math.max(0, Math.min(hops - 1, Math.floor(scaled)));
  const t = scaled - hopIdx;

  const fromId = path[hopIdx];
  const toId = path[hopIdx + 1];
  if (!fromId || !toId) {
    return { hx: 0, hy: 0, tx: 0, ty: 0, visible: false };
  }

  const edge = getEdgeBetween(fromId, toId);
  if (!edge) {
    return { hx: 0, hy: 0, tx: 0, ty: 0, visible: false };
  }

  if (dropAtFailure && failedSet.has(edge.id) && t > 0.45) {
    return { hx: 0, hy: 0, tx: 0, ty: 0, visible: false };
  }
  if (dropAtFailure && failedSet.size > 0) {
    for (let i = 0; i < hopIdx; i++) {
      const prevEdge = getEdgeBetween(path[i], path[i + 1]);
      if (prevEdge && failedSet.has(prevEdge.id)) {
        return { hx: 0, hy: 0, tx: 0, ty: 0, visible: false };
      }
    }
  }

  const pathEl = edgePathRefs[edge.id];
  if (pathEl && typeof pathEl.getTotalLength === 'function') {
    const totalLen = pathEl.getTotalLength();
    if (totalLen > 0.5) {
      const forward = edge.from === fromId;
      const headDist = forward ? t * totalLen : (1 - t) * totalLen;
      const d0 = Math.max(0, headDist - 0.8);
      const d1 = Math.min(totalLen, headDist + 0.8);
      const pA = pathEl.getPointAtLength(d0);
      const pB = pathEl.getPointAtLength(d1);
      const rawDx = pB.x - pA.x;
      const rawDy = pB.y - pA.y;
      const segLen = Math.hypot(rawDx, rawDy) || 1;
      const dirSign = forward ? 1 : -1;
      const ux = (rawDx / segLen) * dirSign;
      const uy = (rawDy / segLen) * dirSign;
      const nx = -uy;
      const ny = ux;

      const headPt = pathEl.getPointAtLength(headDist);
      const trailLen = Math.min(TRAIL_LENGTH_UNITS, Math.max(2, t * totalLen));
      const rawTailDist = forward ? headDist - trailLen : headDist + trailLen;
      const clampedTailDist = Math.max(0, Math.min(totalLen, rawTailDist));
      const tailPt = pathEl.getPointAtLength(clampedTailDist);

      return {
        hx: headPt.x + nx * laneOffsetPx,
        hy: headPt.y + ny * laneOffsetPx,
        tx: tailPt.x + nx * laneOffsetPx,
        ty: tailPt.y + ny * laneOffsetPx,
        visible: true,
      };
    }
  }

  // Fallback linear interpolation if path ref isn't ready
  const p1 = nodePosForLayout(fromId, layoutPreset);
  const p2 = nodePosForLayout(toId, layoutPreset);
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const hx = p1.x + dx * t + nx * laneOffsetPx;
  const hy = p1.y + dy * t + ny * laneOffsetPx;
  const trail = Math.min(TRAIL_LENGTH_UNITS, Math.max(2, len * t));
  return {
    hx,
    hy,
    tx: hx - ux * trail,
    ty: hy - uy * trail,
    visible: true,
  };
}

function findBottleneckPoint(
  dijkstraPath: NodeId[],
  failedLinks: string[],
  layoutPreset: LayoutPresetOption
): { x: number; y: number } | null {
  if (failedLinks.length === 0) return null;
  const failedSet = new Set(failedLinks);
  for (let i = 0; i < dijkstraPath.length - 1; i++) {
    const e = getEdgeBetween(dijkstraPath[i], dijkstraPath[i + 1]);
    if (e && failedSet.has(e.id)) {
      const p1 = nodePosForLayout(dijkstraPath[i], layoutPreset);
      const p2 = nodePosForLayout(dijkstraPath[i + 1], layoutPreset);
      return {
        x: p1.x + (p2.x - p1.x) * 0.45,
        y: p1.y + (p2.y - p1.y) * 0.45,
      };
    }
  }
  return null;
}

function NodeShapeGroup({
  shape,
  x,
  y,
  activeSegments,
  arcColor,
  nodeStroke,
  isSelected,
  isSyncedNode,
  isHighAndAnimated,
}: {
  shape: NodeShapeOption;
  x: number;
  y: number;
  activeSegments: number;
  arcColor: string;
  nodeStroke: string;
  isSelected: boolean;
  isSyncedNode: boolean;
  isHighAndAnimated: boolean;
}) {
  const strokeW = isSelected || isSyncedNode ? 1.8 : 1;
  const trackDash = '30 3';

  const renderPerimeterShape = (
    radius: number,
    stroke: string,
    width: number,
    fill: string,
    dashArray?: string,
    dashOffset?: number
  ) => {
    if (shape === 'circle') {
      return (
        <circle
          cx={x}
          cy={y}
          r={radius}
          fill={fill}
          stroke={stroke}
          strokeWidth={width}
          pathLength={dashArray ? 99 : undefined}
          strokeDasharray={dashArray}
          strokeDashoffset={dashOffset}
          strokeLinecap={dashArray ? 'round' : undefined}
          transform={dashArray ? `rotate(-90 ${x} ${y})` : undefined}
          className="pointer-events-none"
        />
      );
    }
    if (shape === 'hexagon') {
      return (
        <polygon
          points={polygonPoints(x, y, radius + 0.8, 6, -60)}
          fill={fill}
          stroke={stroke}
          strokeWidth={width}
          pathLength={dashArray ? 99 : undefined}
          strokeDasharray={dashArray}
          strokeDashoffset={dashOffset}
          strokeLinejoin="round"
          className="pointer-events-none"
        />
      );
    }
    if (shape === 'diamond') {
      return (
        <polygon
          points={polygonPoints(x, y, radius + 1.8, 4, -90)}
          fill={fill}
          stroke={stroke}
          strokeWidth={width}
          pathLength={dashArray ? 99 : undefined}
          strokeDasharray={dashArray}
          strokeDashoffset={dashOffset}
          strokeLinejoin="round"
          className="pointer-events-none"
        />
      );
    }
    // Switch Chip (rounded square)
    const half = radius - 0.3;
    return (
      <rect
        x={x - half}
        y={y - half}
        width={half * 2}
        height={half * 2}
        rx={radius > 10 ? 3.2 : 2.2}
        fill={fill}
        stroke={stroke}
        strokeWidth={width}
        pathLength={dashArray ? 99 : undefined}
        strokeDasharray={dashArray}
        strokeDashoffset={dashOffset}
        className="pointer-events-none"
      />
    );
  };

  return (
    <>
      {isSyncedNode && renderPerimeterShape(15.5, '#4A9EFF', 1.5, 'none')}

      {isHighAndAnimated && (
        <circle
          cx={x}
          cy={y}
          r={11}
          fill="none"
          stroke="#EB5757"
          strokeWidth={1.2}
          className="animate-node-ripple pointer-events-none"
        />
      )}

      {/* Subtle hardware pins on Switch Chip */}
      {shape === 'chip' && (
        <g className="pointer-events-none" stroke="#5E5E58" strokeWidth={1.2}>
          <line x1={x - 6} y1={y - 10.6} x2={x - 6} y2={y - 9} />
          <line x1={x + 6} y1={y - 10.6} x2={x + 6} y2={y - 9} />
          <line x1={x - 6} y1={y + 9} x2={x - 6} y2={y + 10.6} />
          <line x1={x + 6} y1={y + 9} x2={x + 6} y2={y + 10.6} />
        </g>
      )}

      {/* Outer segmented queue track */}
      {renderPerimeterShape(12.5, '#383835', 1.6, 'none', trackDash, 0)}

      {/* Active queue segments */}
      {activeSegments > 0 &&
        Array.from({ length: activeSegments }).map((_, segIdx) => (
          <g key={`seg-${segIdx}`}>
            {renderPerimeterShape(
              12.5,
              arcColor,
              1.75,
              'none',
              '30 99',
              -segIdx * 33
            )}
          </g>
        ))}

      {/* Inner router node body */}
      {renderPerimeterShape(9.2, nodeStroke, strokeW, '#1C1C1A')}
    </>
  );
}

interface GraphCanvasProps {
  streamMode: 'both' | 'q' | 'dijkstra';
  label?: string;
  labelTooltip?: string;
  labelAccent?: string;
  qPath: NodeId[];
  dijkstraPath: NodeId[];
  failedLinks: string[];
  flappingLinks: string[];
  dijkstraRecomputing: boolean;
  nodes: Record<NodeId, NodeSnapshot>;
  tick: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  styleConfig: StyleConfig;
  isReadingFocus: boolean;
  highlightedTarget: HighlightedGraphTarget;
  selectedNodeId: NodeId | null;
  shockwave: ShockwaveBurst | null;
  shatterBursts: ShatterBurst[];
  onToggleEdge: (edgeId: string) => void;
  onSelectNode: (nodeId: NodeId) => void;
}

function TopologyGraphCanvas({
  streamMode,
  label,
  labelTooltip,
  labelAccent,
  qPath,
  dijkstraPath,
  failedLinks,
  flappingLinks,
  dijkstraRecomputing,
  nodes,
  tick,
  isPlaying,
  speed,
  styleConfig,
  isReadingFocus,
  highlightedTarget,
  selectedNodeId,
  shockwave,
  shatterBursts,
  onToggleEdge,
  onSelectNode,
}: GraphCanvasProps) {
  const uid = useId().replace(/:/g, '');
  const hoverGuidesEnabled = useHoverGuidesEnabled();

  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [svgTip, setSvgTip] = useState<SvgHoverTip | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ x: number; y: number } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const edgePathRefs = useRef<Record<string, SVGPathElement | null>>({});
  const hoverTimerRef = useRef<number | null>(null);

  const qCoreRefs = useRef<Array<SVGCircleElement | null>>([]);
  const qGlowRefs = useRef<Array<SVGCircleElement | null>>([]);
  const qTrailRefs = useRef<Array<SVGLineElement | null>>([]);
  const qGradRefs = useRef<Array<SVGLinearGradientElement | null>>([]);

  const dCoreRefs = useRef<Array<SVGCircleElement | null>>([]);
  const dGlowRefs = useRef<Array<SVGCircleElement | null>>([]);
  const dTrailRefs = useRef<Array<SVGLineElement | null>>([]);
  const dGradRefs = useRef<Array<SVGLinearGradientElement | null>>([]);

  const simElapsedRef = useRef<number>(0);
  const prevTickRef = useRef<number>(tick);

  const stateRef = useRef({
    qPath,
    dijkstraPath,
    failedLinks,
    dijkstraRecomputing,
    isPlaying,
    speed,
    streamMode,
    layoutPreset: styleConfig.layoutPreset,
    calmMode: styleConfig.calmMode,
  });

  useEffect(() => {
    stateRef.current = {
      qPath,
      dijkstraPath,
      failedLinks,
      dijkstraRecomputing,
      isPlaying,
      speed,
      streamMode,
      layoutPreset: styleConfig.layoutPreset,
      calmMode: styleConfig.calmMode,
    };
  }, [
    qPath,
    dijkstraPath,
    failedLinks,
    dijkstraRecomputing,
    isPlaying,
    speed,
    streamMode,
    styleConfig.layoutPreset,
    styleConfig.calmMode,
  ]);

  useEffect(() => {
    if (!isPlaying && tick !== prevTickRef.current) {
      simElapsedRef.current += 250;
    }
    prevTickRef.current = tick;
  }, [tick, isPlaying]);

  useEffect(() => {
    if (!hoverGuidesEnabled) {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      setSvgTip(null);
    }
  }, [hoverGuidesEnabled]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  const scheduleSvgTooltip = (svgX: number, svgY: number, text: string) => {
    if (!hoverGuidesEnabled || !svgRef.current) return;
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
    }
    hoverTimerRef.current = window.setTimeout(() => {
      if (!svgRef.current) return;
      const ctm = svgRef.current.getScreenCTM();
      if (!ctm) return;
      const pt = new DOMPoint(svgX, svgY).matrixTransform(ctm);
      const clampedLeft = Math.max(128, Math.min(window.innerWidth - 128, pt.x));
      const above = pt.y > 82;
      setSvgTip({
        text,
        left: clampedLeft,
        top: above ? pt.y - 12 : pt.y + 16,
        above,
      });
    }, 250);
  };

  const clearSvgTooltip = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setSvgTip(null);
  };

  useEffect(() => {
    if (!selectedNodeId || !svgRef.current || !containerRef.current) {
      setPopoverPos(null);
      return;
    }
    const updatePos = () => {
      if (!svgRef.current || !containerRef.current || !selectedNodeId) return;
      const { x, y } = nodePosForLayout(selectedNodeId, styleConfig.layoutPreset);
      const ctm = svgRef.current.getScreenCTM();
      const rect = containerRef.current.getBoundingClientRect();
      if (!ctm) return;
      const pt = new DOMPoint(x, y).matrixTransform(ctm);
      const relX = pt.x - rect.left;
      const relY = pt.y - rect.top;
      setPopoverPos({
        x: Math.max(98, Math.min(rect.width - 98, relX)),
        y:
          relY > rect.height * 0.55
            ? Math.max(10, relY - 118)
            : Math.min(rect.height - 118, relY + 18),
      });
    };
    updatePos();
    window.addEventListener('resize', updatePos);
    return () => window.removeEventListener('resize', updatePos);
  }, [selectedNodeId, styleConfig.layoutPreset]);

  useEffect(() => {
    let rafId = 0;
    let lastNow = performance.now();

    const updateStreamPacket = (
      idx: number,
      pt: ReturnType<typeof computePacketOnSvgPaths>,
      coreRefs: React.MutableRefObject<Array<SVGCircleElement | null>>,
      glowRefs: React.MutableRefObject<Array<SVGCircleElement | null>>,
      trailRefs: React.MutableRefObject<Array<SVGLineElement | null>>,
      gradRefs: React.MutableRefObject<Array<SVGLinearGradientElement | null>>,
      glowOpacity: number
    ) => {
      const coreEl = coreRefs.current[idx];
      const glowEl = glowRefs.current[idx];
      const trailEl = trailRefs.current[idx];
      const gradEl = gradRefs.current[idx];

      if (!pt.visible) {
        coreEl?.setAttribute('opacity', '0');
        glowEl?.setAttribute('opacity', '0');
        trailEl?.setAttribute('opacity', '0');
        return;
      }

      const hxStr = pt.hx.toFixed(2);
      const hyStr = pt.hy.toFixed(2);
      const txStr = pt.tx.toFixed(2);
      const tyStr = pt.ty.toFixed(2);

      if (coreEl) {
        coreEl.setAttribute('cx', hxStr);
        coreEl.setAttribute('cy', hyStr);
        coreEl.setAttribute('opacity', '1');
      }
      if (glowEl) {
        glowEl.setAttribute('cx', hxStr);
        glowEl.setAttribute('cy', hyStr);
        glowEl.setAttribute('opacity', String(glowOpacity));
      }
      if (trailEl) {
        trailEl.setAttribute('x1', txStr);
        trailEl.setAttribute('y1', tyStr);
        trailEl.setAttribute('x2', hxStr);
        trailEl.setAttribute('y2', hyStr);
        trailEl.setAttribute('opacity', '1');
      }
      if (gradEl) {
        gradEl.setAttribute('x1', txStr);
        gradEl.setAttribute('y1', tyStr);
        gradEl.setAttribute('x2', hxStr);
        gradEl.setAttribute('y2', hyStr);
      }
    };

    const animate = (now: number) => {
      const dt = Math.max(0, Math.min(100, now - lastNow));
      lastNow = now;
      const {
        qPath: curQPath,
        dijkstraPath: curDPath,
        failedLinks: curFailed,
        dijkstraRecomputing: curRecomputing,
        isPlaying: playing,
        speed: curSpeed,
        streamMode: mode,
        layoutPreset: preset,
        calmMode: calm,
      } = stateRef.current;

      if (playing) {
        simElapsedRef.current += dt * curSpeed;
      }

      const elapsed = simElapsedRef.current;
      const failedSet = new Set(curFailed);
      const glowAlpha = calm ? 0.42 : 0.85;

      const qCycleMs = Math.max(1, curQPath.length - 1) * HOP_DURATION_MS;
      const dCycleMs = Math.max(1, curDPath.length - 1) * HOP_DURATION_MS;

      const qLaneOffset = mode === 'both' ? -2.4 : 0;
      const dLaneOffset = mode === 'both' ? 2.4 : 0;

      for (let i = 0; i < PACKETS_PER_STREAM; i++) {
        if (mode === 'both' || mode === 'q') {
          const qPhase = (elapsed / qCycleMs + i * 0.5) % 1;
          const qPt = computePacketOnSvgPaths(
            curQPath,
            qPhase,
            qLaneOffset,
            failedSet,
            false,
            edgePathRefs.current,
            preset
          );
          updateStreamPacket(
            i,
            qPt,
            qCoreRefs,
            qGlowRefs,
            qTrailRefs,
            qGradRefs,
            glowAlpha
          );
        }
        if (mode === 'both' || mode === 'dijkstra') {
          const dPhase = (elapsed / dCycleMs + i * 0.5 + 0.33) % 1;
          const dPt = computePacketOnSvgPaths(
            curDPath,
            dPhase,
            dLaneOffset,
            failedSet,
            curRecomputing,
            edgePathRefs.current,
            preset
          );
          updateStreamPacket(
            i,
            dPt,
            dCoreRefs,
            dGlowRefs,
            dTrailRefs,
            dGradRefs,
            glowAlpha
          );
        }
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const failedSet = new Set(failedLinks);
  const flappingSet = new Set(flappingLinks);

  const showQ = streamMode === 'both' || streamMode === 'q';
  const showD = streamMode === 'both' || streamMode === 'dijkstra';

  const selectedTelemetry = selectedNodeId ? nodes[selectedNodeId] : null;
  const activeRouteForPeek = streamMode === 'dijkstra' ? dijkstraPath : qPath;
  const chosenNextHopForSelected = (() => {
    if (!selectedNodeId) return null;
    const idx = activeRouteForPeek.indexOf(selectedNodeId);
    if (idx >= 0 && idx < activeRouteForPeek.length - 1) return activeRouteForPeek[idx + 1];
    return null;
  })();

  const glowFilterId = `packet-glow-${uid}`;
  const edgeGlowId = `edge-glow-${uid}`;

  // Helper to build directed path D along a traversed path edge (S -> T) for Directional Flow
  const directedEdgePathD = (edge: NetworkEdge, path: NodeId[]): string => {
    const pFrom = nodePosForLayout(edge.from, styleConfig.layoutPreset);
    const pTo = nodePosForLayout(edge.to, styleConfig.layoutPreset);
    for (let i = 0; i < path.length - 1; i++) {
      if (path[i] === edge.from && path[i + 1] === edge.to) {
        return buildEdgePathD(pFrom, pTo, styleConfig.edgeStyle);
      }
      if (path[i] === edge.to && path[i + 1] === edge.from) {
        return buildEdgePathD(pTo, pFrom, styleConfig.edgeStyle);
      }
    }
    return buildEdgePathD(pFrom, pTo, styleConfig.edgeStyle);
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-h-[210px] lg:min-h-0 w-full flex flex-col items-center justify-center rounded-[8px] topology-dot-grid p-1 border border-[#262624]/60"
    >
      {label && (
        <div className="w-full flex items-center justify-between px-2 pt-1">
          <InfoTooltip text={labelTooltip ?? label}>
            <span
              className="font-mono text-[0.625rem] font-semibold tracking-wider uppercase cursor-help"
              style={{ color: labelAccent }}
            >
              {label}
            </span>
          </InfoTooltip>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid meet"
        className="w-full h-full min-h-[190px] lg:min-h-0 overflow-visible select-none"
        role="img"
        aria-label={label ? `${label} topology` : '8-router diamond network topology'}
      >
        <defs>
          <filter id={glowFilterId} x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur
              stdDeviation={styleConfig.calmMode ? '1.4' : '2.5'}
              result="blur"
            />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <filter id={edgeGlowId} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation={styleConfig.calmMode ? '1.0' : '1.6'} />
          </filter>

          {showQ &&
            Array.from({ length: PACKETS_PER_STREAM }).map((_, idx) => (
              <linearGradient
                key={`q-grad-${idx}`}
                id={`q-trail-grad-${uid}-${idx}`}
                ref={(el) => {
                  qGradRefs.current[idx] = el;
                }}
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#4A9EFF" stopOpacity="0" />
                <stop offset="100%" stopColor="#4A9EFF" stopOpacity="0.88" />
              </linearGradient>
            ))}

          {showD &&
            Array.from({ length: PACKETS_PER_STREAM }).map((_, idx) => (
              <linearGradient
                key={`d-grad-${idx}`}
                id={`d-trail-grad-${uid}-${idx}`}
                ref={(el) => {
                  dGradRefs.current[idx] = el;
                }}
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#EB5757" stopOpacity="0" />
                <stop offset="100%" stopColor="#EB5757" stopOpacity="0.88" />
              </linearGradient>
            ))}
        </defs>

        {/* Network Links */}
        {NETWORK_EDGES.map((edge) => {
          const p1 = nodePosForLayout(edge.from, styleConfig.layoutPreset);
          const p2 = nodePosForLayout(edge.to, styleConfig.layoutPreset);
          const pathD = buildEdgePathD(p1, p2, styleConfig.edgeStyle);
          const midPt = edgeVisualMidpoint(p1, p2, styleConfig.edgeStyle);

          const isFailed = failedSet.has(edge.id);
          const isFlapping = flappingSet.has(edge.id);
          const isHovered = hoveredEdgeId === edge.id;
          const isSyncedHighlight = isTargetEdgeHighlighted(edge.id, highlightedTarget);

          const inQ = showQ && !isFailed && isEdgeInPath(edge.id, qPath);
          const inD = showD && !isFailed && isEdgeInPath(edge.id, dijkstraPath);

          const baseStrokeColor = isSyncedHighlight
            ? '#F0F0EC'
            : isFailed
              ? '#EB5757'
              : isHovered
                ? '#787872'
                : '#2C2C29';

          const baseStrokeWidth = isSyncedHighlight ? 2.8 : isHovered ? 2.5 : 1.5;
          const edgeStateWord = isFlapping ? 'flapping' : isFailed ? 'down' : 'up';
          const edgeTooltipText = `Link ${formatEdgeLabel(edge.id)} (${edge.baseDelayMs} ms · ${edgeStateWord}) — Click to sever or restore link`;

          return (
            <g key={edge.id}>
              {isSyncedHighlight && (
                <path
                  d={pathD}
                  fill="none"
                  stroke="#4A9EFF"
                  strokeWidth={4.5}
                  strokeOpacity={0.55}
                  filter={`url(#${edgeGlowId})`}
                  strokeLinecap="round"
                />
              )}

              {inQ && (
                <path
                  d={
                    styleConfig.edgeStyle === 'flow'
                      ? directedEdgePathD(edge, qPath)
                      : pathD
                  }
                  fill="none"
                  stroke="#4A9EFF"
                  strokeWidth={styleConfig.edgeStyle === 'flow' ? 2.2 : 2.5}
                  strokeOpacity={styleConfig.calmMode ? 0.28 : 0.45}
                  strokeDasharray={styleConfig.edgeStyle === 'flow' ? '5 3' : undefined}
                  filter={styleConfig.edgeStyle === 'flow' ? undefined : `url(#${edgeGlowId})`}
                  strokeLinecap="round"
                  className={
                    styleConfig.edgeStyle === 'flow' ? 'animate-flow-dash' : undefined
                  }
                />
              )}

              {inD && (
                <path
                  d={
                    styleConfig.edgeStyle === 'flow'
                      ? directedEdgePathD(edge, dijkstraPath)
                      : pathD
                  }
                  fill="none"
                  stroke="#EB5757"
                  strokeWidth={styleConfig.edgeStyle === 'flow' ? 2.0 : 2.5}
                  strokeOpacity={styleConfig.calmMode ? 0.28 : 0.45}
                  strokeDasharray={styleConfig.edgeStyle === 'flow' ? '5 3' : undefined}
                  filter={styleConfig.edgeStyle === 'flow' ? undefined : `url(#${edgeGlowId})`}
                  strokeLinecap="round"
                  className={
                    styleConfig.edgeStyle === 'flow' ? 'animate-flow-dash' : undefined
                  }
                />
              )}

              {isFlapping && (
                <path
                  d={pathD}
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth={3.2}
                  strokeLinecap="round"
                  className={
                    styleConfig.calmMode
                      ? 'pointer-events-none opacity-65'
                      : 'animate-flap-pulse pointer-events-none'
                  }
                />
              )}

              {/* Canonical base path (referenced for getPointAtLength packet motion) */}
              <path
                ref={(el) => {
                  edgePathRefs.current[edge.id] = el;
                }}
                d={pathD}
                fill="none"
                stroke={baseStrokeColor}
                strokeWidth={baseStrokeWidth}
                strokeDasharray={isFailed ? '4 4' : undefined}
                strokeOpacity={isFailed ? 0.85 : 1}
                strokeLinecap="round"
                className="transition-[stroke,stroke-width] duration-100"
              />

              {isFailed && (
                <g aria-label={`Link ${edge.id} failed`}>
                  <circle
                    cx={midPt.x}
                    cy={midPt.y}
                    r={7}
                    fill="#181817"
                    stroke="#EB5757"
                    strokeWidth={1.1}
                  />
                  <line
                    x1={midPt.x - 2.6}
                    y1={midPt.y - 2.6}
                    x2={midPt.x + 2.6}
                    y2={midPt.y + 2.6}
                    stroke="#EB5757"
                    strokeWidth={1.35}
                    strokeLinecap="round"
                  />
                  <line
                    x1={midPt.x + 2.6}
                    y1={midPt.y - 2.6}
                    x2={midPt.x - 2.6}
                    y2={midPt.y + 2.6}
                    stroke="#EB5757"
                    strokeWidth={1.35}
                    strokeLinecap="round"
                  />
                </g>
              )}

              {/* Invisible 14px clickable hitbox */}
              <path
                d={pathD}
                fill="none"
                stroke="transparent"
                strokeWidth={14}
                className="cursor-crosshair"
                onMouseEnter={() => {
                  setHoveredEdgeId(edge.id);
                  scheduleSvgTooltip(midPt.x, midPt.y, edgeTooltipText);
                }}
                onMouseLeave={() => {
                  setHoveredEdgeId(null);
                  clearSvgTooltip();
                }}
                onFocus={() => {
                  setHoveredEdgeId(edge.id);
                  scheduleSvgTooltip(midPt.x, midPt.y, edgeTooltipText);
                }}
                onBlur={() => {
                  setHoveredEdgeId(null);
                  clearSvgTooltip();
                }}
                onClick={() => {
                  clearSvgTooltip();
                  onToggleEdge(edge.id);
                }}
                role="button"
                tabIndex={0}
                aria-label={`${isFailed ? 'Restore' : 'Fail'} link ${edge.from} to ${edge.to}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onToggleEdge(edge.id);
                  }
                }}
              />
            </g>
          );
        })}

        {shockwave && (
          <circle
            key={`shock-${shockwave.key}`}
            cx={shockwave.x}
            cy={shockwave.y}
            r={2}
            fill="none"
            stroke="#EB5757"
            className="pointer-events-none animate-link-shockwave"
          />
        )}

        {/* Animated Comet-Tail Packets (smoothly dimmed to 0.35 while reading/inspecting) */}
        <g
          className="pointer-events-none"
          style={{
            opacity: isReadingFocus ? 0.35 : 1,
            transition: 'opacity 200ms ease',
          }}
        >
          {showQ &&
            Array.from({ length: PACKETS_PER_STREAM }).map((_, idx) => (
              <g key={`q-pkt-grp-${idx}`}>
                <line
                  ref={(el) => {
                    qTrailRefs.current[idx] = el;
                  }}
                  stroke={`url(#q-trail-grad-${uid}-${idx})`}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  opacity={0}
                  style={{ display: styleConfig.showTrailsAndGlow ? 'inline' : 'none' }}
                />
                <circle
                  ref={(el) => {
                    qGlowRefs.current[idx] = el;
                  }}
                  r={2.4}
                  fill="#4A9EFF"
                  filter={styleConfig.showTrailsAndGlow ? `url(#${glowFilterId})` : undefined}
                  opacity={0}
                  style={{ display: styleConfig.showTrailsAndGlow ? 'inline' : 'none' }}
                />
                <circle
                  ref={(el) => {
                    qCoreRefs.current[idx] = el;
                  }}
                  r={1.75}
                  fill="#EAF4FF"
                  opacity={0}
                />
              </g>
            ))}

          {showD &&
            Array.from({ length: PACKETS_PER_STREAM }).map((_, idx) => (
              <g key={`d-pkt-grp-${idx}`}>
                <line
                  ref={(el) => {
                    dTrailRefs.current[idx] = el;
                  }}
                  stroke={`url(#d-trail-grad-${uid}-${idx})`}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  opacity={0}
                  style={{ display: styleConfig.showTrailsAndGlow ? 'inline' : 'none' }}
                />
                <circle
                  ref={(el) => {
                    dGlowRefs.current[idx] = el;
                  }}
                  r={2.4}
                  fill="#EB5757"
                  filter={styleConfig.showTrailsAndGlow ? `url(#${glowFilterId})` : undefined}
                  opacity={0}
                  style={{ display: styleConfig.showTrailsAndGlow ? 'inline' : 'none' }}
                />
                <circle
                  ref={(el) => {
                    dCoreRefs.current[idx] = el;
                  }}
                  r={1.75}
                  fill="#FFECEC"
                  opacity={0}
                />
              </g>
            ))}
        </g>

        {/* Visual Shatter Sparks */}
        {showD &&
          shatterBursts.map((burst) => (
            <g
              key={`shatter-${burst.key}`}
              transform={`translate(${burst.x}, ${burst.y})`}
              className="pointer-events-none"
            >
              {SPARK_OFFSETS.map((sp, i) => (
                <circle
                  key={i}
                  cx={0}
                  cy={0}
                  r={1.3}
                  fill="#EB5757"
                  className="animate-packet-spark"
                  style={
                    {
                      '--spark-dx': sp.dx,
                      '--spark-dy': sp.dy,
                    } as React.CSSProperties
                  }
                />
              ))}
            </g>
          ))}

        {/* 8 Router Nodes (Circle / Hexagon / Diamond / Switch Chip) */}
        {ROUTER_NODES.map((node) => {
          const { x, y } = nodePosForLayout(node.id, styleConfig.layoutPreset);
          const telemetry = nodes[node.id];
          const bucket = telemetry?.bucket ?? 'empty';
          const qLen = telemetry?.queueLen ?? 0;
          const isSelected = selectedNodeId === node.id;
          const isSyncedNode = isTargetNodeHighlighted(node.id, highlightedTarget);

          let activeSegments = 0;
          let arcColor = '#2E2E2C';
          if (bucket === 'low') {
            activeSegments = 1;
            arcColor = '#3FB950';
          } else if (bucket === 'med') {
            activeSegments = 2;
            arcColor = '#F59E0B';
          } else if (bucket === 'high') {
            activeSegments = 3;
            arcColor = '#EB5757';
          }

          const nodeStroke = isSyncedNode
            ? '#F0F0EC'
            : isSelected
              ? '#4A9EFF'
              : bucket === 'high'
                ? '#EB5757'
                : bucket === 'med'
                  ? '#F59E0B'
                  : bucket === 'low'
                    ? '#3FB950'
                    : '#4C4C48';

          const nodeTooltipText = `Router ${node.id} · queue ${qLen}/${QUEUE_CAPACITY} (${bucket}) — Click to inspect local Q-table values`;

          return (
            <g
              key={node.id}
              role="button"
              tabIndex={0}
              aria-label={`Inspect router ${node.id} Q-table`}
              className="cursor-pointer focus:outline-none"
              onMouseEnter={() => scheduleSvgTooltip(x, y, nodeTooltipText)}
              onMouseLeave={clearSvgTooltip}
              onFocus={() => scheduleSvgTooltip(x, y, nodeTooltipText)}
              onBlur={clearSvgTooltip}
              onClick={() => {
                clearSvgTooltip();
                onSelectNode(node.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectNode(node.id);
                }
              }}
            >
              <NodeShapeGroup
                shape={styleConfig.nodeShape}
                x={x}
                y={y}
                activeSegments={activeSegments}
                arcColor={arcColor}
                nodeStroke={nodeStroke}
                isSelected={isSelected}
                isSyncedNode={isSyncedNode}
                isHighAndAnimated={!styleConfig.calmMode && bucket === 'high'}
              />

              <text
                x={x}
                y={y}
                fill="#E4E4DF"
                fontSize={9}
                fontWeight={500}
                textAnchor="middle"
                dominantBaseline="central"
                className="font-mono pointer-events-none"
              >
                {node.label}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Viewport-clamped SVG Node/Link Hover Guide */}
      {hoverGuidesEnabled &&
        svgTip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            className="pointer-events-none fixed z-[100] max-w-[240px] rounded-[6px] bg-[#141413] border border-[#3C3C39] px-2.5 py-1.5 text-[0.6875rem] leading-[1.35] text-[#E8E6E1] shadow-xl"
            style={{
              left: `${svgTip.left}px`,
              top: `${svgTip.top}px`,
              transform: svgTip.above
                ? 'translate(-50%, -100%)'
                : 'translate(-50%, 0)',
            }}
          >
            {svgTip.text}
          </div>,
          document.body
        )}

      {/* Click-a-Router Q-Table Peek Popover */}
      {selectedNodeId && selectedTelemetry && popoverPos && (
        <div
          role="dialog"
          aria-label={`Router ${selectedNodeId} Q-Table Peek`}
          className="absolute z-30 -translate-x-1/2 w-[13rem] rounded-[8px] bg-[#141413]/95 border border-[#3C3C39] p-2.5 shadow-xl text-[0.6875rem] specular-surface"
          style={{
            left: `${popoverPos.x}px`,
            top: `${popoverPos.y}px`,
          }}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#2E2E2C] pb-1.5 mb-1.5">
            <div className="flex items-center gap-1.5">
              <span className="font-mono font-semibold text-[#F0F0EC]">
                Router {selectedNodeId}
              </span>
              <span
                className={`font-mono text-[0.625rem] px-1.5 py-0.5 rounded-[3px] ${
                  selectedTelemetry.bucket === 'high'
                    ? 'bg-[#EB5757]/20 text-[#EB5757]'
                    : selectedTelemetry.bucket === 'med'
                      ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                      : selectedTelemetry.bucket === 'low'
                        ? 'bg-[#3FB950]/20 text-[#3FB950]'
                        : 'bg-[#2B2B29] text-[#9A9A95]'
                }`}
              >
                {selectedTelemetry.bucket} ({selectedTelemetry.queueLen}/{QUEUE_CAPACITY})
              </span>
            </div>
            <button
              type="button"
              aria-label="Close Q-table peek"
              onClick={() => onSelectNode(selectedNodeId)}
              className="text-[#8E8E89] hover:text-[#F0F0EC] px-1 cursor-pointer"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-1 font-mono text-[0.65625rem]">
            {ALL_NEIGHBORS[selectedNodeId].map(({ neighbor, edge }) => {
              const val = selectedTelemetry.qValues[neighbor];
              const isDown = failedSet.has(edge.id);
              const isChosen = !isDown && chosenNextHopForSelected === neighbor;
              return (
                <div
                  key={neighbor}
                  className={`flex items-center justify-between gap-2 px-1.5 py-0.5 rounded-[4px] ${
                    isChosen
                      ? 'bg-[#4A9EFF]/15 text-[#F0F0EC]'
                      : isDown
                        ? 'text-[#EB5757]/90'
                        : 'text-[#B4B4AF]'
                  }`}
                >
                  <span>
                    → {neighbor}{' '}
                    {isDown && <span className="text-[0.59375rem]">(down)</span>}
                    {isChosen && <span className="text-[#4A9EFF]">★</span>}
                  </span>
                  <span className="tabular-nums">
                    {typeof val === 'number'
                      ? val >= 0
                        ? `+${val.toFixed(1)}`
                        : val.toFixed(1)
                      : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function TopologyCard({
  qPath,
  dijkstraPath,
  failedLinks,
  flappingLinks,
  reachable,
  dijkstraRecomputing,
  dijkstraDrops,
  nodes,
  tick,
  isPlaying,
  speed,
  styleConfig,
  isHoveringExplanation,
  highlightedTarget,
  onChangeStyleConfig,
  onTogglePlay,
  onStepTick,
  onChangeSpeed,
  onToggleEdge,
}: TopologyCardProps) {
  const [viewMode, setViewMode] = useState<TopologyViewMode>('overlay');
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<NodeId | null>(null);
  const [shockwave, setShockwave] = useState<ShockwaveBurst | null>(null);
  const [shatterBursts, setShatterBursts] = useState<ShatterBurst[]>([]);

  const styleBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFailedRef = useRef<string[]>(failedLinks);
  const prevDropsRef = useRef<number>(dijkstraDrops);
  const burstCounterRef = useRef<number>(0);

  useEffect(() => {
    const prevSet = new Set(prevFailedRef.current);
    const newlyFailed = failedLinks.find((id) => !prevSet.has(id));
    prevFailedRef.current = failedLinks;

    if (newlyFailed) {
      const edge = NETWORK_EDGES.find((e) => e.id === newlyFailed);
      if (edge) {
        const p1 = nodePosForLayout(edge.from, styleConfig.layoutPreset);
        const p2 = nodePosForLayout(edge.to, styleConfig.layoutPreset);
        const mid = edgeVisualMidpoint(p1, p2, styleConfig.edgeStyle);
        burstCounterRef.current += 1;
        const nextKey = burstCounterRef.current;
        setShockwave({
          key: nextKey,
          x: mid.x,
          y: mid.y,
        });
        const timer = window.setTimeout(() => {
          setShockwave((cur) => (cur?.key === nextKey ? null : cur));
        }, 300);
        return () => window.clearTimeout(timer);
      }
    }
  }, [failedLinks, styleConfig.layoutPreset, styleConfig.edgeStyle]);

  useEffect(() => {
    if (dijkstraDrops > prevDropsRef.current) {
      const pt = findBottleneckPoint(
        dijkstraPath,
        failedLinks,
        styleConfig.layoutPreset
      );
      if (pt) {
        burstCounterRef.current += 1;
        const burstKey = burstCounterRef.current;
        setShatterBursts((prev) => [
          ...prev.slice(-3),
          { key: burstKey, x: pt.x, y: pt.y },
        ]);
        const timer = window.setTimeout(() => {
          setShatterBursts((prev) => prev.filter((b) => b.key !== burstKey));
        }, 320);
        prevDropsRef.current = dijkstraDrops;
        return () => window.clearTimeout(timer);
      }
    }
    prevDropsRef.current = dijkstraDrops;
  }, [dijkstraDrops, dijkstraPath, failedLinks, styleConfig.layoutPreset]);

  const handleSelectNode = (nodeId: NodeId) => {
    setSelectedNodeId((cur) => (cur === nodeId ? null : nodeId));
  };

  const isFailedState = failedLinks.length > 0 || !reachable;
  const isReadingFocus = isHoveringExplanation || selectedNodeId !== null;

  return (
    <section
      aria-label="Network topology graph"
      className="relative overflow-hidden flex flex-col justify-between h-full min-h-[290px] lg:min-h-0 bg-[#181817] border border-[#2E2E2C] rounded-[10px] px-4 py-[12px] specular-surface"
    >
      {/* Ambient State Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-[400ms] ease-out"
        style={{
          opacity: isFailedState ? 0 : styleConfig.calmMode ? 0.5 : 1,
          background:
            'radial-gradient(circle at 50% 56%, rgba(74, 158, 255, 0.06) 0%, transparent 72%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-[400ms] ease-out"
        style={{
          opacity: isFailedState ? (styleConfig.calmMode ? 0.55 : 1) : 0,
          background:
            'radial-gradient(circle at 50% 56%, rgba(235, 87, 87, 0.08) 0%, transparent 72%)',
        }}
      />

      {/* Topology Top Bar: Legend + Style ▾ (left) | Playback + Overlay/Split (right) */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 mb-2 shrink-0">
        {/* Left: Legend + Style Dropdown */}
        <div className="relative flex items-center gap-2.5">
          <InfoTooltip text="Blue packets and edges show the adaptive Q-learning agent's live path.">
            <div className="flex items-center gap-1.5 text-[0.71875rem] leading-[1.3] text-[#9A9A95] cursor-help">
              <span
                className="inline-block w-[7px] h-[7px] rounded-full bg-[#4A9EFF] shrink-0"
                aria-hidden="true"
              />
              <span>q-learning</span>
            </div>
          </InfoTooltip>

          <InfoTooltip text="Red packets and edges show the static shortest-path Dijkstra baseline.">
            <div className="flex items-center gap-1.5 text-[0.71875rem] leading-[1.3] text-[#9A9A95] cursor-help">
              <span
                className="inline-block w-[7px] h-[7px] rounded-full bg-[#EB5757] shrink-0"
                aria-hidden="true"
              />
              <span>dijkstra</span>
            </div>
          </InfoTooltip>

          <InfoTooltip text="Customize router shapes, edge curves, graph layouts, and calm visual toggles.">
            <button
              ref={styleBtnRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={styleMenuOpen}
              onClick={() => setStyleMenuOpen((o) => !o)}
              className={`font-mono text-[0.6875rem] px-2 py-1 rounded-[5px] border transition-colors cursor-pointer ${
                styleMenuOpen
                  ? 'bg-[#4A9EFF]/15 border-[#4A9EFF]/60 text-[#F0F0EC]'
                  : 'bg-[#20201E] border-[#3C3C39] text-[#C8C8C3] hover:bg-[#2A2A28]'
              }`}
            >
              Style ▾
            </button>
          </InfoTooltip>

          <StyleMenu
            open={styleMenuOpen}
            config={styleConfig}
            anchorRef={styleBtnRef}
            onChange={onChangeStyleConfig}
            onClose={() => setStyleMenuOpen(false)}
          />
        </div>

        {/* Right: Playback Bar + View Mode */}
        <div className="flex flex-wrap items-center gap-1.5">
          <InfoTooltip text="Pause or resume the 250ms packet routing simulation.">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
              className="font-mono text-[0.6875rem] px-2 py-1 rounded-[5px] border border-[#3C3C39] bg-[#20201E] hover:bg-[#2A2A28] text-[#E8E6E1] cursor-pointer transition-colors"
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
          </InfoTooltip>

          <InfoTooltip text="Advance the simulation by exactly one 250ms tick while paused.">
            <button
              type="button"
              disabled={isPlaying}
              onClick={onStepTick}
              aria-label="Step +1 tick"
              className="font-mono text-[0.6875rem] px-2 py-1 rounded-[5px] border border-[#3C3C39] bg-[#20201E] hover:bg-[#2A2A28] disabled:opacity-40 disabled:cursor-not-allowed text-[#C8C8C3] cursor-pointer transition-colors"
            >
              Step +1
            </button>
          </InfoTooltip>

          <InfoTooltip text="Scale simulation tick rate and packet speed (Calm Mode caps speed at 0.5×).">
            <div
              role="group"
              aria-label="Simulation speed"
              className="inline-flex rounded-[5px] border border-[#3C3C39] bg-[#20201E] overflow-hidden"
            >
              {([0.5, 1, 2] as PlaybackSpeed[]).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  disabled={styleConfig.calmMode && spd > 0.5}
                  onClick={() => onChangeSpeed(spd)}
                  className={`font-mono text-[0.6875rem] px-1.5 py-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors ${
                    speed === spd
                      ? 'bg-[#4A9EFF]/20 text-[#4A9EFF] font-medium'
                      : 'text-[#8E8E89] hover:text-[#E8E6E1]'
                  }`}
                >
                  {spd}×
                </button>
              ))}
            </div>
          </InfoTooltip>

          <InfoTooltip text="Switch between one overlaid graph or side-by-side Q-learning and Dijkstra views.">
            <div
              role="group"
              aria-label="Topology view mode"
              className="inline-flex rounded-[5px] border border-[#3C3C39] bg-[#20201E] overflow-hidden"
            >
              {(['overlay', 'split'] as TopologyViewMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setViewMode(mode)}
                  className={`font-mono text-[0.6875rem] px-2 py-1 capitalize cursor-pointer transition-colors ${
                    viewMode === mode
                      ? 'bg-[#E8E6E1]/15 text-[#F0F0EC] font-medium'
                      : 'text-[#8E8E89] hover:text-[#E8E6E1]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </InfoTooltip>
        </div>
      </div>

      {/* Graph Area (Overlay vs Split) */}
      {viewMode === 'overlay' ? (
        <div className="relative z-10 flex-1 min-h-[248px] lg:min-h-0 flex">
          <TopologyGraphCanvas
            streamMode="both"
            qPath={qPath}
            dijkstraPath={dijkstraPath}
            failedLinks={failedLinks}
            flappingLinks={flappingLinks}
            dijkstraRecomputing={dijkstraRecomputing}
            nodes={nodes}
            tick={tick}
            isPlaying={isPlaying}
            speed={speed}
            styleConfig={styleConfig}
            isReadingFocus={isReadingFocus}
            highlightedTarget={highlightedTarget}
            selectedNodeId={selectedNodeId}
            shockwave={shockwave}
            shatterBursts={shatterBursts}
            onToggleEdge={onToggleEdge}
            onSelectNode={handleSelectNode}
          />
        </div>
      ) : (
        <div className="relative z-10 flex-1 min-h-[248px] lg:min-h-0 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <TopologyGraphCanvas
            streamMode="q"
            label="Q-LEARNING (ADAPTIVE)"
            labelTooltip="Adaptive local-view Q-routing policy that reroutes within 1 hop on link failure or congestion."
            labelAccent="#4A9EFF"
            qPath={qPath}
            dijkstraPath={dijkstraPath}
            failedLinks={failedLinks}
            flappingLinks={flappingLinks}
            dijkstraRecomputing={dijkstraRecomputing}
            nodes={nodes}
            tick={tick}
            isPlaying={isPlaying}
            speed={speed}
            styleConfig={styleConfig}
            isReadingFocus={isReadingFocus}
            highlightedTarget={highlightedTarget}
            selectedNodeId={selectedNodeId}
            shockwave={shockwave}
            shatterBursts={shatterBursts}
            onToggleEdge={onToggleEdge}
            onSelectNode={handleSelectNode}
          />
          <TopologyGraphCanvas
            streamMode="dijkstra"
            label="DIJKSTRA (STATIC)"
            labelTooltip="Static shortest-path OSPF baseline that waits 4.0s to recompute after a path break."
            labelAccent="#EB5757"
            qPath={qPath}
            dijkstraPath={dijkstraPath}
            failedLinks={failedLinks}
            flappingLinks={flappingLinks}
            dijkstraRecomputing={dijkstraRecomputing}
            nodes={nodes}
            tick={tick}
            isPlaying={isPlaying}
            speed={speed}
            styleConfig={styleConfig}
            isReadingFocus={isReadingFocus}
            highlightedTarget={highlightedTarget}
            selectedNodeId={selectedNodeId}
            shockwave={shockwave}
            shatterBursts={shatterBursts}
            onToggleEdge={onToggleEdge}
            onSelectNode={handleSelectNode}
          />
        </div>
      )}
    </section>
  );
}
