/**
 * Isometric floor plan of the cost review canvas. Components are grouped into floor areas: the review's zones (VPCs, subnets,
 * accounts) when it names any, else its layers. Inside an area each layer is a column in LAYERS order, wrapping into more
 * columns of rowsPerColumn. Components sit on a world grid that is projected 2:1.
 */
import { LAYERS, LAYER_LABELS, layerOf } from './costReviewSteps.js';

export const ISO = {
  /** Screen pixels per world unit along x and y (2:1 isometric). */
  ux: 70,
  uy: 35,
  /** The tile's footprint and the pitch between columns and rows, in world units. */
  tile: 1.1,
  columnPitch: 2.6,
  rowPitch: 2.2,
  rowsPerColumn: 4,
  /** How thick a tile is, in pixels: a resource is a slab, a workload a taller block. */
  depth: 14,
  workloadDepth: 30,
  /** Extra room between two floor areas, in world units, and the most columns on one row of areas. */
  areaGap: 0.5,
  maxColumns: 6,
  /** Room around the drawing for the chips and labels. */
  margin: 70,
};

export function project(wx, wy) {
  return { x: (wx - wy) * ISO.ux, y: (wx + wy) * ISO.uy };
}

function pts(list) {
  return list.map((p) => `${round(p.x)},${round(p.y)}`).join(' ');
}

function round(n) {
  return Math.round(n * 10) / 10;
}

/** The point halfway along a polyline, where a connection's label goes. */
function halfway(points) {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let left = lengths.reduce((s, n) => s + n, 0) / 2;
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i] && lengths[i] > 0) {
      const t = left / lengths[i];
      return { x: round(points[i].x + (points[i + 1].x - points[i].x) * t), y: round(points[i].y + (points[i + 1].y - points[i].y) * t) };
    }
    left -= lengths[i];
  }
  return { x: round(points[0].x), y: round(points[0].y) };
}

/** How far a component's block rises above the floor slab of a resource. */
export function blockLift(component) {
  return component?.kind === 'workload' ? ISO.workloadDepth - ISO.depth : 0;
}

/** The faces of a block whose top face is centred on (cx, cy) and whose sides are d pixels tall. */
export function tileFaces(cx, cy, d = ISO.depth) {
  const a = ISO.tile * ISO.ux; // half width of the top face
  const b = ISO.tile * ISO.uy; // half height
  const top = { x: cx, y: cy - b };
  const right = { x: cx + a, y: cy };
  const bottom = { x: cx, y: cy + b };
  const left = { x: cx - a, y: cy };
  const inset = 0.72;
  const inner = [top, right, bottom, left].map((p) => ({ x: cx + (p.x - cx) * inset, y: cy + (p.y - cy) * inset }));
  return {
    top: pts([top, right, bottom, left]),
    inner: pts(inner),
    left: pts([left, bottom, { x: bottom.x, y: bottom.y + d }, { x: left.x, y: left.y + d }]),
    right: pts([bottom, right, { x: right.x, y: right.y + d }, { x: bottom.x, y: bottom.y + d }]),
    halfWidth: a,
    halfHeight: b,
  };
}

export const ZONE_KIND_LABELS = { account: 'Account', region: 'Region', vpc: 'VPC', az: 'AZ', subnet: 'Subnet', group: 'Group' };

/** The floor areas in drawing order: zones (components outside every zone first), or layers when the review has no zones. */
function floorAreas(review) {
  const components = review?.components || [];
  const zones = (review?.zones || []).filter((z) => components.some((c) => c.zone === z.id));
  if (!zones.length) {
    return LAYERS.map((layer) => ({ id: layer, kind: 'layer', label: LAYER_LABELS[layer], components: components.filter((c) => layerOf(c) === layer) }));
  }
  const known = new Set(zones.map((z) => z.id));
  return [
    { id: 'outside', kind: 'outside', label: 'Outside any zone', components: components.filter((c) => !known.has(c.zone)) },
    ...zones.map((z) => ({ id: z.id, kind: z.kind || 'group', label: `${ZONE_KIND_LABELS[z.kind] ?? 'Group'} · ${z.name}`, components: components.filter((c) => c.zone === z.id) })),
  ];
}

/**
 * @returns {{ tiles: Array, bands: Array, edges: Array, viewBox: { x: number, y: number, w: number, h: number } }}
 */
