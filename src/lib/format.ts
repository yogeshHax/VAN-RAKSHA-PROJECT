import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export { geometryAreaHa, centroidOf, bboxOf, pointInGeometry, squareAround } from "./geo.mjs";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function fmtDate(iso: string | null | undefined, withTime = false) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: "UTC",
  });
}

export function fmtNum(n: number | null | undefined, digits = 2) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return n.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtInt(n: number | null | undefined) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Math.round(n).toLocaleString("en-IN");
}

export function fmtHa(n: number | null | undefined) {
  if (n === null || n === undefined) return "—";
  if (n < 1) return `${Math.round(n * 10000).toLocaleString("en-IN")} m²`;
  return `${fmtNum(n, n < 10 ? 2 : 1)} ha`;
}

export function fmtSigned(n: number | null | undefined, digits = 3) {
  if (n === null || n === undefined) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;
}

export function pct(n: number | null | undefined, digits = 0) {
  if (n === null || n === undefined) return "—";
  return `${(n * 100).toFixed(digits)}%`;
}

export function relativeTime(iso: string | null | undefined) {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const diff = Date.now() - then;
  const mins = Math.round(diff / 60000);
  if (Math.abs(mins) < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 48) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 60) return `${days}d ago`;
  return fmtDate(iso);
}

export function fmtCoord(lon: number | null | undefined, lat: number | null | undefined) {
  if (lon === null || lon === undefined || lat === null || lat === undefined) return "—";
  return `${lat.toFixed(5)}°N, ${lon.toFixed(5)}°E`;
}
