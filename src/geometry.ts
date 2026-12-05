export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Matrix2x3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number]
];

export interface Segment {
  readonly start: Point;
  readonly end: Point;
}

export interface LinePiece {
  readonly kind: "line";
  readonly start: Point;
  readonly end: Point;
}

export interface CubicPiece {
  readonly kind: "cubic";
  readonly start: Point;
  readonly cp1: Point;
  readonly cp2: Point;
  readonly end: Point;
}

export type PathPiece = LinePiece | CubicPiece;

export interface PolylineChain {
  readonly pieces: readonly PathPiece[];
  readonly closed: boolean;
}

export interface SegmentIntersection {
  readonly point: Point;
  readonly t: number;
  readonly s: number;
}

export interface IntersectionOptions {
  readonly parallelEps?: number;
  readonly endpointEps?: number;
}

export interface VectorVertexLike {
  readonly x: number;
  readonly y: number;
}

export interface VectorSegmentLike {
  readonly start: number;
  readonly end: number;
  readonly tangentStart?: Point;
  readonly tangentEnd?: Point;
}

export interface RectBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type PathCommand =
  | { readonly type: "M"; readonly x: number; readonly y: number }
  | { readonly type: "L"; readonly x: number; readonly y: number }
  | {
      readonly type: "C";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly x: number;
      readonly y: number;
    }
  | { readonly type: "Z" };

export interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface SemicircleBezier {
  readonly entry: Point;
  readonly cp1: Point;
  readonly cp2: Point;
  readonly apex: Point;
  readonly cp3: Point;
  readonly cp4: Point;
  readonly exit: Point;
}

export interface PlannedNodeItem {
  readonly id: string;
  readonly chains: readonly PolylineChain[];
  readonly radius: number;
}

export interface CrossingPlan {
  readonly crossingsByItem: ReadonlyMap<number, ReadonlyMap<string, readonly number[]>>;
  readonly totalCrossings: number;
}

export interface AssembledVectorPath {
  readonly data: string;
  readonly origin: Point;
  readonly firstVertexLocal: Point;
  readonly firstVertexParent: Point;
  readonly boundsParent: Bounds;
  readonly commandsParent: readonly PathCommand[];
  readonly hopCount: number;
}

export const IDENTITY_TRANSFORM: Matrix2x3 = [
  [1, 0, 0],
  [0, 1, 0]
];

/** Exact cubic Bézier constant for a 90-degree circular arc: 4 * (sqrt(2) - 1) / 3 */
export const BEZIER_CIRCLE_K = 0.5522847498;

const DEFAULT_PARALLEL_EPS = 1e-6;
const DEFAULT_ENDPOINT_EPS = 1e-3;
const TANGENT_EPS = 1e-4;
const COINCIDENT_EPS = 1e-6;

export function applyTransform(m: Matrix2x3, p: Point): Point {
  return {
    x: m[0][0] * p.x + m[0][1] * p.y + m[0][2],
    y: m[1][0] * p.x + m[1][1] * p.y + m[1][2]
  };
}

export function multiplyTransforms(a: Matrix2x3, b: Matrix2x3): Matrix2x3 {
  return [
    [
      a[0][0] * b[0][0] + a[0][1] * b[1][0],
      a[0][0] * b[0][1] + a[0][1] * b[1][1],
      a[0][0] * b[0][2] + a[0][1] * b[1][2] + a[0][2]
    ],
    [
      a[1][0] * b[0][0] + a[1][1] * b[1][0],
      a[1][0] * b[0][1] + a[1][1] * b[1][1],
      a[1][0] * b[0][2] + a[1][1] * b[1][2] + a[1][2]
    ]
  ];
}

export function invertTransform(m: Matrix2x3): Matrix2x3 | null {
  const a = m[0][0];
  const b = m[0][1];
  const tx = m[0][2];
  const c = m[1][0];
  const d = m[1][1];
  const ty = m[1][2];

  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) {
    return null;
  }

  const invDet = 1 / det;
  const ia = d * invDet;
  const ib = -b * invDet;
  const ic = -c * invDet;
  const id = a * invDet;
  const itx = -(ia * tx + ib * ty);
  const ity = -(ic * tx + id * ty);

  return [
    [ia, ib, itx],
    [ic, id, ity]
  ];
}