export function layoutReview(review) {
  const tiles = [];
  const bands = [];
  const pad = ISO.tile * 0.95;
  // Each area's columns (a layer wrapped every rowsPerColumn) and how many rows its tallest column uses.
  const areas = floorAreas(review).filter((a) => a.components.length).map((area) => {
    const columns = [];
    for (const layer of LAYERS) {
      const mine = area.components.filter((c) => layerOf(c) === layer);
      for (let start = 0; start < mine.length; start += ISO.rowsPerColumn) columns.push({ layer, chunk: mine.slice(start, start + ISO.rowsPerColumn) });
    }
    return { ...area, columns, rows: Math.max(...columns.map((c) => c.chunk.length)) };
  });
  // Areas sit side by side like rooms, wrapping onto a new row of the floor past maxColumns.
  const floorRows = [];
  for (const area of areas) {
    const row = floorRows.at(-1);
    if (row && row.columns + area.columns.length <= ISO.maxColumns) {
      row.areas.push(area);
      row.columns += area.columns.length;
    } else floorRows.push({ areas: [area], columns: area.columns.length });
  }
  let top = 0;
  for (const row of floorRows) {
    const half = ((Math.max(...row.areas.map((a) => a.rows)) - 1) / 2) * ISO.rowPitch;
    const centre = top + half + pad;
    let column = 0;
    for (const area of row.areas) {
      const firstColumn = column;
      for (const { layer, chunk } of area.columns) {
        chunk.forEach((component, i) => {
          const wx = column * ISO.columnPitch;
          const wy = centre + (i - (chunk.length - 1) / 2) * ISO.rowPitch;
          const { x, y } = project(wx, wy);
          tiles.push({ id: component.id, component, layer, area: area.id, wx, wy, cx: x, cy: y });
        });
        column += 1;
      }
      // The area: a flat rectangle on the floor under its columns, labelled along its front-left edge.
      const halfRows = ((area.rows - 1) / 2) * ISO.rowPitch;
      const x0 = firstColumn * ISO.columnPitch - pad;
      const x1 = (column - 1) * ISO.columnPitch + pad;
      const y0 = centre - halfRows - pad;
      const y1 = centre + halfRows + pad;
      const corners = [project(x0, y0), project(x1, y0), project(x1, y1), project(x0, y1)];
      bands.push({ id: area.id, kind: area.kind, label: area.label, points: pts(corners), labelAt: project(x0 + 0.2, y1) });
      column += ISO.areaGap / ISO.columnPitch;
    }
    top = centre + half + pad + ISO.areaGap * 2;
  }

  const byId = new Map(tiles.map((t) => [t.id, t]));
  const edges = [];
  (review?.connections || []).forEach((c, i) => {
    const a = byId.get(c.from);
    const b = byId.get(c.to);
    if (!a || !b || a === b) return;
    // Along the layer axis first, then across: the path follows the grid as in an isometric drawing.
    const bend = project(b.wx, a.wy);
    const d = `M${round(a.cx)},${round(a.cy)} L${round(bend.x)},${round(bend.y)} L${round(b.cx)},${round(b.cy)}`;
    edges.push({ id: `e${i}`, from: c.from, to: c.to, label: c.label || '', health: c.health || '', d, mid: halfway([{ x: a.cx, y: a.cy }, bend, { x: b.cx, y: b.cy }]) });
  });

  const xs = [];
  const ys = [];
  for (const t of tiles) {
    xs.push(t.cx - ISO.tile * ISO.ux, t.cx + ISO.tile * ISO.ux);
    ys.push(t.cy - ISO.tile * ISO.uy - blockLift(t.component), t.cy + ISO.tile * ISO.uy + ISO.depth);
  }
  for (const band of bands) {
    for (const p of band.points.split(' ')) {
      const [x, y] = p.split(',').map(Number);
      xs.push(x);
      ys.push(y);
    }
  }
  if (!xs.length) return { tiles, bands, edges, viewBox: { x: 0, y: 0, w: 400, h: 240 } };
  const m = ISO.margin;
  const minX = Math.min(...xs) - m;
  const minY = Math.min(...ys) - m;
  const maxX = Math.max(...xs) + m;
  const maxY = Math.max(...ys) + m;
  return { tiles, bands, edges, viewBox: { x: round(minX), y: round(minY), w: round(maxX - minX), h: round(maxY - minY) } };
}
