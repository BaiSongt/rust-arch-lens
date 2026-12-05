import type { EdgeStyle, NodeKindName } from './types';

export const NODE_WIDTH = 156;
export const NODE_HEIGHT = 60;

export const KIND_STYLES: Record<
  NodeKindName,
  { badge: string; bg: string; text: string; border: string }
> = {
  Struct: {
    badge: 'S',
    bg: 'bg-sky-500/20',
    text: 'text-sky-400',
    border: 'border-sky-500/40',
  },
  Trait: {
    badge: 'T',
    bg: 'bg-violet-500/20',
    text: 'text-violet-400',
    border: 'border-violet-500/40',
  },
  Enum: {
    badge: 'E',
    bg: 'bg-amber-500/20',
    text: 'text-amber-400',
    border: 'border-amber-500/40',
  },
  Module: {
    badge: 'M',
    bg: 'bg-emerald-500/20',
    text: 'text-emerald-400',
    border: 'border-emerald-500/40',
  },
};

export interface Point {
  x: number;
  y: number;
}

export interface EdgePathResult {
  d: string;
  labelX: number;
  labelY: number;
}

/**
 * Computes SVG path data and exact midpoint label coordinates for
 * three line routing styles: orthogonal polyline, arc curve, and cubic bezier.
 */
export function computeEdgePath(
  p1: Point,
  p2: Point,
  edgeStyle: EdgeStyle,
  isReverseCycle = false
): EdgePathResult {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.hypot(dx, dy) || 1;
  const offsetSign = isReverseCycle ? -1 : 1;

  // 1. Orthogonal Polyline with rounded corners
  if (edgeStyle === 'polyline') {
    const r = 10;
    const isHorizontalPrimary = Math.abs(dx) >= Math.abs(dy);

    if (isHorizontalPrimary) {
      const midX = p1.x + dx / 2 + (isReverseCycle ? 28 : 0);
      if (Math.abs(dy) < r * 2) {
        return {
          d: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`,
          labelX: (p1.x + p2.x) / 2,
          labelY: (p1.y + p2.y) / 2,
        };
      }
      const sx = midX >= p1.x ? 1 : -1;
      const sy = dy >= 0 ? 1 : -1;
      const ex = p2.x >= midX ? 1 : -1;
      const d = [
        `M ${p1.x} ${p1.y}`,
        `L ${midX - sx * r} ${p1.y}`,
        `Q ${midX} ${p1.y} ${midX} ${p1.y + sy * r}`,
        `L ${midX} ${p2.y - sy * r}`,
        `Q ${midX} ${p2.y} ${midX + ex * r} ${p2.y}`,
        `L ${p2.x} ${p2.y}`,
      ].join(' ');
      return { d, labelX: midX, labelY: (p1.y + p2.y) / 2 };
    } else {
      const midY = p1.y + dy / 2 + (isReverseCycle ? 28 : 0);
      if (Math.abs(dx) < r * 2) {
        return {
          d: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`,
          labelX: (p1.x + p2.x) / 2,
          labelY: (p1.y + p2.y) / 2,
        };
      }
      const sy = midY >= p1.y ? 1 : -1;
      const sx = dx >= 0 ? 1 : -1;
      const ey = p2.y >= midY ? 1 : -1;
      const d = [
        `M ${p1.x} ${p1.y}`,
        `L ${p1.x} ${midY - sy * r}`,
        `Q ${p1.x} ${midY} ${p1.x + sx * r} ${midY}`,
        `L ${p2.x - sx * r} ${midY}`,
        `Q ${p2.x} ${midY} ${p2.x} ${midY + ey * r}`,
        `L ${p2.x} ${p2.y}`,
      ].join(' ');
      return { d, labelX: (p1.x + p2.x) / 2, labelY: midY };
    }
  }

  // 2. Smooth Arc Curve (Quadratic Bezier bowing perpendicular to chord)
  if (edgeStyle === 'curve') {
    const bow = Math.min(72, dist * 0.24) * offsetSign;
    const nx = -dy / dist;
    const ny = dx / dist;
    const cx = (p1.x + p2.x) / 2 + nx * bow;
    const cy = (p1.y + p2.y) / 2 + ny * bow;
    const labelX = 0.25 * p1.x + 0.5 * cx + 0.25 * p2.x;
    const labelY = 0.25 * p1.y + 0.5 * cy + 0.25 * p2.y;
    return {
      d: `M ${p1.x} ${p1.y} Q ${cx} ${cy} ${p2.x} ${p2.y}`,
      labelX,
      labelY,
    };
  }

  // 3. Cubic Bezier S-Curve
  const isHorizontalPrimary = Math.abs(dx) >= Math.abs(dy);
  let cx1: number;
  let cy1: number;
  let cx2: number;
  let cy2: number;
  if (isHorizontalPrimary) {
    const tangent = Math.max(60, Math.abs(dx) * 0.45);
    const dir = dx >= 0 ? 1 : -1;
    const shiftY = isReverseCycle ? 36 : 0;
    cx1 = p1.x + dir * tangent;
    cy1 = p1.y + shiftY;
    cx2 = p2.x - dir * tangent;
    cy2 = p2.y + shiftY;
  } else {
    const tangent = Math.max(60, Math.abs(dy) * 0.45);
    const dir = dy >= 0 ? 1 : -1;
    const shiftX = isReverseCycle ? 36 : 0;
    cx1 = p1.x + shiftX;
    cy1 = p1.y + dir * tangent;
    cx2 = p2.x + shiftX;
    cy2 = p2.y - dir * tangent;
  }
  const labelX = 0.125 * p1.x + 0.375 * cx1 + 0.375 * cx2 + 0.125 * p2.x;
  const labelY = 0.125 * p1.y + 0.375 * cy1 + 0.375 * cy2 + 0.125 * p2.y;
  return {
    d: `M ${p1.x} ${p1.y} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${p2.x} ${p2.y}`,
    labelX,
    labelY,
  };
}