export function toAbsolutePoint(
  absoluteTransform: Matrix2x3,
  localPoint: Point,
  vectorTransform?: Matrix2x3
): Point {
  const pt = vectorTransform ? applyTransform(vectorTransform, localPoint) : localPoint;
  return applyTransform(absoluteTransform, pt);
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function segmentDirectionAndLength(
  p1: Point,
  p2: Point
): { readonly dir: Point; readonly len: number } | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-9) {
    return null;
  }
  return {
    dir: { x: dx / len, y: dy / len },
    len
  };
}

/**
 * Extract absolute endpoints for a Figma LINE node.
 * In Figma local coordinates, a LINE spans from (0, 0) to (line.width, 0).
 */
export function extractLineSegment(
  width: number,
  absoluteTransform: Matrix2x3,
  vectorTransform?: Matrix2x3
): Segment {
  return {
    start: toAbsolutePoint(absoluteTransform, { x: 0, y: 0 }, vectorTransform),
    end: toAbsolutePoint(absoluteTransform, { x: width, y: 0 }, vectorTransform)
  };
}

function hasNonZeroTangent(tangent?: Point): boolean {
  if (!tangent) return false;
  return Math.hypot(tangent.x, tangent.y) > TANGENT_EPS;
}

/**
 * Extract ordered open and closed polyline chains from a Figma VectorNetwork.
 * Straight segments become LinePiece items (eligible for hopping/crossing);
 * curved Bézier segments are preserved intact as CubicPiece items.
 */
export function extractPolylineChainsFromVectorNetwork(
  vertices: readonly VectorVertexLike[],
  segments: readonly VectorSegmentLike[],
  absoluteTransform: Matrix2x3,
  vectorTransform?: Matrix2x3
): PolylineChain[] {
  if (vertices.length === 0 || segments.length === 0) {
    return [];
  }

  interface EdgeRef {
    readonly segIndex: number;
    readonly otherVertex: number;
    readonly forward: boolean;
  }

  const adj = new Map<number, EdgeRef[]>();
  const validSegIndices: number[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (
      seg.start < 0 ||
      seg.start >= vertices.length ||
      seg.end < 0 ||
      seg.end >= vertices.length
    ) {
      continue;
    }
    validSegIndices.push(i);
    if (!adj.has(seg.start)) adj.set(seg.start, []);
    if (!adj.has(seg.end)) adj.set(seg.end, []);
    adj.get(seg.start)!.push({ segIndex: i, otherVertex: seg.end, forward: true });
    if (seg.start !== seg.end) {
      adj.get(seg.end)!.push({ segIndex: i, otherVertex: seg.start, forward: false });
    }
  }

  const visited = new Set<number>();
  const chains: PolylineChain[] = [];

  const makePiece = (segIndex: number, forward: boolean): PathPiece => {
    const seg = segments[segIndex];
    const fromIdx = forward ? seg.start : seg.end;
    const toIdx = forward ? seg.end : seg.start;
    const vFrom = vertices[fromIdx];
    const vTo = vertices[toIdx];
    const startAbs = toAbsolutePoint(absoluteTransform, vFrom, vectorTransform);
    const endAbs = toAbsolutePoint(absoluteTransform, vTo, vectorTransform);

    const tanStart = forward ? seg.tangentStart : seg.tangentEnd;
    const tanEnd = forward ? seg.tangentEnd : seg.tangentStart;

    if (hasNonZeroTangent(tanStart) || hasNonZeroTangent(tanEnd)) {
      const cp1Local: Point = {
        x: vFrom.x + (tanStart?.x ?? 0),
        y: vFrom.y + (tanStart?.y ?? 0)
      };
      const cp2Local: Point = {
        x: vTo.x + (tanEnd?.x ?? 0),
        y: vTo.y + (tanEnd?.y ?? 0)
      };
      return {
        kind: "cubic",
        start: startAbs,
        cp1: toAbsolutePoint(absoluteTransform, cp1Local, vectorTransform),
        cp2: toAbsolutePoint(absoluteTransform, cp2Local, vectorTransform),
        end: endAbs
      };
    }

    return {
      kind: "line",
      start: startAbs,
      end: endAbs
    };
  };

  const walkFrom = (startVertex: number): void => {
    const startEdges = adj.get(startVertex);
    if (!startEdges) return;

    for (const firstEdge of startEdges) {
      if (visited.has(firstEdge.segIndex)) continue;

      const pieces: PathPiece[] = [];
      let currentVertex = startVertex;
      let nextEdge: EdgeRef | undefined = firstEdge;

      while (nextEdge) {
        visited.add(nextEdge.segIndex);
        pieces.push(makePiece(nextEdge.segIndex, nextEdge.forward));
        currentVertex = nextEdge.otherVertex;

        if (currentVertex === startVertex) {
          break;
        }

        const outgoing: EdgeRef[] = adj.get(currentVertex) ?? [];
        nextEdge = outgoing.find((e) => !visited.has(e.segIndex));
      }

      if (pieces.length > 0) {
        chains.push({
          pieces,
          closed: currentVertex === startVertex && pieces.length > 1
        });
      }
    }
  };

  // First walk from open endpoints (degree 1) and branch vertices (degree != 2)
  const vertexIds = Array.from(adj.keys()).sort((a, b) => a - b);
  for (const vId of vertexIds) {
    const degree = adj.get(vId)?.length ?? 0;
    if (degree === 1) {
      walkFrom(vId);
    }
  }
  for (const vId of vertexIds) {
    const degree = adj.get(vId)?.length ?? 0;
    if (degree !== 2) {
      walkFrom(vId);
    }
  }
  // Finally walk remaining closed loops (all vertices degree 2)
  for (const segIndex of validSegIndices) {
    if (!visited.has(segIndex)) {
      walkFrom(segments[segIndex].start);
    }
  }

  return chains;
}

