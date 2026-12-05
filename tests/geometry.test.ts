import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  BEZIER_CIRCLE_K,
  IDENTITY_TRANSFORM,
  Matrix2x3,
  PathCommand,
  Point,
  PolylineChain,
  applyTransform,
  assembleChainsToParentVectorPath,
  buildConnectorPolyline,
  buildSemicircleBeziers,
  chainPieceKey,
  chooseJumperIndex,
  coalesceCrossings,
  computeBulgeNormal,
  computePathBounds,
  distance,
  evaluateCubicBezier,
  extractLineSegment,
  extractPolylineChainsFromVectorNetwork,
  intersectSegments,
  invertTransform,
  multiplyTransforms,
  planMultiNodeCrossings,
  resolveConnectorMagnetPoint,
  splitLineSegmentWithHops
} from "../src/geometry";

function rotationTranslationMatrix(deg: number, tx: number, ty: number): Matrix2x3 {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [
    [cos, -sin, tx],
    [sin, cos, ty]
  ];
}

function assertClose(actual: number, expected: number, eps = 1e-6, msg?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg ? `${msg}: ` : ""}expected ${actual} to be within ${eps} of ${expected}`
  );
}

function assertPointClose(actual: Point, expected: Point, eps = 1e-6, msg?: string): void {
  assertClose(actual.x, expected.x, eps, `${msg ?? "point"}.x`);
  assertClose(actual.y, expected.y, eps, `${msg ?? "point"}.y`);
}

describe("Hopper matrix transforms", () => {
  it("inverts translated and rotated 2x3 transforms accurately", () => {
    const m = rotationTranslationMatrix(37, 142.5, -88.25);
    const inv = invertTransform(m);
    assert.ok(inv, "invertible matrix should return inverse");

    const composed = multiplyTransforms(inv, m);
    assertClose(composed[0][0], 1, 1e-12);
    assertClose(composed[0][1], 0, 1e-12);
    assertClose(composed[0][2], 0, 1e-12);
    assertClose(composed[1][0], 0, 1e-12);
    assertClose(composed[1][1], 1, 1e-12);
    assertClose(composed[1][2], 0, 1e-12);

    const p: Point = { x: 234.5, y: -91.75 };
    const roundtrip = applyTransform(inv, applyTransform(m, p));
    assertPointClose(roundtrip, p, 1e-10);
  });

  it("returns null for singular matrices", () => {
    const singular: Matrix2x3 = [
      [2, 4, 10],
      [1, 2, 5]
    ];
    assert.equal(invertTransform(singular), null);
  });
});

describe("LINE endpoint extraction", () => {
  it("maps (0, 0) -> (line.width, 0) rather than (1, 0)", () => {
    const m = rotationTranslationMatrix(0, 50, 120);
    const seg = extractLineSegment(240, m);
    assertPointClose(seg.start, { x: 50, y: 120 });
    assertPointClose(seg.end, { x: 290, y: 120 });
    assertClose(distance(seg.start, seg.end), 240);
  });

  it("preserves exact width under 30°, 45°, 90°, and 135° rotations", () => {
    for (const deg of [30, 45, 90, 135]) {
      const m = rotationTranslationMatrix(deg, 100, 200);
      const seg = extractLineSegment(180, m);
      assertPointClose(seg.start, { x: 100, y: 200 });
      const rad = (deg * Math.PI) / 180;
      assertPointClose(seg.end, {
        x: 100 + 180 * Math.cos(rad),
        y: 200 + 180 * Math.sin(rad)
      });
      assertClose(distance(seg.start, seg.end), 180);
    }
  });
});

describe("Bounded finite segment-segment intersection", () => {
  it("finds interior crossing of horizontal and vertical segments", () => {
    const horiz = { start: { x: 0, y: 50 }, end: { x: 100, y: 50 } };
    const vert = { start: { x: 40, y: 0 }, end: { x: 40, y: 100 } };
    const hit = intersectSegments(horiz, vert);
    assert.ok(hit);
    assertPointClose(hit.point, { x: 40, y: 50 });
    assertClose(hit.t, 40);
    assertClose(hit.s, 50);
  });

  it("rejects non-intersecting segments whose infinite extensions cross", () => {
    const a = { start: { x: 0, y: 50 }, end: { x: 30, y: 50 } };
    const b = { start: { x: 60, y: 0 }, end: { x: 60, y: 100 } };
    assert.equal(intersectSegments(a, b), null);

    const c = { start: { x: 0, y: 0 }, end: { x: 50, y: 50 } };
    const d = { start: { x: 100, y: 0 }, end: { x: 60, y: 40 } };
    assert.equal(intersectSegments(c, d), null);
  });

  it("rejects parallel and collinear segments", () => {
    const a = { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } };
    const b = { start: { x: 0, y: 10 }, end: { x: 100, y: 10 } };
    const collinear = { start: { x: 50, y: 0 }, end: { x: 150, y: 0 } };
    assert.equal(intersectSegments(a, b), null);
    assert.equal(intersectSegments(a, collinear), null);
  });

  it("guards against endpoint-touching T-junctions and L-corners", () => {
    const a = { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } };
    const lCorner = { start: { x: 100, y: 0 }, end: { x: 100, y: 80 } };
    const tTouch = { start: { x: 50, y: 0 }, end: { x: 50, y: 80 } };
    const nearEpsTouch = { start: { x: 50, y: -0.0005 }, end: { x: 50, y: 80 } };
    assert.equal(intersectSegments(a, lCorner), null);
    assert.equal(intersectSegments(a, tTouch), null);
    assert.equal(intersectSegments(a, nearEpsTouch), null);
  });
});

describe("Semicircle arc geometry at horizontal, vertical, 30°, 45°, and 135° angles", () => {
  it("places exact semicircle apex at distance == radius and quarter-points on circle for all angles", () => {
    const radius = 12;
    const center: Point = { x: 150, y: 220 };

    for (const deg of [0, 30, 45, 90, 135, 180, -45]) {
      const rad = (deg * Math.PI) / 180;
      const dir: Point = { x: Math.cos(rad), y: Math.sin(rad) };
      const normal = computeBulgeNormal(dir);

      // Perpendicular unit normal
      assertClose(dir.x * normal.x + dir.y * normal.y, 0, 1e-12, `orthogonality @ ${deg}°`);
      assertClose(Math.hypot(normal.x, normal.y), 1, 1e-12, `unit normal @ ${deg}°`);

      // Non-vertical lines always bulge upward (y < 0); vertical bulges rightward (x > 0)
      if (Math.abs(Math.cos(rad)) > 1e-6) {
        assert.ok(normal.y < 0, `expected upward bulge @ ${deg}°, got normal.y=${normal.y}`);
      } else {
        assert.ok(normal.x > 0, `expected rightward bulge @ ${deg}°, got normal.x=${normal.x}`);
      }

      const arc = buildSemicircleBeziers(center, dir, normal, radius);

      // Entry, apex, and exit are all at EXACT distance == radius from center
      assertClose(distance(center, arc.entry), radius, 1e-12, `entry radius @ ${deg}°`);
      assertClose(distance(center, arc.apex), radius, 1e-12, `apex radius @ ${deg}°`);
      assertClose(distance(center, arc.exit), radius, 1e-12, `exit radius @ ${deg}°`);
      assertClose(distance(arc.entry, arc.exit), 2 * radius, 1e-12, `gap diameter @ ${deg}°`);

      // Midpoints of each quarter-circle Bézier (u = 0.5) lie on the circle within 0.03%
      const q1Mid = evaluateCubicBezier(arc.entry, arc.cp1, arc.cp2, arc.apex, 0.5);
      const q2Mid = evaluateCubicBezier(arc.apex, arc.cp3, arc.cp4, arc.exit, 0.5);
      assertClose(distance(center, q1Mid), radius, 0.005, `q1 midpoint radius @ ${deg}°`);
      assertClose(distance(center, q2Mid), radius, 0.005, `q2 midpoint radius @ ${deg}°`);

      // Verify BEZIER_CIRCLE_K tangent length
      assertClose(distance(arc.entry, arc.cp1), BEZIER_CIRCLE_K * radius, 1e-10);
      assertClose(distance(arc.apex, arc.cp2), BEZIER_CIRCLE_K * radius, 1e-10);
    }
  });

  it("splits angled 30°, 45°, and 135° segments seamlessly with exact apex radius", () => {
    const radius = 10;

    for (const deg of [30, 45, 135]) {
      const rad = (deg * Math.PI) / 180;
      const dir: Point = { x: Math.cos(rad), y: Math.sin(rad) };
      const start: Point = { x: 100 - 80 * dir.x, y: 100 - 80 * dir.y };
      const end: Point = { x: 100 + 80 * dir.x, y: 100 + 80 * dir.y };
      const crossDir: Point = { x: -dir.y, y: dir.x };
      const crossed = {
        start: { x: 100 - 50 * crossDir.x, y: 100 - 50 * crossDir.y },
        end: { x: 100 + 50 * crossDir.x, y: 100 + 50 * crossDir.y }
      };

      const hit = intersectSegments({ start, end }, crossed);
      assert.ok(hit, `expected crossing @ ${deg}°`);
      assertPointClose(hit.point, { x: 100, y: 100 }, 1e-9);

      const split = splitLineSegmentWithHops({ start, end }, [hit.t], radius);
      assert.equal(split.hopCount, 1);

      const cubics = split.commands.filter(
        (c): c is Extract<PathCommand, { type: "C" }> => c.type === "C"
      );
      assert.equal(cubics.length, 2, "each semicircle uses exactly 2 cubic Béziers");

      const apex: Point = { x: cubics[0].x, y: cubics[0].y };
      const exit: Point = { x: cubics[1].x, y: cubics[1].y };
      assertClose(distance(hit.point, apex), radius, 1e-10, `apex distance @ ${deg}°`);
      assertClose(distance(hit.point, exit), radius, 1e-10, `exit distance @ ${deg}°`);
    }
  });
});

describe("Multi-hop sorting and degenerate adjacent crossing coalescing", () => {
  it("sorts unsorted crossings and emits non-overlapping hops along a single segment", () => {
    const seg = { start: { x: 0, y: 100 }, end: { x: 300, y: 100 } };
    const radius = 8;
    const split = splitLineSegmentWithHops(seg, [220, 60, 140], radius);

    assert.equal(split.hopCount, 3);
    const cubics = split.commands.filter(
      (c): c is Extract<PathCommand, { type: "C" }> => c.type === "C"
    );
    assert.equal(cubics.length, 6);

    // Apexes should be strictly sorted at x = 60, 140, 220 with y = 100 - 8 = 92
    assertPointClose({ x: cubics[0].x, y: cubics[0].y }, { x: 60, y: 92 });
    assertPointClose({ x: cubics[2].x, y: cubics[2].y }, { x: 140, y: 92 });
    assertPointClose({ x: cubics[4].x, y: cubics[4].y }, { x: 220, y: 92 });

    // Final command reaches exact segment endpoint
    const last = split.commands[split.commands.length - 1];
    assert.equal(last.type, "L");
    if (last.type === "L") {
      assertPointClose({ x: last.x, y: last.y }, { x: 300, y: 100 });
    }
  });

  it("coalesces adjacent crossings closer than gap diameter and skips out-of-clearance crossings", () => {
    const radius = 8; // diameter = 16
    // 3 is too close to start (< 8), 196 too close to end (> 192)
    // 50 & 54 are 4px apart (< 16) -> coalesced to 52
    // 100 & 112 are 12px apart (< 16) -> coalesced to 106
    // 160 is isolated -> stays 160
    const hops = coalesceCrossings([160, 54, 3, 112, 50, 196, 100], 200, radius);
    assert.equal(hops.length, 3);
    assertClose(hops[0], 52);
    assertClose(hops[1], 106);
    assertClose(hops[2], 160);

    // Every consecutive pair is separated by at least 2 * radius
    for (let i = 1; i < hops.length; i++) {
      assert.ok(hops[i] - hops[i - 1] >= 2 * radius - 1e-6);
    }
  });
});

describe("Multi-segment VECTOR polylines and FigJam CONNECTORs", () => {
  it("extracts multi-segment polyline chains even when VectorNetwork segment order/direction is shuffled", () => {
    const vertices = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 200, y: 100 }
    ];
    // Shuffled and middle segment reversed (2 -> 1)
    const segments = [
      { start: 2, end: 1 },
      { start: 2, end: 3 },
      { start: 0, end: 1 }
    ];
    const abs = rotationTranslationMatrix(0, 10, 20);
    const chains = extractPolylineChainsFromVectorNetwork(vertices, segments, abs);

    assert.equal(chains.length, 1);
    assert.equal(chains[0].closed, false);
    assert.equal(chains[0].pieces.length, 3);
    assertPointClose(chains[0].pieces[0].start, { x: 10, y: 20 });
    assertPointClose(chains[0].pieces[0].end, { x: 110, y: 20 });
    assertPointClose(chains[0].pieces[1].start, { x: 110, y: 20 });
    assertPointClose(chains[0].pieces[1].end, { x: 110, y: 120 });
    assertPointClose(chains[0].pieces[2].start, { x: 110, y: 120 });
    assertPointClose(chains[0].pieces[2].end, { x: 210, y: 120 });
  });

  it("plans multi-segment polyline crossed twice by one vertical line into one continuous path", () => {
    // U-shaped polyline with two horizontal arms at y=40 and y=140
    const uChain: PolylineChain = {
      closed: false,
      pieces: [
        { kind: "line", start: { x: 0, y: 40 }, end: { x: 200, y: 40 } },
        { kind: "line", start: { x: 200, y: 40 }, end: { x: 200, y: 140 } },
        { kind: "line", start: { x: 200, y: 140 }, end: { x: 0, y: 140 } }
      ]
    };
    const verticalLine: PolylineChain = {
      closed: false,
      pieces: [{ kind: "line", start: { x: 100, y: 0 }, end: { x: 100, y: 200 } }]
    };

    const plan = planMultiNodeCrossings([
      { id: "u-poly", chains: [uChain], radius: 8 },
      { id: "v-line", chains: [verticalLine], radius: 8 }
    ]);

    assert.equal(plan.totalCrossings, 2);
    assert.equal(plan.crossingsByItem.has(0), true, "U-polyline should jump");
    assert.equal(plan.crossingsByItem.has(1), false, "vertical line should stay intact");

    const assembled = assembleChainsToParentVectorPath(
      [uChain],
      plan.crossingsByItem.get(0)!,
      8,
      IDENTITY_TRANSFORM
    );
    assert.ok(assembled);
    assert.equal(assembled.hopCount, 2);
    // Single continuous path: exactly one M command and 4 C commands (2 semicircles)
    assert.equal(assembled.data.match(/\bM\b/g)?.length, 1);
    assert.equal(assembled.data.match(/\bC\b/g)?.length, 4);
  });

  it("resolves FigJam connector magnets and elbowed/straight polylines", () => {
    const box = { x: 10, y: 20, width: 100, height: 60 };
    assertPointClose(resolveConnectorMagnetPoint(box, "TOP"), { x: 60, y: 20 });
    assertPointClose(resolveConnectorMagnetPoint(box, "BOTTOM"), { x: 60, y: 80 });
    assertPointClose(resolveConnectorMagnetPoint(box, "LEFT"), { x: 10, y: 50 });
    assertPointClose(resolveConnectorMagnetPoint(box, "RIGHT"), { x: 110, y: 50 });
    assertPointClose(resolveConnectorMagnetPoint(box, "AUTO", { x: 300, y: 50 }), {
      x: 110,
      y: 50
    });

    const elbow = buildConnectorPolyline({ x: 0, y: 0 }, { x: 100, y: 80 }, "ELBOWED", "RIGHT");
    assert.ok(elbow);
    assert.equal(elbow.pieces.length, 3);
    assertPointClose(elbow.pieces[0].end, { x: 50, y: 0 });
    assertPointClose(elbow.pieces[1].end, { x: 50, y: 80 });
    assertPointClose(elbow.pieces[2].end, { x: 100, y: 80 });
  });
});

describe("Parent transform roundtrip and tight bounding box", () => {
  it("roundtrips split path through rotated+translated parent frame back to exact page coordinates", () => {
    const parentAbs = rotationTranslationMatrix(37, 215.5, -110.25);
    const radius = 10;

    // Horizontal segment in page space from (100, 300) to (300, 300), crossed at x = 200
    const pageChain: PolylineChain = {
      closed: false,
      pieces: [{ kind: "line", start: { x: 100, y: 300 }, end: { x: 300, y: 300 } }]
    };

    const crossings = new Map<string, readonly number[]>([[chainPieceKey(0, 0), [100]]]);
    const assembled = assembleChainsToParentVectorPath(
      [pageChain],
      crossings,
      radius,
      parentAbs
    );
    assert.ok(assembled);
    assert.equal(assembled.hopCount, 1);

    // Reconstruct every command's endpoint from local (data + origin) back into page space
    const tokens = assembled.data.split(/\s+/);
    const reconstructedEndpoints: Point[] = [];
    let i = 0;
    while (i < tokens.length) {
      const cmd = tokens[i++];
      if (cmd === "M" || cmd === "L") {
        const lx = Number(tokens[i++]);
        const ly = Number(tokens[i++]);
        const inParent: Point = { x: lx + assembled.origin.x, y: ly + assembled.origin.y };
        reconstructedEndpoints.push(applyTransform(parentAbs, inParent));
      } else if (cmd === "C") {
        i += 4; // skip cp1, cp2
        const lx = Number(tokens[i++]);
        const ly = Number(tokens[i++]);
        const inParent: Point = { x: lx + assembled.origin.x, y: ly + assembled.origin.y };
        reconstructedEndpoints.push(applyTransform(parentAbs, inParent));
      }
    }

    // Expected page landmarks: start, entry, apex, exit, end
    assert.equal(reconstructedEndpoints.length, 5);
    assertPointClose(reconstructedEndpoints[0], { x: 100, y: 300 }, 1e-3, "start");
    assertPointClose(reconstructedEndpoints[1], { x: 190, y: 300 }, 1e-3, "entry");
    assertPointClose(reconstructedEndpoints[2], { x: 200, y: 290 }, 1e-3, "apex");
    assertPointClose(reconstructedEndpoints[3], { x: 210, y: 300 }, 1e-3, "exit");
    assertPointClose(reconstructedEndpoints[4], { x: 300, y: 300 }, 1e-3, "end");

    // Verify exact apex distance == radius after full roundtrip
    assertClose(distance({ x: 200, y: 300 }, reconstructedEndpoints[2]), radius, 1e-3);

    // Verify firstVertexParent matches firstVertexLocal + origin
    assertPointClose(
      {
        x: assembled.origin.x + assembled.firstVertexLocal.x,
        y: assembled.origin.y + assembled.firstVertexLocal.y
      },
      assembled.firstVertexParent,
      1e-12
    );
  });

  it("computes tight analytic cubic Bézier bounding box for rotated semicircles", () => {
    const radius = 20;
    const rad = Math.PI / 4; // 45°
    const dir: Point = { x: Math.cos(rad), y: Math.sin(rad) };
    const normal = computeBulgeNormal(dir);
    const arc = buildSemicircleBeziers({ x: 0, y: 0 }, dir, normal, radius);

    const cmds: PathCommand[] = [
      { type: "M", x: arc.entry.x, y: arc.entry.y },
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
    ];

    const bounds = computePathBounds(cmds);
    // For a 45° semicircle centered at (0,0) with radius 20 bulging up-right,
    // the top of the circle touches y = -20 and the right edge touches x = +20!
    assertClose(bounds.minY, -radius, 0.02);
    assertClose(bounds.maxX, radius, 0.02);
    assertClose(bounds.minX, -radius * Math.SQRT1_2, 1e-6);
    assertClose(bounds.maxY, radius * Math.SQRT1_2, 1e-6);
  });

  it("chooses the more horizontal segment as jumper with deterministic tie-breaking", () => {
    assert.equal(chooseJumperIndex({ x: 1, y: 0 }, { x: 0, y: 1 }, 0, 1), 0);
    assert.equal(chooseJumperIndex({ x: 0, y: 1 }, { x: 1, y: 0 }, 0, 1), 1);
    assert.equal(
      chooseJumperIndex(
        { x: Math.SQRT1_2, y: Math.SQRT1_2 },
        { x: -Math.SQRT1_2, y: Math.SQRT1_2 },
        0,
        1
      ),
      0
    );
  });

  it("plans a horizontal bus crossing 3 vertical lines into 3 hops while keeping all 3 verticals intact", () => {
    const bus: PolylineChain = {
      closed: false,
      pieces: [{ kind: "line", start: { x: 0, y: 50 }, end: { x: 400, y: 50 } }]
    };
    const v1: PolylineChain = {
      closed: false,
      pieces: [{ kind: "line", start: { x: 300, y: 0 }, end: { x: 300, y: 100 } }]
    };
    const v2: PolylineChain = {
      closed: false,
      pieces: [{ kind: "line", start: { x: 100, y: 0 }, end: { x: 100, y: 100 } }]
    };
    const v3: PolylineChain = {
      closed: false,
      pieces: [{ kind: "line", start: { x: 200, y: 0 }, end: { x: 200, y: 100 } }]
    };

    const plan = planMultiNodeCrossings([
      { id: "bus", chains: [bus], radius: 8 },
      { id: "v1", chains: [v1], radius: 8 },
      { id: "v2", chains: [v2], radius: 8 },
      { id: "v3", chains: [v3], radius: 8 }
    ]);

    assert.equal(plan.totalCrossings, 3);
    assert.equal(plan.crossingsByItem.size, 1);
    assert.equal(plan.crossingsByItem.has(0), true);

    const assembled = assembleChainsToParentVectorPath(
      [bus],
      plan.crossingsByItem.get(0)!,
      8,
      IDENTITY_TRANSFORM
    );
    assert.ok(assembled);
    assert.equal(assembled.hopCount, 3);
    assert.equal(assembled.data.match(/\bC\b/g)?.length, 6);
  });

  it("produces identical upward semicircle apex regardless of segment drawing direction", () => {
    const radius = 8;
    const forward = splitLineSegmentWithHops(
      { start: { x: 0, y: 100 }, end: { x: 200, y: 100 } },
      [100],
      radius
    );
    const reverse = splitLineSegmentWithHops(
      { start: { x: 200, y: 100 }, end: { x: 0, y: 100 } },
      [100],
      radius
    );

    const fwdApex = forward.commands.find(
      (c): c is Extract<PathCommand, { type: "C" }> => c.type === "C"
    )!;
    const revApex = reverse.commands.find(
      (c): c is Extract<PathCommand, { type: "C" }> => c.type === "C"
    )!;
    assertPointClose({ x: fwdApex.x, y: fwdApex.y }, { x: 100, y: 92 });
    assertPointClose({ x: revApex.x, y: revApex.y }, { x: 100, y: 92 });
  });

  it("preserves closed polygon loops (Z) and existing cubic curves inside mixed VECTOR nodes", () => {
    // Closed square 0..100 x 0..100 crossed by a vertical line at x=50
    const sqVerts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    const sqSegs = [
      { start: 0, end: 1 },
      { start: 1, end: 2 },
      { start: 2, end: 3 },
      { start: 3, end: 0 }
    ];
    const chains = extractPolylineChainsFromVectorNetwork(sqVerts, sqSegs, IDENTITY_TRANSFORM);
    assert.equal(chains.length, 1);
    assert.equal(chains[0].closed, true);

    const vertLine: PolylineChain = {
      closed: false,
      pieces: [{ kind: "line", start: { x: 50, y: -20 }, end: { x: 50, y: 120 } }]
    };
    const plan = planMultiNodeCrossings([
      { id: "square", chains, radius: 6 },
      { id: "vline", chains: [vertLine], radius: 6 }
    ]);
    assert.equal(plan.totalCrossings, 2);

    const assembled = assembleChainsToParentVectorPath(
      chains,
      plan.crossingsByItem.get(0)!,
      6,
      IDENTITY_TRANSFORM
    );
    assert.ok(assembled);
    assert.equal(assembled.hopCount, 2);
    assert.ok(assembled.data.endsWith(" Z"), "closed polygon path must end with Z");

    // Mixed straight + curved segment
    const mixedVerts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 50 }
    ];
    const mixedSegs = [
      { start: 0, end: 1 },
      { start: 1, end: 2, tangentStart: { x: 40, y: 0 }, tangentEnd: { x: -40, y: 0 } }
    ];
    const mixedChains = extractPolylineChainsFromVectorNetwork(
      mixedVerts,
      mixedSegs,
      IDENTITY_TRANSFORM
    );
    assert.equal(mixedChains.length, 1);
    assert.equal(mixedChains[0].pieces[0].kind, "line");
    assert.equal(mixedChains[0].pieces[1].kind, "cubic");
  });
});
