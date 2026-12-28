import { NodeShapeOption } from '../StyleMenu';
import { polygonPoints } from './geometry';

interface NodeShapeGroupProps {
  shape: NodeShapeOption;
  x: number;
  y: number;
  activeSegments: number;
  arcColor: string;
  nodeStroke: string;
  isSelected: boolean;
  isSyncedNode: boolean;
  isHighAndAnimated: boolean;
}

export function NodeShapeGroup({
  shape,
  x,
  y,
  activeSegments,
  arcColor,
  nodeStroke,
  isSelected,
  isSyncedNode,
  isHighAndAnimated,
}: NodeShapeGroupProps) {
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

      {shape === 'chip' && (
        <g className="pointer-events-none" stroke="#5E5E58" strokeWidth={1.2}>
          <line x1={x - 6} y1={y - 10.6} x2={x - 6} y2={y - 9} />
          <line x1={x + 6} y1={y - 10.6} x2={x + 6} y2={y - 9} />
          <line x1={x - 6} y1={y + 9} x2={x - 6} y2={y + 10.6} />
          <line x1={x + 6} y1={y + 9} x2={x + 6} y2={y + 10.6} />
        </g>
      )}

      {renderPerimeterShape(12.5, '#383835', 1.6, 'none', trackDash, 0)}

      {activeSegments > 0 &&
        Array.from({ length: activeSegments }).map((_, segIdx) => (
          <g key={`seg-${segIdx}`}>
            {renderPerimeterShape(12.5, arcColor, 1.75, 'none', '30 99', -segIdx * 33)}
          </g>
        ))}

      {renderPerimeterShape(9.2, nodeStroke, strokeW, '#1C1C1A')}
    </>
  );
}