/**
 * Resolve a FigJam connector magnet anchor on a node's absolute bounding box.
 */
export function resolveConnectorMagnetPoint(
  box: RectBox,
  magnet: string,
  toward?: Point
): Point {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  switch (magnet) {
    case "TOP":
      return { x: cx, y: box.y };
    case "BOTTOM":
      return { x: cx, y: box.y + box.height };
    case "LEFT":
      return { x: box.x, y: cy };
    case "RIGHT":
      return { x: box.x + box.width, y: cy };
    case "AUTO":
      if (toward) {
        const dx = toward.x - cx;
        const dy = toward.y - cy;
        if (Math.abs(dx) >= Math.abs(dy)) {
          return dx >= 0 ? { x: box.x + box.width, y: cy } : { x: box.x, y: cy };
        }
        return dy >= 0 ? { x: cx, y: box.y + box.height } : { x: cx, y: box.y };
      }
      return { x: cx, y: cy };
    case "CENTER":
    case "NONE":
    default:
      return { x: cx, y: cy };
  }
}

/**
 * Build a straight or orthogonal elbowed polyline chain for a FigJam connector.
 */
export function buildConnectorPolyline(
  start: Point,
  end: Point,
  lineType: "STRAIGHT" | "ELBOWED" | "CURVED",
  startMagnet?: string
): PolylineChain | null {
  if (distance(start, end) <= 1e-6) {
    return null;
  }

  if (
    lineType === "ELBOWED" &&
    Math.abs(end.x - start.x) > 1e-3 &&
    Math.abs(end.y - start.y) > 1e-3
  ) {
    const verticalFirst =
      startMagnet === "TOP" ||
      startMagnet === "BOTTOM" ||
      (startMagnet !== "LEFT" &&
        startMagnet !== "RIGHT" &&
        Math.abs(end.y - start.y) > Math.abs(end.x - start.x));

    const pts: Point[] = verticalFirst
      ? [
          start,
          { x: start.x, y: (start.y + end.y) / 2 },
          { x: end.x, y: (start.y + end.y) / 2 },
          end
        ]
      : [
          start,
          { x: (start.x + end.x) / 2, y: start.y },
          { x: (start.x + end.x) / 2, y: end.y },
          end
        ];

    const pieces: LinePiece[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      if (distance(pts[i], pts[i + 1]) > 1e-6) {
        pieces.push({ kind: "line", start: pts[i], end: pts[i + 1] });
      }
    }
    return pieces.length > 0 ? { pieces, closed: false } : null;
  }

  return {
    pieces: [{ kind: "line", start, end }],
    closed: false
  };
}

