import { RewardWeights } from './qAgent';
import { QueueBucket, SpfState } from './topology';

export interface ExportProvenance {
  seed?: number;
  episodes?: number;
  weights?: RewardWeights;
  truncated?: boolean;
}

export interface TelemetryRow {
  tick: number;
  elapsedMs: number;
  event: string;
  failedLinks: string[];
  congestionMultiplier: number;
  qRoute: string;
  dijkstraRoute: string;
  qLatencyMs: number;
  dijkstraLatencyMs: number;
  qLatencyStdMs: number;
  dijkstraLatencyStdMs: number;
  qDropsTotal: number;
  dijkstraDropsTotal: number;
  dijkstraSpfState: SpfState;
  maxQueueBucket: QueueBucket;
}

const HEADERS = [
  'tick',
  'elapsed_ms',
  'event',
  'failed_links',
  'congestion_multiplier',
  'q_route',
  'dijkstra_route',
  'q_latency_ms',
  'dijkstra_latency_ms',
  'latency_delta_ms',
  'q_latency_std_ms',
  'dijkstra_latency_std_ms',
  'q_drops_total',
  'dijkstra_drops_total',
  'dijkstra_spf_state',
  'max_queue_bucket',
];

function neutralizeCsvFormula(str: string): string {
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

function escapeCsv(value: string | number): string {
  const raw = typeof value === 'string' ? neutralizeCsvFormula(value) : String(value);
  return raw.includes(',') || raw.includes('"') || raw.includes('\n')
    ? `"${raw.replace(/"/g, '""')}"`
    : raw;
}

export function buildBenchmarkCsv(
  rows: TelemetryRow[],
  provenance?: ExportProvenance
): string {
  if (rows.length === 0) return HEADERS.join(',');

  const avg = (nums: number[]) =>
    (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2);

  const qLatencies = rows.map((r) => r.qLatencyMs);
  const dLatencies = rows.map((r) => r.dijkstraLatencyMs);
  const last = rows[rows.length - 1];

  const meta = [
    '# RL Hop benchmark export',
    `# exported_at,${new Date().toISOString()}`,
    `# samples,${rows.length},q_avg_latency_ms,${avg(qLatencies)},dijkstra_avg_latency_ms,${avg(dLatencies)}`,
    `# q_latency_std_ms,${last.qLatencyStdMs.toFixed(2)},dijkstra_latency_std_ms,${last.dijkstraLatencyStdMs.toFixed(2)}`,
    `# q_total_drops,${last.qDropsTotal},dijkstra_total_drops,${last.dijkstraDropsTotal}`,
  ];

  if (provenance) {
    if (provenance.seed !== undefined) meta.push(`# seed,${provenance.seed}`);
    if (provenance.episodes !== undefined) meta.push(`# episodes,${provenance.episodes}`);
    if (provenance.weights) {
      const w = provenance.weights;
      meta.push(
        `# w_deliver,${w.deliver},w_latency,${w.latency},w_drop,${w.drop},w_queue,${w.queue}`
      );
    }
    if (provenance.truncated !== undefined) {
      meta.push(`# truncated,${provenance.truncated}`);
    }
  }

  const dataLines = rows.map((r) =>
    [
      r.tick,
      r.elapsedMs,
      r.event,
      r.failedLinks.length > 0 ? r.failedLinks.join(';') : 'none',
      r.congestionMultiplier,
      r.qRoute,
      r.dijkstraRoute,
      r.qLatencyMs,
      r.dijkstraLatencyMs,
      r.dijkstraLatencyMs - r.qLatencyMs,
      r.qLatencyStdMs.toFixed(2),
      r.dijkstraLatencyStdMs.toFixed(2),
      r.qDropsTotal,
      r.dijkstraDropsTotal,
      r.dijkstraSpfState,
      r.maxQueueBucket,
    ]
      .map(escapeCsv)
      .join(',')
  );

  return [...meta, HEADERS.join(','), ...dataLines].join('\n');
}

export function downloadBenchmarkCsv(
  rows: TelemetryRow[],
  provenance?: ExportProvenance
): void {
  const csv = buildBenchmarkCsv(rows, provenance);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  a.href = url;
  a.download = `rl-hop-benchmark-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
