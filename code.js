"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropSymbols = Object.getOwnPropertySymbols;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __propIsEnum = Object.prototype.propertyIsEnumerable;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __spreadValues = (a, b) => {
    for (var prop in b || (b = {}))
      if (__hasOwnProp.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    if (__getOwnPropSymbols)
      for (var prop of __getOwnPropSymbols(b)) {
        if (__propIsEnum.call(b, prop))
          __defNormalProp(a, prop, b[prop]);
      }
    return a;
  };

  // src/geometry.ts
  var IDENTITY_TRANSFORM = [
    [1, 0, 0],
    [0, 1, 0]
  ];
  var BEZIER_CIRCLE_K = 0.5522847498;
  var DEFAULT_PARALLEL_EPS = 1e-6;
  var DEFAULT_ENDPOINT_EPS = 1e-3;
  var TANGENT_EPS = 1e-4;
  var COINCIDENT_EPS = 1e-6;
  function applyTransform(m, p) {
    return {
      x: m[0][0] * p.x + m[0][1] * p.y + m[0][2],
      y: m[1][0] * p.x + m[1][1] * p.y + m[1][2]
    };
  }
  function invertTransform(m) {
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
  function toAbsolutePoint(absoluteTransform, localPoint, vectorTransform) {
    const pt = vectorTransform ? applyTransform(vectorTransform, localPoint) : localPoint;
    return applyTransform(absoluteTransform, pt);
  }
  function distance(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }
  function segmentDirectionAndLength(p1, p2) {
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
  function extractLineSegment(width, absoluteTransform, vectorTransform) {
    return {
      start: toAbsolutePoint(absoluteTransform, { x: 0, y: 0 }, vectorTransform),
      end: toAbsolutePoint(absoluteTransform, { x: width, y: 0 }, vectorTransform)
    };
  }
  function hasNonZeroTangent(tangent) {
    if (!tangent) return false;
    return Math.hypot(tangent.x, tangent.y) > TANGENT_EPS;
  }
  function extractPolylineChainsFromVectorNetwork(vertices, segments, absoluteTransform, vectorTransform) {
    var _a, _b, _c, _d;
    if (vertices.length === 0 || segments.length === 0) {
      return [];
    }
    const adj = /* @__PURE__ */ new Map();
    const validSegIndices = [];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.start < 0 || seg.start >= vertices.length || seg.end < 0 || seg.end >= vertices.length) {
        continue;
      }
      validSegIndices.push(i);
      if (!adj.has(seg.start)) adj.set(seg.start, []);
      if (!adj.has(seg.end)) adj.set(seg.end, []);
      adj.get(seg.start).push({ segIndex: i, otherVertex: seg.end, forward: true });
      if (seg.start !== seg.end) {
        adj.get(seg.end).push({ segIndex: i, otherVertex: seg.start, forward: false });
      }
    }
    const visited = /* @__PURE__ */ new Set();
    const chains = [];
    const makePiece = (segIndex, forward) => {
      var _a2, _b2, _c2, _d2;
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
        const cp1Local = {
          x: vFrom.x + ((_a2 = tanStart == null ? void 0 : tanStart.x) != null ? _a2 : 0),
          y: vFrom.y + ((_b2 = tanStart == null ? void 0 : tanStart.y) != null ? _b2 : 0)
        };
        const cp2Local = {
          x: vTo.x + ((_c2 = tanEnd == null ? void 0 : tanEnd.x) != null ? _c2 : 0),
          y: vTo.y + ((_d2 = tanEnd == null ? void 0 : tanEnd.y) != null ? _d2 : 0)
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
    const walkFrom = (startVertex) => {
      var _a2;
      const startEdges = adj.get(startVertex);
      if (!startEdges) return;
      for (const firstEdge of startEdges) {
        if (visited.has(firstEdge.segIndex)) continue;
        const pieces = [];
        let currentVertex = startVertex;
        let nextEdge = firstEdge;
        while (nextEdge) {
          visited.add(nextEdge.segIndex);
          pieces.push(makePiece(nextEdge.segIndex, nextEdge.forward));
          currentVertex = nextEdge.otherVertex;
          if (currentVertex === startVertex) {
            break;
          }
          const outgoing = (_a2 = adj.get(currentVertex)) != null ? _a2 : [];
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
    const vertexIds = Array.from(adj.keys()).sort((a, b) => a - b);
    for (const vId of vertexIds) {
      const degree = (_b = (_a = adj.get(vId)) == null ? void 0 : _a.length) != null ? _b : 0;
      if (degree === 1) {
        walkFrom(vId);
      }
    }
    for (const vId of vertexIds) {
      const degree = (_d = (_c = adj.get(vId)) == null ? void 0 : _c.length) != null ? _d : 0;
      if (degree !== 2) {
        walkFrom(vId);
      }
    }
    for (const segIndex of validSegIndices) {
      if (!visited.has(segIndex)) {
        walkFrom(segments[segIndex].start);
      }
    }
    return chains;
  }
  function resolveConnectorMagnetPoint(box, magnet, toward) {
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
  function buildConnectorPolyline(start, end, lineType, startMagnet) {
    if (distance(start, end) <= 1e-6) {
      return null;
    }
    if (lineType === "ELBOWED" && Math.abs(end.x - start.x) > 1e-3 && Math.abs(end.y - start.y) > 1e-3) {
      const verticalFirst = startMagnet === "TOP" || startMagnet === "BOTTOM" || startMagnet !== "LEFT" && startMagnet !== "RIGHT" && Math.abs(end.y - start.y) > Math.abs(end.x - start.x);
      const pts = verticalFirst ? [
        start,
        { x: start.x, y: (start.y + end.y) / 2 },
        { x: end.x, y: (start.y + end.y) / 2 },
        end
      ] : [
        start,
        { x: (start.x + end.x) / 2, y: start.y },
        { x: (start.x + end.x) / 2, y: end.y },
        end
      ];
      const pieces = [];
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
  function intersectSegments(a, b, options = {}) {
    var _a, _b;
    const parallelEps = (_a = options.parallelEps) != null ? _a : DEFAULT_PARALLEL_EPS;
    const endpointEps = (_b = options.endpointEps) != null ? _b : DEFAULT_ENDPOINT_EPS;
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
  function computeBulgeNormal(unitDir, flip = false) {
    const n1 = { x: unitDir.y, y: -unitDir.x };
    const n2 = { x: -unitDir.y, y: unitDir.x };
    let chosen;
    if (n1.y < -1e-9) {
      chosen = n1;
    } else if (n2.y < -1e-9) {
      chosen = n2;
    } else {
      chosen = n1.x >= n2.x ? n1 : n2;
    }
    return flip ? { x: -chosen.x, y: -chosen.y } : chosen;
  }
  function buildSemicircleBeziers(center, unitDir, normal, radius) {
    const kr = BEZIER_CIRCLE_K * radius;
    const entry = {
      x: center.x - radius * unitDir.x,
      y: center.y - radius * unitDir.y
    };
    const apex = {
      x: center.x + radius * normal.x,
      y: center.y + radius * normal.y
    };
    const exit = {
      x: center.x + radius * unitDir.x,
      y: center.y + radius * unitDir.y
    };
    const cp1 = {
      x: entry.x + kr * normal.x,
      y: entry.y + kr * normal.y
    };
    const cp2 = {
      x: apex.x - kr * unitDir.x,
      y: apex.y - kr * unitDir.y
    };
    const cp3 = {
      x: apex.x + kr * unitDir.x,
      y: apex.y + kr * unitDir.y
    };
    const cp4 = {
      x: exit.x + kr * normal.x,
      y: exit.y + kr * normal.y
    };
    return { entry, cp1, cp2, apex, cp3, cp4, exit };
  }
  function coalesceCrossings(rawTs, segmentLength, radius) {
    if (rawTs.length === 0 || radius <= 0 || segmentLength < 2 * radius - COINCIDENT_EPS) {
      return [];
    }
    const diameter = 2 * radius;
    const sorted = rawTs.filter((t) => t >= radius - COINCIDENT_EPS && t <= segmentLength - radius + COINCIDENT_EPS).map((t) => Math.max(radius, Math.min(segmentLength - radius, t))).sort((a, b) => a - b);
    const accepted = [];
    let i = 0;
    while (i < sorted.length) {
      const clusterStart = sorted[i];
      let clusterEnd = clusterStart;
      let j = i + 1;
      while (j < sorted.length && sorted[j] - clusterStart < diameter - COINCIDENT_EPS) {
        clusterEnd = sorted[j];
        j++;
      }
      const center = (clusterStart + clusterEnd) / 2;
      const clampedCenter = Math.max(radius, Math.min(segmentLength - radius, center));
      if (accepted.length === 0 || clampedCenter - accepted[accepted.length - 1] >= diameter - COINCIDENT_EPS) {
        accepted.push(clampedCenter);
      }
      i = j;
    }
    return accepted;
  }
  function splitLineSegmentWithHops(seg, rawCrossingTs, radius, flipNormal = false) {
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
    const commands = [];
    let cursor = seg.start;
    for (const t of hops) {
      const center = {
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
  function chooseJumperIndex(dirA, dirB, indexA, indexB) {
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
  function chainPieceKey(chainIndex, pieceIndex) {
    return `${chainIndex}:${pieceIndex}`;
  }
  function planMultiNodeCrossings(items, options = {}) {
    const crossingsByItem = /* @__PURE__ */ new Map();
    let totalCrossings = 0;
    const record = (itemIdx, chainIdx, pieceIdx, t) => {
      let itemMap = crossingsByItem.get(itemIdx);
      if (!itemMap) {
        itemMap = /* @__PURE__ */ new Map();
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
  function cubicExtrema1D(p0, p1, p2, p3) {
    const values = [p0, p3];
    const a = -p0 + 3 * p1 - 3 * p2 + p3;
    const b = 2 * (p0 - 2 * p1 + p2);
    const c = p1 - p0;
    const evalAt = (u) => {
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
  function computePathBounds(commands) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let curX = 0;
    let curY = 0;
    const include = (x, y) => {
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
  function transformPathCommands(commands, m) {
    return commands.map((cmd) => {
      if (cmd.type === "Z") {
        return cmd;
      }
      if (cmd.type === "M" || cmd.type === "L") {
        const p3 = applyTransform(m, { x: cmd.x, y: cmd.y });
        return { type: cmd.type, x: p3.x, y: p3.y };
      }
      const p1 = applyTransform(m, { x: cmd.x1, y: cmd.y1 });
      const p2 = applyTransform(m, { x: cmd.x2, y: cmd.y2 });
      const p = applyTransform(m, { x: cmd.x, y: cmd.y });
      return { type: "C", x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: p.x, y: p.y };
    });
  }
  function formatNum(value) {
    const rounded = Math.round(value * 1e4) / 1e4;
    return Object.is(rounded, -0) ? "0" : String(rounded);
  }
  function serializePathCommands(commands, offset = { x: 0, y: 0 }) {
    return commands.map((cmd) => {
      if (cmd.type === "Z") return "Z";
      if (cmd.type === "M" || cmd.type === "L") {
        return `${cmd.type} ${formatNum(cmd.x - offset.x)} ${formatNum(cmd.y - offset.y)}`;
      }
      return `C ${formatNum(cmd.x1 - offset.x)} ${formatNum(cmd.y1 - offset.y)} ${formatNum(
        cmd.x2 - offset.x
      )} ${formatNum(cmd.y2 - offset.y)} ${formatNum(cmd.x - offset.x)} ${formatNum(
        cmd.y - offset.y
      )}`;
    }).join(" ");
  }
  function assembleChainsToParentVectorPath(chains, crossingsByChainPiece, radius, parentAbsoluteTransform = IDENTITY_TRANSFORM, flipNormal = false) {
    var _a;
    const invParent = invertTransform(parentAbsoluteTransform);
    if (!invParent) {
      return null;
    }
    const pageCommands = [];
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
          const ts = (_a = crossingsByChainPiece.get(chainPieceKey(cIdx, pIdx))) != null ? _a : [];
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
    const origin = { x: boundsParent.minX, y: boundsParent.minY };
    const data = serializePathCommands(commandsParent, origin);
    const firstMove = commandsParent[0];
    const firstVertexParent = firstMove.type === "M" ? { x: firstMove.x, y: firstMove.y } : origin;
    const firstVertexLocal = {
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

  // code.ts
  function collectStrokeNodes(nodes) {
    const found = [];
    for (const node of nodes) {
      if (node.type === "LINE" || node.type === "CONNECTOR") {
        found.push(node);
      } else if (node.type === "VECTOR") {
        if (node.vectorNetwork.segments.length >= 1) {
          found.push(node);
        }
      } else if ("children" in node) {
        found.push(...collectStrokeNodes(node.children));
      }
    }
    return found;
  }
  function getOptionalVectorTransform(node) {
    const candidate = node.vectorTransform;
    return candidate;
  }
  function getCoordinateContainerAbsoluteTransform(node) {
    let cursor = node.parent;
    while (cursor && (cursor.type === "GROUP" || cursor.type === "BOOLEAN_OPERATION")) {
      cursor = cursor.parent;
    }
    if (cursor && "absoluteTransform" in cursor) {
      return cursor.absoluteTransform;
    }
    return IDENTITY_TRANSFORM;
  }
  function getAbsoluteBoundingBox(node) {
    if ("absoluteBoundingBox" in node) {
      return node.absoluteBoundingBox;
    }
    return null;
  }
  async function resolveConnectorEndpointPoint(endpoint, otherHint) {
    if ("position" in endpoint && !("endpointNodeId" in endpoint)) {
      return { point: { x: endpoint.position.x, y: endpoint.position.y } };
    }
    if ("endpointNodeId" in endpoint) {
      const target = await figma.getNodeByIdAsync(endpoint.endpointNodeId);
      if (!target) {
        return null;
      }
      if ("position" in endpoint) {
        if ("absoluteTransform" in target && "width" in target && "height" in target) {
          const pt = applyTransform(target.absoluteTransform, {
            x: endpoint.position.x * target.width,
            y: endpoint.position.y * target.height
          });
          return { point: pt };
        }
        const box2 = getAbsoluteBoundingBox(target);
        if (box2) {
          return {
            point: {
              x: box2.x + endpoint.position.x * box2.width,
              y: box2.y + endpoint.position.y * box2.height
            }
          };
        }
        return null;
      }
      const box = getAbsoluteBoundingBox(target);
      if (box) {
        return {
          point: resolveConnectorMagnetPoint(box, endpoint.magnet, otherHint),
          magnet: endpoint.magnet
        };
      }
    }
    return null;
  }
  async function extractNodeChains(node) {
    const abs = node.absoluteTransform;
    const vt = getOptionalVectorTransform(node);
    if (node.type === "LINE") {
      const seg = extractLineSegment(node.width, abs, vt);
      return [{ pieces: [{ kind: "line", start: seg.start, end: seg.end }], closed: false }];
    }
    if (node.type === "VECTOR") {
      const net = node.vectorNetwork;
      return extractPolylineChainsFromVectorNetwork(net.vertices, net.segments, abs, vt);
    }
    const startFirstPass = await resolveConnectorEndpointPoint(node.connectorStart);
    const endResolved = await resolveConnectorEndpointPoint(
      node.connectorEnd,
      startFirstPass == null ? void 0 : startFirstPass.point
    );
    const startResolved = await resolveConnectorEndpointPoint(
      node.connectorStart,
      endResolved == null ? void 0 : endResolved.point
    );
    if (!startResolved || !endResolved) {
      return [];
    }
    const chain = buildConnectorPolyline(
      startResolved.point,
      endResolved.point,
      node.connectorLineType,
      startResolved.magnet
    );
    return chain ? [chain] : [];
  }
  function getStrokeWeight(node) {
    return typeof node.strokeWeight === "number" && node.strokeWeight > 0 ? node.strokeWeight : 2;
  }
  function mapConnectorCapToStrokeCap(cap) {
    switch (cap) {
      case "ARROW_LINES":
        return "ARROW_LINES";
      case "ARROW_EQUILATERAL":
        return "ARROW_EQUILATERAL";
      case "DIAMOND_FILLED":
        return "DIAMOND_FILLED";
      case "TRIANGLE_FILLED":
        return "TRIANGLE_FILLED";
      case "CIRCLE_FILLED":
        return "CIRCLE_FILLED";
      default:
        return "NONE";
    }
  }
  function copyStrokeStyling(source, target) {
    const paints = source.strokes.length > 0 ? source.strokes.map((p) => __spreadValues({}, p)) : [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }];
    target.name = source.name;
    target.fills = [];
    target.strokes = paints;
    target.strokeWeight = getStrokeWeight(source);
    target.opacity = source.opacity;
    target.blendMode = source.blendMode;
    target.dashPattern = [...source.dashPattern];
    target.visible = source.visible;
    if ("strokeAlign" in source) {
      target.strokeAlign = source.strokeAlign;
    }
    if ("strokeJoin" in source && source.strokeJoin !== figma.mixed) {
      target.strokeJoin = source.strokeJoin;
    }
    if ("strokeCap" in source && source.strokeCap !== figma.mixed) {
      target.strokeCap = source.strokeCap;
    } else if (source.type === "CONNECTOR") {
      if (source.connectorStartStrokeCap === source.connectorEndStrokeCap) {
        target.strokeCap = mapConnectorCapToStrokeCap(source.connectorStartStrokeCap);
      } else {
        target.strokeCap = "NONE";
      }
    }
  }
  function hasChildrenMixin(parent) {
    return parent !== null && "children" in parent && "insertChild" in parent;
  }
  async function run() {
    const originalSelection = [...figma.currentPage.selection];
    const nodes = collectStrokeNodes(originalSelection);
    if (nodes.length < 2) {
      figma.notify("Select at least two crossing lines, vectors, or connectors");
      figma.closePlugin();
      return;
    }
    const items = [];
    for (const node of nodes) {
      const chains = await extractNodeChains(node);
      const weight = getStrokeWeight(node);
      const radius = weight * 2;
      items.push({ id: node.id, chains, radius });
    }
    const plan = planMultiNodeCrossings(items);
    if (plan.totalCrossings === 0) {
      figma.notify("No crossing intersections found between the selected strokes");
      figma.closePlugin();
      return;
    }
    let totalHopsCreated = 0;
    const replacements = /* @__PURE__ */ new Map();
    for (const [itemIdx, crossingsMap] of plan.crossingsByItem.entries()) {
      const jumper = nodes[itemIdx];
      const item = items[itemIdx];
      const parent = jumper.parent;
      if (!hasChildrenMixin(parent)) {
        continue;
      }
      const parentAbs = getCoordinateContainerAbsoluteTransform(jumper);
      const assembled = assembleChainsToParentVectorPath(
        item.chains,
        crossingsMap,
        item.radius,
        parentAbs
      );
      if (!assembled) {
        continue;
      }
      const childIndex = parent.children.indexOf(jumper);
      if (childIndex < 0) {
        continue;
      }
      try {
        const replacement = figma.createVector();
        replacement.vectorPaths = [{ windingRule: "NONE", data: assembled.data }];
        copyStrokeStyling(jumper, replacement);
        parent.insertChild(childIndex, replacement);
        if ("layoutPositioning" in jumper && "layoutMode" in parent && parent.layoutMode !== "NONE" && jumper.layoutPositioning === "ABSOLUTE") {
          replacement.layoutPositioning = "ABSOLUTE";
        }
        replacement.rotation = 0;
        replacement.x = assembled.origin.x;
        replacement.y = assembled.origin.y;
        const firstActual = replacement.vectorNetwork.vertices[0];
        if (firstActual) {
          const dx = assembled.firstVertexParent.x - (replacement.x + firstActual.x);
          const dy = assembled.firstVertexParent.y - (replacement.y + firstActual.y);
          if (Math.hypot(dx, dy) > 1e-4) {
            replacement.x += dx;
            replacement.y += dy;
          }
        }
        jumper.remove();
        replacements.set(jumper.id, replacement);
        totalHopsCreated += assembled.hopCount;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        figma.notify(`Could not create hop vector: ${message}`, { error: true });
        figma.closePlugin();
        return;
      }
    }
    if (totalHopsCreated === 0) {
      figma.notify("Crossings were too close to segment endpoints to fit a hop arc");
      figma.closePlugin();
      return;
    }
    const nextSelection = [];
    for (const node of originalSelection) {
      const replaced = replacements.get(node.id);
      if (replaced) {
        nextSelection.push(replaced);
      } else if (!node.removed) {
        nextSelection.push(node);
      }
    }
    if (nextSelection.length > 0) {
      figma.currentPage.selection = nextSelection;
    }
    figma.notify(
      totalHopsCreated === 1 ? "Added 1 jump-over hop" : `Added ${totalHopsCreated} jump-over hops`
    );
    figma.closePlugin();
  }
  void run();
})();