/**
 * Bounded finite segment-segment intersection.
 * Returns null if segments are parallel/collinear, do not overlap within
 * their finite extents (0 < t < len1 and 0 < s < len2), or merely touch at
 * endpoints within `endpointEps`.
 */
export function intersectSegments(
  a: Segment,
  b: Segment,
  options: IntersectionOptions = {}
): SegmentIntersection | null {
  const parallelEps = options.parallelEps ?? DEFAULT_PARALLEL_EPS;
  const endpointEps = options.endpointEps ?? DEFAULT_ENDPOINT_EPS;

  const infoA = segmentDirectionAndLength(a.start, a.end);
  const infoB = segmentDirectionAndLength(b.start, b.end);
  if (!infoA || !infoB) {
    return null;
  }

  const { dir: u1, len: len1 } = infoA;
  const { dir: u2, len: len2 } = infoB;

  const denom = u1.x * u2.y - u1.y * u2.x;
  if (Math.abs(denom) < parallelEps) {
    return null;
  }

  const rx = b.start.x - a.start.x;
  const ry = b.start.y - a.start.y;

  const t = (rx * u2.y - ry * u2.x) / denom;
  const s = (rx * u1.y - ry * u1.x) / denom;

  if (t <= endpointEps || t >= len1 - endpointEps) {
    return null;
  }
  if (s <= endpointEps || s >= len2 - endpointEps) {
    return null;
  }

  return {
    point: {
      x: a.start.x + t * u1.x,
      y: a.start.y + t * u1.y
    },
    t,
    s
  };
}

/**
 * Compute a canonical unit normal for the semicircle bulge.
 * For any non-vertical segment, always bulges upward in Figma canvas coordinates (y < 0),
 * independent of whether the segment was drawn left-to-right or right-to-left.
 * For strictly vertical segments, bulges consistently rightward (x > 0).
 */
export function computeBulgeNormal(unitDir: Point, flip = false): Point {
  const n1: Point = { x: unitDir.y, y: -unitDir.x };
  const n2: Point = { x: -unitDir.y, y: unitDir.x };

  let chosen: Point;
  if (n1.y < -1e-9) {
    chosen = n1;
  } else if (n2.y < -1e-9) {
    chosen = n2;
  } else {
    chosen = n1.x >= n2.x ? n1 : n2;
  }

  return flip ? { x: -chosen.x, y: -chosen.y } : chosen;
}

/**
 * Construct the two cubic Bézier curves forming a semicircle of given radius
 * centered at `center`, oriented directly along `unitDir` and bulging along `normal`.
 * Eliminates any reliance on Figma node `rotation`.
 */
export function buildSemicircleBeziers(
  center: Point,
  unitDir: Point,
  normal: Point,
  radius: number
): SemicircleBezier {
  const kr = BEZIER_CIRCLE_K * radius;

  const entry: Point = {
    x: center.x - radius * unitDir.x,
    y: center.y - radius * unitDir.y
  };
  const apex: Point = {
    x: center.x + radius * normal.x,
    y: center.y + radius * normal.y
  };
  const exit: Point = {
    x: center.x + radius * unitDir.x,
    y: center.y + radius * unitDir.y
  };

  const cp1: Point = {
    x: entry.x + kr * normal.x,
    y: entry.y + kr * normal.y
  };
  const cp2: Point = {
    x: apex.x - kr * unitDir.x,
    y: apex.y - kr * unitDir.y
  };
  const cp3: Point = {
    x: apex.x + kr * unitDir.x,
    y: apex.y + kr * unitDir.y
  };
  const cp4: Point = {
    x: exit.x + kr * normal.x,
    y: exit.y + kr * normal.y
  };

  return { entry, cp1, cp2, apex, cp3, cp4, exit };
}

export function evaluateCubicBezier(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  u: number
): Point {
  const mu = 1 - u;
  const mu2 = mu * mu;
  const mu3 = mu2 * mu;
  const u2 = u * u;
  const u3 = u2 * u;

  return {
    x: mu3 * p0.x + 3 * mu2 * u * p1.x + 3 * mu * u2 * p2.x + u3 * p3.x,
    y: mu3 * p0.y + 3 * mu2 * u * p1.y + 3 * mu * u2 * p2.y + u3 * p3.y
  };
}

