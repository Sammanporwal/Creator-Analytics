import {
  Area,
  AreaChart,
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
} from 'recharts';
import { useTheme } from '../../context/ThemeContext';
import { formatCompactNumber } from '../../data/demoAnalytics';

export interface SeriesConfig {
  dataKey: string;
  label: string;
  color: string;
}

function useChartTheme() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  return {
    isDark,
    grid: isDark ? '#1e293b' : '#e2e8f0',
    tick: isDark ? '#94a3b8' : '#64748b',
    tooltipBg: isDark ? '#0f172a' : '#ffffff',
    tooltipBorder: isDark ? '#334155' : '#cbd5e1',
    tooltipText: isDark ? '#f1f5f9' : '#0f172a',
  };
}

interface MultiSeriesAreaChartProps {
  data: Array<Record<string, unknown>>;
  xKey: string;
  series: SeriesConfig[];
  height?: number;
  ariaLabel?: string;
  tooltipSuffix?: string;
}

export function MultiSeriesAreaChart({
  data,
  xKey,
  series,
  height = 300,
  ariaLabel = 'Demo data area chart',
  tooltipSuffix = ' (demo)',
}: MultiSeriesAreaChartProps) {
  const ct = useChartTheme();
  const labelMap = Object.fromEntries(series.map((s) => [s.dataKey, s.label]));

  return (
    <div style={{ width: '100%', height }} aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 8, left: -8, bottom: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.dataKey} id={`grad-${s.dataKey}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={s.color} stopOpacity={ct.isDark ? 0.25 : 0.14} />
                <stop offset="95%" stopColor={s.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke={ct.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey={xKey}
            tick={{ fill: ct.tick, fontSize: 12 }}
            axisLine={{ stroke: ct.grid }}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={24}
          />
          <YAxis
            tick={{ fill: ct.tick, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={formatCompactNumber}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: ct.tooltipBg,
              borderColor: ct.tooltipBorder,
              borderRadius: 8,
              fontSize: 12,
              color: ct.tooltipText,
            }}
            formatter={(value, name) => [
              Number(value).toLocaleString(),
              `${labelMap[String(name)] || String(name)}${tooltipSuffix}`,
            ]}
          />
          {series.length > 1 && (
            <Legend
              wrapperStyle={{ fontSize: 12, paddingTop: 12 }}
              formatter={(value) => labelMap[String(value)] || String(value)}
            />
          )}
          {series.map((s) => (
            <Area
              key={s.dataKey}
              type="monotone"
              dataKey={s.dataKey}
              stroke={s.color}
              strokeWidth={2}
              fillOpacity={1}
              fill={`url(#grad-${s.dataKey})`}
              activeDot={{ r: 4 }}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

interface MultiSeriesBarChartProps {
  data: Array<Record<string, unknown>>;
  xKey: string;
  series: SeriesConfig[];
  height?: number;
  ariaLabel?: string;
  tooltipSuffix?: string;
}

export function MultiSeriesBarChart({
  data,
  xKey,
  series,
  height = 280,
  ariaLabel = 'Demo data bar chart',
  tooltipSuffix = ' (demo)',
}: MultiSeriesBarChartProps) {
  const ct = useChartTheme();
  const labelMap = Object.fromEntries(series.map((s) => [s.dataKey, s.label]));

  return (
    <div style={{ width: '100%', height }} aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 8, left: -8, bottom: 0 }}>
          <CartesianGrid stroke={ct.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey={xKey}
            tick={{ fill: ct.tick, fontSize: 12 }}
            axisLine={{ stroke: ct.grid }}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={20}
          />
          <YAxis
            tick={{ fill: ct.tick, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={formatCompactNumber}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: ct.tooltipBg,
              borderColor: ct.tooltipBorder,
              borderRadius: 8,
              fontSize: 12,
              color: ct.tooltipText,
            }}
            formatter={(value, name) => [
              Number(value).toLocaleString(),
              `${labelMap[String(name)] || String(name)}${tooltipSuffix}`,
            ]}
          />
          {series.length > 1 && (
            <Legend
              wrapperStyle={{ fontSize: 12, paddingTop: 12 }}
              formatter={(value) => labelMap[String(value)] || String(value)}
            />
          )}
          {series.map((s) => (
            <Bar key={s.dataKey} dataKey={s.dataKey} fill={s.color} radius={[3, 3, 0, 0]} maxBarSize={36} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

interface MultiSeriesLineChartProps {
  data: Array<Record<string, unknown>>;
  xKey: string;
  series: SeriesConfig[];
  height?: number;
  ariaLabel?: string;
  tooltipSuffix?: string;
}

export function MultiSeriesLineChart({
  data,
  xKey,
  series,
  height = 280,
  ariaLabel = 'Demo data line chart',
  tooltipSuffix = ' (demo)',
}: MultiSeriesLineChartProps) {
  const ct = useChartTheme();
  const labelMap = Object.fromEntries(series.map((s) => [s.dataKey, s.label]));

  return (
    <div style={{ width: '100%', height }} aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 12, left: -8, bottom: 0 }}>
          <CartesianGrid stroke={ct.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey={xKey}
            tick={{ fill: ct.tick, fontSize: 12 }}
            axisLine={{ stroke: ct.grid }}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={24}
          />
          <YAxis
            tick={{ fill: ct.tick, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={formatCompactNumber}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: ct.tooltipBg,
              borderColor: ct.tooltipBorder,
              borderRadius: 8,
              fontSize: 12,
              color: ct.tooltipText,
            }}
            formatter={(value, name) => [
              Number(value).toLocaleString(),
              `${labelMap[String(name)] || String(name)}${tooltipSuffix}`,
            ]}
          />
          {series.length > 1 && (
            <Legend
              wrapperStyle={{ fontSize: 12, paddingTop: 12 }}
              formatter={(value) => labelMap[String(value)] || String(value)}
            />
          )}
          {series.map((s) => (
            <Line
              key={s.dataKey}
              type="monotone"
              dataKey={s.dataKey}
              stroke={s.color}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
