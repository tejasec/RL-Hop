import { useEffect, useRef } from 'react';
import { NodeId } from '../sim/topology';

export type NodeShapeOption = 'circle' | 'hexagon' | 'diamond' | 'chip';
export type EdgeStyleOption = 'straight' | 'curved' | 'circuit' | 'flow';
export type LayoutPresetOption = 'diamond' | 'hex' | 'bus' | 'compact';

export interface StyleConfig {
  nodeShape: NodeShapeOption;
  edgeStyle: EdgeStyleOption;
  layoutPreset: LayoutPresetOption;
  showTrailsAndGlow: boolean;
  calmMode: boolean;
  showHoverGuides: boolean;
}

export const DEFAULT_STYLE_CONFIG: StyleConfig = {
  nodeShape: 'circle',
  edgeStyle: 'straight',
  layoutPreset: 'diamond',
  showTrailsAndGlow: true,
  calmMode: false,
  showHoverGuides: true,
};

export const LAYOUT_COORDINATES: Record<
  LayoutPresetOption,
  Record<NodeId, { xPct: number; yPct: number }>
> = {
  diamond: {
    S: { xPct: 12, yPct: 50 },
    A: { xPct: 37, yPct: 20 },
    B: { xPct: 37, yPct: 50 },
    C: { xPct: 37, yPct: 80 },
    E: { xPct: 63, yPct: 20 },
    D: { xPct: 63, yPct: 50 },
    F: { xPct: 63, yPct: 80 },
    T: { xPct: 88, yPct: 50 },
  },
  hex: {
    S: { xPct: 10, yPct: 50 },
    A: { xPct: 33, yPct: 18 },
    E: { xPct: 67, yPct: 18 },
    T: { xPct: 90, yPct: 50 },
    F: { xPct: 67, yPct: 82 },
    C: { xPct: 33, yPct: 82 },
    B: { xPct: 37, yPct: 50 },
    D: { xPct: 63, yPct: 50 },
  },
  bus: {
    S: { xPct: 14, yPct: 28 },
    B: { xPct: 38, yPct: 28 },
    D: { xPct: 62, yPct: 28 },
    T: { xPct: 86, yPct: 28 },
    A: { xPct: 14, yPct: 72 },
    E: { xPct: 38, yPct: 72 },
    C: { xPct: 62, yPct: 72 },
    F: { xPct: 86, yPct: 72 },
  },
  compact: {
    S: { xPct: 13, yPct: 50 },
    A: { xPct: 37, yPct: 27 },
    B: { xPct: 37, yPct: 50 },
    C: { xPct: 37, yPct: 73 },
    E: { xPct: 63, yPct: 27 },
    D: { xPct: 63, yPct: 50 },
    F: { xPct: 63, yPct: 73 },
    T: { xPct: 87, yPct: 50 },
  },
};

interface StyleMenuProps {
  open: boolean;
  config: StyleConfig;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onChange: (next: StyleConfig) => void;
  onClose: () => void;
}

export function StyleMenu({
  open,
  config,
  anchorRef,
  onChange,
  onClose,
}: StyleMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        anchorRef.current &&
        !anchorRef.current.contains(target)
      ) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  const pillBtn = (active: boolean) =>
    `font-mono text-[0.65625rem] px-2 py-1 rounded-[5px] border transition-colors cursor-pointer text-left ${
      active
        ? 'bg-[#4A9EFF]/18 border-[#4A9EFF]/60 text-[#F0F0EC] font-medium'
        : 'bg-[#20201E] border-[#2E2E2C] text-[#9A9A95] hover:text-[#E8E6E1] hover:border-[#3C3C39]'
    }`;

  return (
    <div
      ref={menuRef}
      role="dialog"
      aria-label="Topology style options"
      className="absolute left-0 top-full mt-1.5 z-40 w-[18.5rem] max-w-[calc(100vw-2rem)] rounded-[8px] bg-[#141413]/98 border border-[#3C3C39] p-3 shadow-2xl specular-surface flex flex-col gap-3"
    >
      {/* Node Shape */}
      <div className="flex flex-col gap-1.5">
        <span className="text-[0.65625rem] font-semibold uppercase tracking-wider text-[#8E8E89]">
          Node Shape
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'circle', label: 'Circle' },
              { id: 'hexagon', label: 'Hexagon' },
              { id: 'diamond', label: 'Diamond' },
              { id: 'chip', label: 'Switch Chip' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange({ ...config, nodeShape: opt.id })}
              className={pillBtn(config.nodeShape === opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Route / Edge Style */}
      <div className="flex flex-col gap-1.5">
        <span className="text-[0.65625rem] font-semibold uppercase tracking-wider text-[#8E8E89]">
          Route / Edge Style
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'straight', label: 'Straight' },
              { id: 'curved', label: 'Curved' },
              { id: 'circuit', label: 'Circuit (90°)' },
              { id: 'flow', label: 'Directional Flow' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange({ ...config, edgeStyle: opt.id })}
              className={pillBtn(config.edgeStyle === opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Graph Layout Shape */}
      <div className="flex flex-col gap-1.5">
        <span className="text-[0.65625rem] font-semibold uppercase tracking-wider text-[#8E8E89]">
          Graph Layout Shape
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'diamond', label: 'Diamond (1-3-3-1)' },
              { id: 'hex', label: 'Hex Ring' },
              { id: 'bus', label: 'Dual Bus (2×4)' },
              { id: 'compact', label: 'Compact Mesh' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange({ ...config, layoutPreset: opt.id })}
              className={pillBtn(config.layoutPreset === opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Visual & Calm Toggles */}
      <div className="flex flex-col gap-1.5 border-t border-[#2E2E2C] pt-2">
        <span className="text-[0.65625rem] font-semibold uppercase tracking-wider text-[#8E8E89]">
          Visual &amp; Calm Toggles
        </span>
        {(
          [
            { key: 'showTrailsAndGlow', label: 'Packet Trails & Glow' },
            { key: 'calmMode', label: 'Calm Mode (0.5×, soft glow)' },
            { key: 'showHoverGuides', label: 'UI Hover Guides' },
          ] as const
        ).map((item) => (
          <label
            key={item.key}
            className="flex items-center justify-between gap-2 text-[0.71875rem] text-[#C8C8C3] cursor-pointer py-0.5"
          >
            <span>{item.label}</span>
            <input
              type="checkbox"
              checked={config[item.key]}
              onChange={(e) =>
                onChange({ ...config, [item.key]: e.target.checked })
              }
              className="accent-[#4A9EFF] cursor-pointer"
            />
          </label>
        ))}
      </div>
    </div>
  );
}