/**
 * Sort crossing distances along a segment, drop crossings too close to endpoints
 * to fit a semicircle without overhanging, and coalesce/skip degenerate adjacent
 * crossings closer than one gap diameter (2 * radius).
 */
export function coalesceCrossings(
  rawTs: readonly number[],
  segmentLength: number,
  radius: number
): number[] {
  if (rawTs.length === 0 || radius <= 0 || segmentLength < 2 * radius - COINCIDENT_EPS) {
    return [];
  }

  const diameter = 2 * radius;
  const sorted = rawTs
    .filter((t) => t >= radius - COINCIDENT_EPS && t <= segmentLength - radius + COINCIDENT_EPS)
    .map((t) => Math.max(radius, Math.min(segmentLength - radius, t)))
    .sort((a, b) => a - b);

  const accepted: number[] = [];
  let i = 0;

  while (i < sorted.length) {
    const clusterStart = sorted[i];
    let clusterEnd = clusterStart;
    let j = i + 1;

    // Coalesce crossings within one gap diameter into a single centered hop
    while (j < sorted.length && sorted[j] - clusterStart < diameter - COINCIDENT_EPS) {
      clusterEnd = sorted[j];
      j++;
    }

    const center = (clusterStart + clusterEnd) / 2;
    const clampedCenter = Math.max(radius, Math.min(segmentLength - radius, center));

    if (
      accepted.length === 0 ||
      clampedCenter - accepted[accepted.length - 1] >= diameter - COINCIDENT_EPS
    ) {
      accepted.push(clampedCenter);
    }

    i = j;
  }

  return accepted;
}

/**
 * Split a single straight segment into straight sub-segments joined seamlessly
 * by cubic-Bézier semicircles at each valid crossing.
 * Returns path commands starting from `seg.start` (caller emits the initial M).
 */
export function splitLineSegmentWithHops(
  seg: Segment,
  rawCrossingTs: readonly number[],
  radius: number,
  flipNormal = false
): { readonly commands: PathCommand[]; readonly hopCount: number } {
  const info = segmentDirectionAndLength(seg.start, seg.end);
  if (!info) {
    return { commands: [], hopCount: 0 };
  }

  const { dir, len } = info;
  const hops = coalesceCrossings(rawCrossingTs, len, radius);
  if (hops.length === 0) {
    return {
      commands: [{ type: "L", x: seg.end.x, y: seg.end.y }],
      hopCount: 0
    };
  }

  const normal = computeBulgeNormal(dir, flipNormal);
  const commands: PathCommand[] = [];
  let cursor = seg.start;

  for (const t of hops) {
    const center: Point = {
      x: seg.start.x + t * dir.x,
      y: seg.start.y + t * dir.y
    };
    const arc = buildSemicircleBeziers(center, dir, normal, radius);

    if (distance(cursor, arc.entry) > COINCIDENT_EPS) {
      commands.push({ type: "L", x: arc.entry.x, y: arc.entry.y });
    }

    commands.push(
      {
        type: "C",
        x1: arc.cp1.x,
        y1: arc.cp1.y,
        x2: arc.cp2.x,
        y2: arc.cp2.y,
        x: arc.apex.x,
        y: arc.apex.y
      },
      {
        type: "C",
        x1: arc.cp3.x,
        y1: arc.cp3.y,
        x2: arc.cp4.x,
        y2: arc.cp4.y,
        x: arc.exit.x,
        y: arc.exit.y
      }
    );

    cursor = arc.exit;
  }

  if (distance(cursor, seg.end) > COINCIDENT_EPS) {
    commands.push({ type: "L", x: seg.end.x, y: seg.end.y });
  }

  return { commands, hopCount: hops.length };
}

/**
 * Deterministic rule choosing which of two crossing segments jumps over the other.
 * The more horizontal segment jumps (matching classic schematic conventions);
 * ties break deterministically in favor of the earlier selection index.
 */
