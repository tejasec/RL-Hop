import { NETWORK_EDGES, ROUTER_NODES, effectiveLinkDelayMs } from './topology';

export type TopologyPresetId =
  | 'diamond_8'
  | 'google_b4'
  | 'abilene_11'
  | 'fat_tree_10'
  | 'custom';

export interface GraphNode {
  id: string;
  xPct: number;
  yPct: number;
  label: string;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  baseDelayMs: number;
  isCenterline?: boolean;
  capacityPktsPerTick?: number;
  lossRate?: number;
}

export interface TopologyGraph {
  id: TopologyPresetId;
  name: string;
  description: string;
  sourceId: string;
  targetId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export const DIAMOND_8_TOPOLOGY: TopologyGraph = {
  id: 'diamond_8',
  name: 'Diamond (8 nodes)',
  description: 'Canonical 8-router teaching diamond with 13 links (S → B → D → T centerline).',
  sourceId: 'S',
  targetId: 'T',
  nodes: ROUTER_NODES.map((n) => ({ ...n })),
  edges: NETWORK_EDGES.map((e) => ({ ...e, capacityPktsPerTick: 2, lossRate: 0 })),
};

export const GOOGLE_B4_TOPOLOGY: TopologyGraph = {
  id: 'google_b4',
  name: 'Google B4 WAN (12 nodes)',
  description: 'Simplified global inter-DC WAN inspired by Google B4 with redundant transoceanic paths.',
  sourceId: 'S',
  targetId: 'T',
  nodes: [
    { id: 'S', xPct: 8, yPct: 50, label: 'SEA' },
    { id: 'SFO', xPct: 20, yPct: 24, label: 'SFO' },
    { id: 'LAX', xPct: 20, yPct: 76, label: 'LAX' },
    { id: 'DEN', xPct: 36, yPct: 48, label: 'DEN' },
    { id: 'ORD', xPct: 50, yPct: 20, label: 'ORD' },
    { id: 'DFW', xPct: 48, yPct: 78, label: 'DFW' },
    { id: 'IAD', xPct: 64, yPct: 24, label: 'IAD' },
    { id: 'ATL', xPct: 64, yPct: 74, label: 'ATL' },
    { id: 'LON', xPct: 76, yPct: 36, label: 'LON' },
    { id: 'FRA', xPct: 82, yPct: 16, label: 'FRA' },
    { id: 'SIN', xPct: 79, yPct: 78, label: 'SIN' },
    { id: 'T', xPct: 92, yPct: 50, label: 'TYO' },
  ],
  edges: [
    { id: 'S-SFO', from: 'S', to: 'SFO', baseDelayMs: 14, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'S-DEN', from: 'S', to: 'DEN', baseDelayMs: 18, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'S-LAX', from: 'S', to: 'LAX', baseDelayMs: 20, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SFO-DEN', from: 'SFO', to: 'DEN', baseDelayMs: 16, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SFO-ORD', from: 'SFO', to: 'ORD', baseDelayMs: 22, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'LAX-DEN', from: 'LAX', to: 'DEN', baseDelayMs: 15, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'LAX-DFW', from: 'LAX', to: 'DFW', baseDelayMs: 21, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'DEN-ORD', from: 'DEN', to: 'ORD', baseDelayMs: 15, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'DEN-DFW', from: 'DEN', to: 'DFW', baseDelayMs: 14, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'ORD-IAD', from: 'ORD', to: 'IAD', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'DFW-ATL', from: 'DFW', to: 'ATL', baseDelayMs: 14, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'DFW-IAD', from: 'DFW', to: 'IAD', baseDelayMs: 19, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'IAD-FRA', from: 'IAD', to: 'FRA', baseDelayMs: 24, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'IAD-LON', from: 'IAD', to: 'LON', baseDelayMs: 20, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'ATL-LON', from: 'ATL', to: 'LON', baseDelayMs: 23, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'ATL-SIN', from: 'ATL', to: 'SIN', baseDelayMs: 28, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'FRA-LON', from: 'FRA', to: 'LON', baseDelayMs: 10, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'FRA-T', from: 'FRA', to: 'T', baseDelayMs: 25, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'LON-T', from: 'LON', to: 'T', baseDelayMs: 26, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SIN-T', from: 'SIN', to: 'T', baseDelayMs: 18, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
  ],
};

export const ABILENE_11_TOPOLOGY: TopologyGraph = {
  id: 'abilene_11',
  name: 'Abilene Backbone (11 nodes)',
  description: 'Classic US Internet2/Abilene research backbone ring with cross-country links.',
  sourceId: 'S',
  targetId: 'T',
  nodes: [
    { id: 'S', xPct: 9, yPct: 30, label: 'SEA' },
    { id: 'SUN', xPct: 14, yPct: 62, label: 'SUN' },
    { id: 'LAX', xPct: 26, yPct: 82, label: 'LAX' },
    { id: 'DEN', xPct: 34, yPct: 34, label: 'DEN' },
    { id: 'KSC', xPct: 50, yPct: 48, label: 'KSC' },
    { id: 'HST', xPct: 50, yPct: 82, label: 'HST' },
    { id: 'CHI', xPct: 62, yPct: 20, label: 'CHI' },
    { id: 'IND', xPct: 68, yPct: 46, label: 'IND' },
    { id: 'ATL', xPct: 72, yPct: 78, label: 'ATL' },
    { id: 'IAD', xPct: 84, yPct: 54, label: 'IAD' },
    { id: 'T', xPct: 91, yPct: 24, label: 'NYC' },
  ],
  edges: [
    { id: 'S-SUN', from: 'S', to: 'SUN', baseDelayMs: 14, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'S-DEN', from: 'S', to: 'DEN', baseDelayMs: 18, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SUN-LAX', from: 'SUN', to: 'LAX', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SUN-DEN', from: 'SUN', to: 'DEN', baseDelayMs: 19, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'LAX-HST', from: 'LAX', to: 'HST', baseDelayMs: 22, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'DEN-KSC', from: 'DEN', to: 'KSC', baseDelayMs: 14, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'KSC-HST', from: 'KSC', to: 'HST', baseDelayMs: 15, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'KSC-IND', from: 'KSC', to: 'IND', baseDelayMs: 13, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'HST-ATL', from: 'HST', to: 'ATL', baseDelayMs: 16, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'CHI-IND', from: 'CHI', to: 'IND', baseDelayMs: 11, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'CHI-T', from: 'CHI', to: 'T', baseDelayMs: 16, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'IND-ATL', from: 'IND', to: 'ATL', baseDelayMs: 14, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'IND-IAD', from: 'IND', to: 'IAD', baseDelayMs: 15, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'ATL-IAD', from: 'ATL', to: 'IAD', baseDelayMs: 13, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'IAD-T', from: 'IAD', to: 'T', baseDelayMs: 10, isCenterline: true, capacityPktsPerTick: 2, lossRate: 0 },
  ],
};

export const FAT_TREE_10_TOPOLOGY: TopologyGraph = {
  id: 'fat_tree_10',
  name: 'Leaf-Spine Fat-Tree (10 nodes)',
  description: 'Symmetric data-center Clos fabric with equal-cost multi-path spines ideal for ECMP & RL.',
  sourceId: 'S',
  targetId: 'T',
  nodes: [
    { id: 'S', xPct: 8, yPct: 50, label: 'H1' },
    { id: 'L1', xPct: 28, yPct: 28, label: 'L1' },
    { id: 'L2', xPct: 28, yPct: 72, label: 'L2' },
    { id: 'SP1', xPct: 50, yPct: 16, label: 'SP1' },
    { id: 'SP2', xPct: 50, yPct: 40, label: 'SP2' },
    { id: 'SP3', xPct: 50, yPct: 60, label: 'SP3' },
    { id: 'SP4', xPct: 50, yPct: 84, label: 'SP4' },
    { id: 'L3', xPct: 72, yPct: 28, label: 'L3' },
    { id: 'L4', xPct: 72, yPct: 72, label: 'L4' },
    { id: 'T', xPct: 92, yPct: 50, label: 'H2' },
  ],
  edges: [
    { id: 'S-L1', from: 'S', to: 'L1', baseDelayMs: 10, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'S-L2', from: 'S', to: 'L2', baseDelayMs: 10, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'L1-SP1', from: 'L1', to: 'SP1', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'L1-SP2', from: 'L1', to: 'SP2', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'L1-SP3', from: 'L1', to: 'SP3', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'L2-SP2', from: 'L2', to: 'SP2', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'L2-SP3', from: 'L2', to: 'SP3', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'L2-SP4', from: 'L2', to: 'SP4', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SP1-L3', from: 'SP1', to: 'L3', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SP2-L3', from: 'SP2', to: 'L3', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SP2-L4', from: 'SP2', to: 'L4', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SP3-L3', from: 'SP3', to: 'L3', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SP3-L4', from: 'SP3', to: 'L4', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'SP4-L4', from: 'SP4', to: 'L4', baseDelayMs: 12, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'L3-T', from: 'L3', to: 'T', baseDelayMs: 10, capacityPktsPerTick: 2, lossRate: 0 },
    { id: 'L4-T', from: 'L4', to: 'T', baseDelayMs: 10, capacityPktsPerTick: 2, lossRate: 0 },
  ],
};

export const TOPOLOGY_PRESETS: Record<Exclude<TopologyPresetId, 'custom'>, TopologyGraph> = {
  diamond_8: DIAMOND_8_TOPOLOGY,
  google_b4: GOOGLE_B4_TOPOLOGY,
  abilene_11: ABILENE_11_TOPOLOGY,
  fat_tree_10: FAT_TREE_10_TOPOLOGY,
};

export function getGraphNeighbors(
  graph: TopologyGraph,
  nodeId: string,
  failedLinks: Set<string>
): Array<{ neighbor: string; edge: GraphEdge }> {
  const out: Array<{ neighbor: string; edge: GraphEdge }> = [];
  for (const edge of graph.edges) {
    if (failedLinks.has(edge.id)) continue;
    if (edge.from === nodeId) out.push({ neighbor: edge.to, edge });
    else if (edge.to === nodeId) out.push({ neighbor: edge.from, edge });
  }
  out.sort((a, b) => a.neighbor.localeCompare(b.neighbor));
  return out;
}

export function getGraphEdgeBetween(
  graph: TopologyGraph,
  a: string,
  b: string
): GraphEdge | undefined {
  return graph.edges.find(
    (e) => (e.from === a && e.to === b) || (e.from === b && e.to === a)
  );
}

export function isGraphReachable(
  graph: TopologyGraph,
  source: string,
  target: string,
  failedLinks: Set<string>
): boolean {
  if (source === target) return true;
  const visited = new Set<string>([source]);
  const queue: string[] = [source];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const { neighbor } of getGraphNeighbors(graph, cur, failedLinks)) {
      if (neighbor === target) return true;
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return false;
}

export function computeGraphHopDistances(
  graph: TopologyGraph,
  target: string,
  failedLinks: Set<string>
): Record<string, number> {
  const hops: Record<string, number> = {};
  for (const n of graph.nodes) hops[n.id] = 99;
  hops[target] = 0;
  const q: string[] = [target];
  while (q.length > 0) {
    const cur = q.shift()!;
    for (const { neighbor } of getGraphNeighbors(graph, cur, failedLinks)) {
      if (hops[neighbor] > hops[cur] + 1) {
        hops[neighbor] = hops[cur] + 1;
        q.push(neighbor);
      }
    }
  }
  return hops;
}

export function computeGraphDijkstra(
  graph: TopologyGraph,
  source: string,
  target: string,
  failedLinks: Set<string>,
  queues?: Record<string, number>
): { path: string[]; latencyMs: number; reachable: boolean } {
  if (!isGraphReachable(graph, source, target, failedLinks)) {
    return { path: [], latencyMs: 0, reachable: false };
  }

  const dist: Record<string, number> = {};
  const prev: Record<string, string | undefined> = {};
  const unvisited = new Set<string>();
  for (const n of graph.nodes) {
    dist[n.id] = Infinity;
    unvisited.add(n.id);
  }
  dist[source] = 0;

  while (unvisited.size > 0) {
    let cur: string | null = null;
    let best = Infinity;
    for (const id of unvisited) {
      if (dist[id] < best) {
        best = dist[id];
        cur = id;
      }
    }
    if (cur === null || cur === target || best === Infinity) break;
    unvisited.delete(cur);

    for (const { neighbor, edge } of getGraphNeighbors(graph, cur, failedLinks)) {
      if (!unvisited.has(neighbor)) continue;
      const w = queues
        ? effectiveLinkDelayMs(edge.baseDelayMs, queues[neighbor] ?? 0)
        : edge.baseDelayMs;
      const alt = dist[cur] + w;
      if (alt < dist[neighbor]) {
        dist[neighbor] = alt;
        prev[neighbor] = cur;
      }
    }
  }

  const path: string[] = [];
  let cursor: string | undefined = target;
  while (cursor) {
    path.unshift(cursor);
    if (cursor === source) break;
    cursor = prev[cursor];
  }
  if (path[0] !== source) return { path: [], latencyMs: 0, reachable: false };
  return { path, latencyMs: dist[target], reachable: true };
}

export function validateCustomGraph(
  graph: TopologyGraph
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!graph.nodes || graph.nodes.length < 2) {
    errors.push('Topology must include at least 2 nodes.');
  }
  const nodeIds = new Set<string>();
  for (const n of graph.nodes) {
    if (!n.id || nodeIds.has(n.id)) {
      errors.push(`Duplicate or empty node ID: "${n.id}".`);
    }
    nodeIds.add(n.id);
  }
  if (!nodeIds.has(graph.sourceId)) {
    errors.push(`Source node "${graph.sourceId}" is missing.`);
  }
  if (!nodeIds.has(graph.targetId)) {
    errors.push(`Target node "${graph.targetId}" is missing.`);
  }
  for (const e of graph.edges) {
    if (!nodeIds.has(e.from) || !nodeIds.has(e.to) || e.from === e.to) {
      errors.push(`Invalid edge endpoints: "${e.from}" → "${e.to}".`);
    }
    if (!Number.isFinite(e.baseDelayMs) || e.baseDelayMs < 0) {
      errors.push(`Edge "${e.id}" has invalid baseDelayMs (${e.baseDelayMs}).`);
    }
    const lr = e.lossRate ?? 0;
    if (!Number.isFinite(lr) || lr < 0 || lr > 0.5) {
      errors.push(`Edge "${e.id}" lossRate must be between 0 and 0.5.`);
    }
  }
  if (
    errors.length === 0 &&
    !isGraphReachable(graph, graph.sourceId, graph.targetId, new Set())
  ) {
    errors.push(`Target "${graph.targetId}" is not reachable from "${graph.sourceId}".`);
  }
  return { valid: errors.length === 0, errors };
}

export function normalizeGraphLinkId(graph: TopologyGraph, raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/->|\u2192/g, '-')
    .toUpperCase();
  const parts = cleaned
    .split('-')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 2) throw new Error(`Invalid link ID: ${raw}`);
  const edge = getGraphEdgeBetween(graph, parts[0], parts[1]);
  if (!edge) throw new Error(`Unknown link ID: ${raw}`);
  return edge.id;
}
