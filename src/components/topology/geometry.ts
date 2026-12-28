import { NodeId } from '../../sim/topology';
import {
  TOPOLOGY_PRESETS,
  TopologyGraph,
  getGraphEdgeBetween,
} from '../../sim/topologyPresets';
import { EdgeStyleOption, LAYOUT_COORDINATES, LayoutPresetOption } from '../StyleMenu';

export const SVG_WIDTH = 280;
export const SVG_HEIGHT = 155;
export const HOP_DURATION_MS = 1100;
export const PACKETS_PER_STREAM = 1;
export const TRAIL_LENGTH_UNITS = 18;

export const SPARK_OFFSETS: Array<{ dx: string; dy: string }> = [
  { dx: '-8px', dy: '-8px' },
  { dx: '8px', dy: '-8px' },
  { dx: '-8px', dy: '8px' },
  { dx: '8px', dy: '8px' },
];

export type HighlightedGraphTarget =
  | { type: 'edge'; edgeId: string }
  | { type: 'node'; nodeId: NodeId }
  | { type: 'route'; nodes: NodeId[] }
  | null;

export function nodePosForLayout(
  id: string,
  preset: LayoutPresetOption,
  topology: TopologyGraph = TOPOLOGY_PRESETS.diamond_8
): { x: number; y: number } {
  if (topology.id === 'diamond_8' && id in LAYOUT_COORDINATES[preset]) {
    const coords = LAYOUT_COORDINATES[preset][id as NodeId];
    return {
      x: (coords.xPct / 100) * SVG_WIDTH,
      y: (coords.yPct / 100) * SVG_HEIGHT,
    };
  }
  const node = topology.nodes.find((n) => n.id === id);
  if (node) {
    return {
      x: (node.xPct / 100) * SVG_WIDTH,
      y: (node.yPct / 100) * SVG_HEIGHT,
    };
  }
  return { x: SVG_WIDTH / 2, y: SVG_HEIGHT / 2 };
}

export function buildEdgePathD(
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

export function edgeVisualMidpoint(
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

export function isEdgeInPath(
  edgeId: string,
  path: string[],
  topology: TopologyGraph = TOPOLOGY_PRESETS.diamond_8
): boolean {
  for (let i = 0; i < path.length - 1; i++) {
    const e = getGraphEdgeBetween(topology, path[i], path[i + 1]);
    if (e && e.id === edgeId) return true;
  }
  return false;
}

export function isTargetEdgeHighlighted(
  edgeId: string,
  target: HighlightedGraphTarget,
  topology: TopologyGraph = TOPOLOGY_PRESETS.diamond_8
): boolean {
  if (!target) return false;
  if (target.type === 'edge') return target.edgeId === edgeId;
  if (target.type === 'route') return isEdgeInPath(edgeId, target.nodes, topology);
  return false;
}

export function isTargetNodeHighlighted(
  nodeId: string,
  target: HighlightedGraphTarget
): boolean {
  if (!target) return false;
  if (target.type === 'node') return target.nodeId === nodeId;
  if (target.type === 'route') return (target.nodes as string[]).includes(nodeId);
  return false;
}

export function polygonPoints(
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

export function computePacketOnSvgPaths(
  path: string[],
  progressNorm: number,
  laneOffsetPx: number,
  failedSet: Set<string>,
  dropAtFailure: boolean,
  edgePathRefs: Record<string, SVGPathElement | null>,
  layoutPreset: LayoutPresetOption,
  topology: TopologyGraph = TOPOLOGY_PRESETS.diamond_8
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

  const edge = getGraphEdgeBetween(topology, fromId, toId);
  if (!edge) {
    return { hx: 0, hy: 0, tx: 0, ty: 0, visible: false };
  }

  if (dropAtFailure && failedSet.has(edge.id) && t > 0.45) {
    return { hx: 0, hy: 0, tx: 0, ty: 0, visible: false };
  }
  if (dropAtFailure && failedSet.size > 0) {
    for (let i = 0; i < hopIdx; i++) {
      const prevEdge = getGraphEdgeBetween(topology, path[i], path[i + 1]);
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

  const p1 = nodePosForLayout(fromId, layoutPreset, topology);
  const p2 = nodePosForLayout(toId, layoutPreset, topology);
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

export function findBottleneckPoint(
  dijkstraPath: string[],
  failedLinks: string[],
  layoutPreset: LayoutPresetOption,
  topology: TopologyGraph = TOPOLOGY_PRESETS.diamond_8
): { x: number; y: number } | null {
  if (failedLinks.length === 0) return null;
  const failedSet = new Set(failedLinks);
  for (let i = 0; i < dijkstraPath.length - 1; i++) {
    const e = getGraphEdgeBetween(topology, dijkstraPath[i], dijkstraPath[i + 1]);
    if (e && failedSet.has(e.id)) {
      const p1 = nodePosForLayout(dijkstraPath[i], layoutPreset, topology);
      const p2 = nodePosForLayout(dijkstraPath[i + 1], layoutPreset, topology);
      return {
        x: p1.x + (p2.x - p1.x) * 0.45,
        y: p1.y + (p2.y - p1.y) * 0.45,
      };
    }
  }
  return null;
}