export function chooseJumperIndex(
  dirA: Point,
  dirB: Point,
  indexA: number,
  indexB: number
): number {
  const horizA = Math.abs(dirA.x);
  const horizB = Math.abs(dirB.x);
  if (horizA > horizB + 1e-6) {
    return indexA;
  }
  if (horizB > horizA + 1e-6) {
    return indexB;
  }
  return indexA <= indexB ? indexA : indexB;
}

export function chainPieceKey(chainIndex: number, pieceIndex: number): string {
  return `${chainIndex}:${pieceIndex}`;
}

/**
 * Find all finite interior intersections across 2+ selected items and assign each
 * crossing to the winning jumping item/chain/piece.
 */
export function planMultiNodeCrossings(
  items: readonly PlannedNodeItem[],
  options: IntersectionOptions = {}
): CrossingPlan {
  const crossingsByItem = new Map<number, Map<string, number[]>>();
  let totalCrossings = 0;

  const record = (itemIdx: number, chainIdx: number, pieceIdx: number, t: number): void => {
    let itemMap = crossingsByItem.get(itemIdx);
    if (!itemMap) {
      itemMap = new Map<string, number[]>();
      crossingsByItem.set(itemIdx, itemMap);
    }
    const key = chainPieceKey(chainIdx, pieceIdx);
    let list = itemMap.get(key);
    if (!list) {
      list = [];
      itemMap.set(key, list);
    }
    list.push(t);
    totalCrossings++;
  };

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const itemA = items[i];
      const itemB = items[j];

      for (let ca = 0; ca < itemA.chains.length; ca++) {
        const chainA = itemA.chains[ca];
        for (let pa = 0; pa < chainA.pieces.length; pa++) {
          const pieceA = chainA.pieces[pa];
          if (pieceA.kind !== "line") continue;
          const infoA = segmentDirectionAndLength(pieceA.start, pieceA.end);
          if (!infoA) continue;

          for (let cb = 0; cb < itemB.chains.length; cb++) {
            const chainB = itemB.chains[cb];
            for (let pb = 0; pb < chainB.pieces.length; pb++) {
              const pieceB = chainB.pieces[pb];
              if (pieceB.kind !== "line") continue;
              const infoB = segmentDirectionAndLength(pieceB.start, pieceB.end);
              if (!infoB) continue;

              const hit = intersectSegments(pieceA, pieceB, options);
              if (!hit) continue;

              const winner = chooseJumperIndex(infoA.dir, infoB.dir, i, j);
              if (winner === i) {
                record(i, ca, pa, hit.t);
              } else {
                record(j, cb, pb, hit.s);
              }
            }
          }
        }
      }
    }
  }

  return { crossingsByItem, totalCrossings };
}

function cubicExtrema1D(p0: number, p1: number, p2: number, p3: number): number[] {
  const values = [p0, p3];
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;

  const evalAt = (u: number): number => {
    const mu = 1 - u;
    return mu * mu * mu * p0 + 3 * mu * mu * u * p1 + 3 * mu * u * u * p2 + u * u * u * p3;
  };

  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) {
      const u = -c / b;
      if (u > 0 && u < 1) {
        values.push(evalAt(u));
      }
    }
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sqrtDisc = Math.sqrt(disc);
      const u1 = (-b + sqrtDisc) / (2 * a);
      const u2 = (-b - sqrtDisc) / (2 * a);
      if (u1 > 0 && u1 < 1) values.push(evalAt(u1));
      if (u2 > 0 && u2 < 1) values.push(evalAt(u2));
    }
  }

  return values;
}

/**
 * Compute the exact tight geometric bounding box of M/L/C/Z path commands,
 * solving analytic extrema for cubic Bézier segments.
 */
