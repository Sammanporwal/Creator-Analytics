import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../../context/ThemeContext';
import type { DailyDemoPoint } from '../../data/demoPreview';

export type ChartMode = 'combined' | 'youtube' | 'instagram' | 'engagement';

interface ChannelPerformanceChartProps {
  data: DailyDemoPoint[];
  mode?: ChartMode;
  height?: number;
}

function formatCompact(value: number): string {
  if (value >= 1000) {
    return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
  }
  return String(value);
}

export function ChannelPerformanceChart({
  data,
  mode = 'combined',
  height = 300,
}: ChannelPerformanceChartProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const gridColor = isDark ? '#1e293b' : '#e2e8f0';
  const tickColor = isDark ? '#94a3b8' : '#64748b';
  const tooltipBg = isDark ? '#0f172a' : '#ffffff';
  const tooltipBorder = isDark ? '#334155' : '#cbd5e1';
  const tooltipText = isDark ? '#f1f5f9' : '#0f172a';

  if (mode === 'engagement') {
    return (
      <div style={{ width: '100%', height }} aria-label="Demo preview net follower growth chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 10, right: 8, left: -12, bottom: 0 }}>
            <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="date"
              tick={{ fill: tickColor, fontSize: 12 }}
              axisLine={{ stroke: gridColor }}
              tickLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fill: tickColor, fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={formatCompact}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: tooltipBg,
                borderColor: tooltipBorder,
                borderRadius: 8,
                fontSize: 12,
                color: tooltipText,
              }}
              formatter={(value, name) => [
                Number(value).toLocaleString(),
                name === 'youtubeSubscribersNet' ? 'YouTube subs (demo)' : 'Instagram followers (demo)',
              ]}
            />
            <Bar dataKey="youtubeSubscribersNet" fill="#dc2626" radius={[3, 3, 0, 0]} />
            <Bar dataKey="instagramFollowersNet" fill="#a21caf" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }} aria-label="Demo preview daily channel performance chart">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 8, left: -8, bottom: 0 }}>
          <defs>
            <linearGradient id="ytFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#dc2626" stopOpacity={isDark ? 0.28 : 0.16} />
              <stop offset="95%" stopColor="#dc2626" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="igFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#a21caf" stopOpacity={isDark ? 0.26 : 0.15} />
              <stop offset="95%" stopColor="#a21caf" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fill: tickColor, fontSize: 12 }}
            axisLine={{ stroke: gridColor }}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            tick={{ fill: tickColor, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={formatCompact}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: tooltipBg,
              borderColor: tooltipBorder,
              borderRadius: 8,
              fontSize: 12,
              color: tooltipText,
            }}
            formatter={(value, name) => {
              const labelMap: Record<string, string> = {
                youtubeViews: 'YouTube views (demo)',
                instagramReach: 'Instagram reach (demo)',
              };
              return [Number(value).toLocaleString(), labelMap[String(name)] || String(name)];
            }}
          />
          {(mode === 'combined' || mode === 'youtube') && (
            <Area
              type="monotone"
              dataKey="youtubeViews"
              stroke="#dc2626"
              strokeWidth={2}
              fillOpacity={1}
              fill="url(#ytFill)"
              activeDot={{ r: 4 }}
            />
          )}
          {(mode === 'combined' || mode === 'instagram') && (
            <Area
              type="monotone"
              dataKey="instagramReach"
              stroke="#a21caf"
              strokeWidth={2}
              fillOpacity={1}
              fill="url(#igFill)"
              activeDot={{ r: 4 }}
            />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
