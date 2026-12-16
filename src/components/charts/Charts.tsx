"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const axis = {
  stroke: "rgb(12 18 14)",
  fontSize: 10,
  tickLine: false,
  axisLine: { stroke: "rgb(12 18 14)" },
};

const tooltipStyle = {
  background: "rgb(255 255 255)",
  border: "2px solid rgb(12 18 14)",
  borderRadius: 0,
  fontSize: 11,
  color: "rgb(12 18 14)",
};

export function ModelComparisonChart({
  data,
}: {
  data: { name: string; precision: number | null; recall: number | null; f1: number | null }[];
}) {
  return (
    <div className="h-[230px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 8, bottom: 4, left: -18 }} barGap={2}>
          <CartesianGrid stroke="rgba(12,18,14,0.16)" strokeDasharray="2 3" vertical={false} />
          <XAxis dataKey="name" {...axis} interval={0} height={34} tick={{ fontSize: 9 }} />
          <YAxis domain={[0, 1]} {...axis} tick={{ fontSize: 9 }} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => (typeof v === "number" ? v.toFixed(2) : v)} />
          <Legend wrapperStyle={{ fontSize: 10, color: "rgb(46 60 50)" }} />
          <Bar dataKey="precision" name="Precision" fill="#127a3e" />
          <Bar dataKey="recall" name="Recall" fill="#b06800" />
          <Bar dataKey="f1" name="F1" fill="#0c120e" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function IndexSeriesChart({
  data,
  unit = "",
}: {
  data: { date: string; ndvi?: number | null; ndmi?: number | null; nbr?: number | null }[];
  unit?: string;
}) {
  return (
    <div className="h-[230px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 10, bottom: 4, left: -22 }}>
          <CartesianGrid stroke="rgba(12,18,14,0.16)" strokeDasharray="2 3" vertical={false} />
          <XAxis dataKey="date" {...axis} tick={{ fontSize: 9 }} />
          <YAxis {...axis} tick={{ fontSize: 9 }} domain={["auto", "auto"]} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => (typeof v === "number" ? v.toFixed(3) + unit : v)} />
          <Legend wrapperStyle={{ fontSize: 10, color: "rgb(46 60 50)" }} />
          {data.some((d) => d.ndvi !== undefined) && <Line type="monotone" dataKey="ndvi" name="NDVI" stroke="#127a3e" dot={{ r: 2 }} strokeWidth={1.5} connectNulls />}
          {data.some((d) => d.ndmi !== undefined) && <Line type="monotone" dataKey="ndmi" name="NDMI" stroke="#b06800" dot={{ r: 2 }} strokeWidth={1.5} connectNulls />}
          {data.some((d) => d.nbr !== undefined) && <Line type="monotone" dataKey="nbr" name="NBR" stroke="#0c120e" dot={{ r: 2 }} strokeWidth={1.5} connectNulls />}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RecoveryChart({ data }: { data: { date: string; ndvi: number | null; canopy: number | null }[] }) {
  return (
    <div className="h-[180px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 10, bottom: 4, left: -24 }}>
          <CartesianGrid stroke="rgba(12,18,14,0.16)" strokeDasharray="2 3" vertical={false} />
          <XAxis dataKey="date" {...axis} tick={{ fontSize: 9 }} />
          <YAxis {...axis} tick={{ fontSize: 9 }} domain={["auto", "auto"]} />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 10, color: "rgb(46 60 50)" }} />
          <Line type="monotone" dataKey="ndvi" name="NDVI" stroke="#127a3e" dot={{ r: 2 }} strokeWidth={1.5} />
          <Line type="monotone" dataKey="canopy" name="Canopy cover %" stroke="#b06800" dot={{ r: 2 }} strokeWidth={1.5} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