export function computePathBounds(commands: readonly PathCommand[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let curX = 0;
  let curY = 0;

  const include = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (const cmd of commands) {
    if (cmd.type === "M" || cmd.type === "L") {
      include(cmd.x, cmd.y);
      curX = cmd.x;
      curY = cmd.y;
    } else if (cmd.type === "C") {
      const xs = cubicExtrema1D(curX, cmd.x1, cmd.x2, cmd.x);
      const ys = cubicExtrema1D(curY, cmd.y1, cmd.y2, cmd.y);
      for (const x of xs) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      for (const y of ys) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      curX = cmd.x;
      curY = cmd.y;
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  return { minX, minY, maxX, maxY };
}

export function transformPathCommands(
  commands: readonly PathCommand[],
  m: Matrix2x3
): PathCommand[] {
  return commands.map((cmd): PathCommand => {
    if (cmd.type === "Z") {
      return cmd;
    }
    if (cmd.type === "M" || cmd.type === "L") {
      const p = applyTransform(m, { x: cmd.x, y: cmd.y });
      return { type: cmd.type, x: p.x, y: p.y };
    }
    const p1 = applyTransform(m, { x: cmd.x1, y: cmd.y1 });
    const p2 = applyTransform(m, { x: cmd.x2, y: cmd.y2 });
    const p = applyTransform(m, { x: cmd.x, y: cmd.y });
    return { type: "C", x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: p.x, y: p.y };
  });
}

function formatNum(value: number): string {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

export function serializePathCommands(
  commands: readonly PathCommand[],
  offset: Point = { x: 0, y: 0 }
): string {
  return commands
    .map((cmd) => {
      if (cmd.type === "Z") return "Z";
      if (cmd.type === "M" || cmd.type === "L") {
        return `${cmd.type} ${formatNum(cmd.x - offset.x)} ${formatNum(cmd.y - offset.y)}`;
      }
      return `C ${formatNum(cmd.x1 - offset.x)} ${formatNum(cmd.y1 - offset.y)} ${formatNum(
        cmd.x2 - offset.x
      )} ${formatNum(cmd.y2 - offset.y)} ${formatNum(cmd.x - offset.x)} ${formatNum(
        cmd.y - offset.y
      )}`;
    })
    .join(" ");
}

/**
 * Assemble all chains of a jumping node into ONE continuous SVG VectorPath
 * transformed into the node's container-parent coordinate space, normalized
 * so its tight geometric bounding box starts at (0, 0) with exact `origin`.
 */
export function assembleChainsToParentVectorPath(
  chains: readonly PolylineChain[],
  crossingsByChainPiece: ReadonlyMap<string, readonly number[]>,
  radius: number,
  parentAbsoluteTransform: Matrix2x3 = IDENTITY_TRANSFORM,
  flipNormal = false
): AssembledVectorPath | null {
  const invParent = invertTransform(parentAbsoluteTransform);
  if (!invParent) {
    return null;
  }

  const pageCommands: PathCommand[] = [];
  let totalHops = 0;

  for (let cIdx = 0; cIdx < chains.length; cIdx++) {
    const chain = chains[cIdx];
    if (chain.pieces.length === 0) continue;

    const firstStart = chain.pieces[0].start;
    pageCommands.push({ type: "M", x: firstStart.x, y: firstStart.y });

    for (let pIdx = 0; pIdx < chain.pieces.length; pIdx++) {
      const piece = chain.pieces[pIdx];
      if (piece.kind === "cubic") {
        pageCommands.push({
          type: "C",
          x1: piece.cp1.x,
          y1: piece.cp1.y,
          x2: piece.cp2.x,
          y2: piece.cp2.y,
          x: piece.end.x,
          y: piece.end.y
        });
      } else {
        const ts = crossingsByChainPiece.get(chainPieceKey(cIdx, pIdx)) ?? [];
        const split = splitLineSegmentWithHops(piece, ts, radius, flipNormal);
        pageCommands.push(...split.commands);
        totalHops += split.hopCount;
      }
    }

    if (chain.closed) {
      pageCommands.push({ type: "Z" });
    }
  }

  if (pageCommands.length === 0 || totalHops === 0) {
    return null;
  }

  const commandsParent = transformPathCommands(pageCommands, invParent);
  const boundsParent = computePathBounds(commandsParent);
  const origin: Point = { x: boundsParent.minX, y: boundsParent.minY };
  const data = serializePathCommands(commandsParent, origin);

  const firstMove = commandsParent[0];
  const firstVertexParent: Point =
    firstMove.type === "M" ? { x: firstMove.x, y: firstMove.y } : origin;
  const firstVertexLocal: Point = {
    x: firstVertexParent.x - origin.x,
    y: firstVertexParent.y - origin.y
  };

  return {
    data,
    origin,
    firstVertexLocal,
    firstVertexParent,
    boundsParent,
    commandsParent,
    hopCount: totalHops
  };
}
