"use client";

import dynamic from "next/dynamic";

/**
 * Chart wrappers that load the charting library (recharts) in a separate chunk,
 * only after the page has painted. Pages import these instead of ./Charts directly.
 */
export const ModelComparisonChart = dynamic(
  () => import("./Charts").then((m) => m.ModelComparisonChart),
  { ssr: false, loading: () => <div className="h-[230px] w-full" /> }
);

export const RecoveryChart = dynamic(
  () => import("./Charts").then((m) => m.RecoveryChart),
  { ssr: false, loading: () => <div className="h-[180px] w-full" /> }
);
