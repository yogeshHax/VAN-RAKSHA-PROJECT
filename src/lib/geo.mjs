/**
 * Pure geometry helpers shared by the Next.js app and the Node data tooling.
 * Everything here is planar WGS84 arithmetic; adequate for Delhi-scale screening
 * areas and zone inventories, not a substitute for a projected PostGIS computation.
 */

/** @typedef {[number, number]} LonLat */

/** @param {any} geometry GeoJSON geometry */
export function ringsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon") return [geometry.coordinates];
  if (geometry.type === "MultiPolygon") return geometry.coordinates;
  return [];
}

/** @param {any} geometry @returns {number} hectares */
export function geometryAreaHa(geometry) {
  let total = 0;
  for (const poly of ringsOf(geometry)) {
    for (let r = 0; r < poly.length; r++) {
      const ring = poly[r];
      if (!ring || ring.length < 3) continue;
      let area = 0;
      const lat0 = ring[0][1];
      const mPerDegLat = 111132.92 - 559.82 * Math.cos((2 * lat0 * Math.PI) / 180);
      const mPerDegLon =
        111412.84 * Math.cos((lat0 * Math.PI) / 180) - 93.5 * Math.cos((3 * lat0 * Math.PI) / 180);
      for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[(i + 1) % ring.length];
        area += x1 * mPerDegLon * (y2 * mPerDegLat) - x2 * mPerDegLon * (y1 * mPerDegLat);
      }
      const signed = area / 2;
      // Subtract holes, add outer rings.
      total += (r === 0 ? Math.abs(signed) : -Math.abs(signed));
    }
  }
  return Math.max(0, total) / 10000;
}

/** @param {any} geometry @returns {LonLat|null} */
export function centroidOf(geometry) {
  if (!geometry) return null;
  if (geometry.type === "Point") return geometry.coordinates;
  const outer = ringsOf(geometry)[0]?.[0];
  if (!outer || !outer.length) {
    if (geometry.type === "LineString") {
      const c = geometry.coordinates.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]);
      return [c[0] / geometry.coordinates.length, c[1] / geometry.coordinates.length];
    }
    return null;
  }
  const sum = outer.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]);
  return [sum[0] / outer.length, sum[1] / outer.length];
}

/** @param {any} geometry */
export function bboxOf(geometry) {
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  const walk = (coords) => {
    if (typeof coords[0] === "number") {
      const [lon, lat] = coords;
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
      return;
    }
    for (const c of coords) walk(c);
  };
  if (!geometry) return null;
  if (geometry.type === "GeometryCollection") geometry.geometries.forEach((g) => walk(g.coordinates));
  else walk(geometry.coordinates);
  if (!Number.isFinite(minLon)) return null;
  return { minLon, minLat, maxLon, maxLat };
}

/** Ray casting point-in-ring. @param {LonLat} pt @param {number[][]} ring */
export function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** @param {LonLat} pt @param {any} geometry */
export function pointInGeometry(pt, geometry) {
  for (const poly of ringsOf(geometry)) {
    if (!poly.length) continue;
    if (pointInRing(pt, poly[0])) {
      let inHole = false;
      for (let r = 1; r < poly.length; r++) if (pointInRing(pt, poly[r])) inHole = true;
      if (!inHole) return true;
    }
  }
  return false;
}

/** Square polygon of a given size around a point (used for demonstration footprints). */
export function squareAround(lon, lat, sideMetres) {
  const dLat = sideMetres / 2 / 111132;
  const dLon = sideMetres / 2 / (111412.84 * Math.cos((lat * Math.PI) / 180));
  return {
    type: "Polygon",
    coordinates: [
      [
        [lon - dLon, lat - dLat],
        [lon + dLon, lat - dLat],
        [lon + dLon, lat + dLat],
        [lon - dLon, lat + dLat],
        [lon - dLon, lat - dLat],
      ],
    ],
  };
}

export function featureCollection(features, metadata) {
  return { type: "FeatureCollection", features, metadata };
}
