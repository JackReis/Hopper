/// <reference types="@figma/plugin-typings" />

/* ────────────────────────────────────────────────────────────────
   Hopper • Headless Figma & FigJam Plugin
   True geometric line splitting with seamless cubic-Bézier hops
   for LINE, single/multi-segment VECTOR polylines, and CONNECTORs.
   ──────────────────────────────────────────────────────────────── */

import {
  IDENTITY_TRANSFORM,
  Matrix2x3,
  PlannedNodeItem,
  Point,
  PolylineChain,
  applyTransform,
  assembleChainsToParentVectorPath,
  buildConnectorPolyline,
  extractLineSegment,
  extractPolylineChainsFromVectorNetwork,
  planMultiNodeCrossings,
  resolveConnectorMagnetPoint
} from "./src/geometry";

type SupportedStrokeNode = LineNode | VectorNode | ConnectorNode;
type ContainerParent = BaseNode & ChildrenMixin;

function collectStrokeNodes(nodes: readonly SceneNode[]): SupportedStrokeNode[] {
  const found: SupportedStrokeNode[] = [];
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

function getOptionalVectorTransform(node: SceneNode): Matrix2x3 | undefined {
  const candidate = (node as unknown as { vectorTransform?: Matrix2x3 }).vectorTransform;
  return candidate;
}

/**
 * Return the coordinate-space container parent's absoluteTransform.
 * Per Figma Plugin API, a child's relativeTransform/x/y is relative to its
 * nearest container ancestor (PAGE, FRAME, COMPONENT, INSTANCE, SECTION),
 * NOT an intermediate GROUP or BOOLEAN_OPERATION.
 */
function getCoordinateContainerAbsoluteTransform(node: SceneNode): Matrix2x3 {
  let cursor: BaseNode | null = node.parent;
  while (cursor && (cursor.type === "GROUP" || cursor.type === "BOOLEAN_OPERATION")) {
    cursor = cursor.parent;
  }
  if (cursor && "absoluteTransform" in cursor) {
    return cursor.absoluteTransform as Matrix2x3;
  }
  return IDENTITY_TRANSFORM;
}

function getAbsoluteBoundingBox(node: BaseNode): Rect | null {
  if ("absoluteBoundingBox" in node) {
    return node.absoluteBoundingBox;
  }
  return null;
}

async function resolveConnectorEndpointPoint(
  endpoint: ConnectorEndpoint,
  otherHint?: Point
): Promise<{ point: Point; magnet?: string } | null> {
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
        const pt = applyTransform(target.absoluteTransform as Matrix2x3, {
          x: endpoint.position.x * target.width,
          y: endpoint.position.y * target.height
        });
        return { point: pt };
      }
      const box = getAbsoluteBoundingBox(target);
      if (box) {
        return {
          point: {
            x: box.x + endpoint.position.x * box.width,
            y: box.y + endpoint.position.y * box.height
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

async function extractNodeChains(node: SupportedStrokeNode): Promise<PolylineChain[]> {
  const abs = node.absoluteTransform as Matrix2x3;
  const vt = getOptionalVectorTransform(node);

  if (node.type === "LINE") {
    const seg = extractLineSegment(node.width, abs, vt);
    return [{ pieces: [{ kind: "line", start: seg.start, end: seg.end }], closed: false }];
  }

  if (node.type === "VECTOR") {
    const net = node.vectorNetwork;
    return extractPolylineChainsFromVectorNetwork(net.vertices, net.segments, abs, vt);
  }

  // FigJam CONNECTOR
  const startFirstPass = await resolveConnectorEndpointPoint(node.connectorStart);
  const endResolved = await resolveConnectorEndpointPoint(
    node.connectorEnd,
    startFirstPass?.point
  );
  const startResolved = await resolveConnectorEndpointPoint(
    node.connectorStart,
    endResolved?.point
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

function getStrokeWeight(node: SupportedStrokeNode): number {
  return typeof node.strokeWeight === "number" && node.strokeWeight > 0
    ? node.strokeWeight
    : 2;
}

function mapConnectorCapToStrokeCap(cap: ConnectorStrokeCap): StrokeCap {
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

function copyStrokeStyling(source: SupportedStrokeNode, target: VectorNode): void {
  const paints = source.strokes.length > 0
    ? source.strokes.map((p) => ({ ...p }))
    : [{ type: "SOLID" as const, color: { r: 0, g: 0, b: 0 } }];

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

function hasChildrenMixin(parent: BaseNode | null): parent is ContainerParent {
  return parent !== null && "children" in parent && "insertChild" in parent;
}

async function run(): Promise<void> {
  const originalSelection = [...figma.currentPage.selection];
  const nodes = collectStrokeNodes(originalSelection);

  if (nodes.length < 2) {
    figma.notify("Select at least two crossing lines, vectors, or connectors");
    figma.closePlugin();
    return;
  }

  const items: PlannedNodeItem[] = [];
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
  const replacements = new Map<string, VectorNode>();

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

      // Insert into the exact parent at the exact child index
      parent.insertChild(childIndex, replacement);

      if (
        "layoutPositioning" in jumper &&
        "layoutMode" in parent &&
        parent.layoutMode !== "NONE" &&
        jumper.layoutPositioning === "ABSOLUTE"
      ) {
        replacement.layoutPositioning = "ABSOLUTE";
      }

      // Position directly in container-parent space with rotation=0
      replacement.rotation = 0;
      replacement.x = assembled.origin.x;
      replacement.y = assembled.origin.y;

      // Sub-pixel anchor verification against Figma's internal vertex normalization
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

  // Keep user selection cohesive by swapping replaced nodes for their new split vectors
  const nextSelection: SceneNode[] = [];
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
    totalHopsCreated === 1
      ? "Added 1 jump-over hop"
      : `Added ${totalHopsCreated} jump-over hops`
  );
  figma.closePlugin();
}

void run();
