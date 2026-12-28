export type NodeId = 'S' | 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'T';
export type QueueBucket = 'empty' | 'low' | 'med' | 'high';
export type SpfState = 'converged' | 'reconverging';

export const QUEUE_CAPACITY = 12;
export const QUEUE_DELAY_PER_PKT_MS = 4;
export const LINK_CAPACITY_PKTS_PER_TICK = 2;

export function queueDelayMs(queueLen: number): number {
  return Math.max(0, queueLen) * QUEUE_DELAY_PER_PKT_MS;
}

export function effectiveLinkDelayMs(baseDelayMs: number, queueLen: number): number {
  return baseDelayMs + queueDelayMs(queueLen);
}

export interface RouterNode {
  id: NodeId;
  xPct: number;
  yPct: number;
  label: string;
}

export interface NetworkEdge {
  id: string;
  from: NodeId;
  to: NodeId;
  baseDelayMs: number;
  isCenterline: boolean;
}

export const ROUTER_NODES: RouterNode[] = [
  { id: 'S', xPct: 12, yPct: 50, label: 'S' },
  { id: 'A', xPct: 37, yPct: 20, label: 'A' },
  { id: 'B', xPct: 37, yPct: 50, label: 'B' },
  { id: 'C', xPct: 37, yPct: 80, label: 'C' },
  { id: 'E', xPct: 63, yPct: 20, label: 'E' },
  { id: 'D', xPct: 63, yPct: 50, label: 'D' },
  { id: 'F', xPct: 63, yPct: 80, label: 'F' },
  { id: 'T', xPct: 88, yPct: 50, label: 'T' },
];

export const NODE_IDS: NodeId[] = ROUTER_NODES.map((n) => n.id);

export const NODE_MAP: Record<NodeId, RouterNode> = ROUTER_NODES.reduce(
  (acc, node) => {
    acc[node.id] = node;
    return acc;
  },
  {} as Record<NodeId, RouterNode>
);

export const NETWORK_EDGES: NetworkEdge[] = [
  { id: 'S-A', from: 'S', to: 'A', baseDelayMs: 19, isCenterline: false },
  { id: 'S-B', from: 'S', to: 'B', baseDelayMs: 15, isCenterline: true },
  { id: 'S-C', from: 'S', to: 'C', baseDelayMs: 20, isCenterline: false },

  { id: 'A-E', from: 'A', to: 'E', baseDelayMs: 18, isCenterline: false },
  { id: 'A-D', from: 'A', to: 'D', baseDelayMs: 22, isCenterline: false },

  { id: 'B-E', from: 'B', to: 'E', baseDelayMs: 21, isCenterline: false },
  { id: 'B-D', from: 'B', to: 'D', baseDelayMs: 15, isCenterline: true },
  { id: 'B-F', from: 'B', to: 'F', baseDelayMs: 22, isCenterline: false },

  { id: 'C-D', from: 'C', to: 'D', baseDelayMs: 23, isCenterline: false },
  { id: 'C-F', from: 'C', to: 'F', baseDelayMs: 19, isCenterline: false },

  { id: 'E-T', from: 'E', to: 'T', baseDelayMs: 19, isCenterline: false },
  { id: 'D-T', from: 'D', to: 'T', baseDelayMs: 16, isCenterline: true },
  { id: 'F-T', from: 'F', to: 'T', baseDelayMs: 20, isCenterline: false },
];

export const ALL_NEIGHBORS: Record<NodeId, Array<{ neighbor: NodeId; edge: NetworkEdge }>> =
  ROUTER_NODES.reduce(
    (acc, node) => {
      const list: Array<{ neighbor: NodeId; edge: NetworkEdge }> = [];
      for (const edge of NETWORK_EDGES) {
        if (edge.from === node.id) {
          list.push({ neighbor: edge.to, edge });
        } else if (edge.to === node.id) {
          list.push({ neighbor: edge.from, edge });
        }
      }
      list.sort((a, b) => a.neighbor.localeCompare(b.neighbor));
      acc[node.id] = list;
      return acc;
    },
    {} as Record<NodeId, Array<{ neighbor: NodeId; edge: NetworkEdge }>>
  );

export function getNeighbors(
  node: NodeId,
  failedLinks: Set<string>
): Array<{ neighbor: NodeId; edge: NetworkEdge }> {
  return ALL_NEIGHBORS[node].filter(({ edge }) => !failedLinks.has(edge.id));
}

export function getEdgeBetween(a: NodeId, b: NodeId): NetworkEdge | undefined {
  return NETWORK_EDGES.find(
    (edge) => (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a)
  );
}

/**
 * Normalizes reversed endpoints and unicode dashes ("D–T", "T-D") into canonical edge IDs.
 */
export function normalizeLinkId(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/->|\u2192/g, '-')
    .toUpperCase();
  const parts = cleaned
    .split('-')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 2) {
    throw new Error(`Invalid link ID: ${raw}`);
  }
  const edge = getEdgeBetween(parts[0] as NodeId, parts[1] as NodeId);
  if (!edge) {
    throw new Error(`Unknown link ID: ${raw}`);
  }
  return edge.id;
}

export function queueToBucket(queueLen: number): { index: 0 | 1 | 2 | 3; bucket: QueueBucket } {
  if (queueLen <= 0) return { index: 0, bucket: 'empty' };
  if (queueLen <= 3) return { index: 1, bucket: 'low' };
  if (queueLen <= 7) return { index: 2, bucket: 'med' };
  return { index: 3, bucket: 'high' };
}

export function isReachable(
  source: NodeId,
  target: NodeId,
  failedLinks: Set<string>
): boolean {
  if (source === target) return true;
  const visited = new Set<NodeId>([source]);
  const queue: NodeId[] = [source];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const { neighbor } of getNeighbors(cur, failedLinks)) {
      if (neighbor === target) return true;
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return false;
}

export function formatEdgeLabel(edgeId: string): string {
  return edgeId.replace('-', '–');
}

export function formatPath(path: NodeId[]): string {
  return path.length > 0 ? path.join(' → ') : 'none';
}
