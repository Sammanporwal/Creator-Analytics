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
  compact?: boolean;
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
  compact = false,
}: ChannelPerformanceChartProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const gridColor = isDark ? 'rgba(148,163,184,0.12)' : '#e2e8f0';
  const tickColor = isDark ? '#94a3b8' : '#64748b';
  const tooltipBg = isDark ? '#0B1222' : '#ffffff';
  const tooltipBorder = isDark ? 'rgba(148,163,184,0.2)' : '#cbd5e1';
  const tooltipText = isDark ? '#f1f5f9' : '#0f172a';

  if (mode === 'engagement') {
    return (
      <div style={{ width: '100%', height }} aria-label="Demo preview net follower growth chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 10, right: 8, left: compact ? -20 : -12, bottom: 0 }}>
            <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="date"
              tick={{ fill: tickColor, fontSize: 11 }}
              axisLine={{ stroke: gridColor }}
              tickLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fill: tickColor, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={formatCompact}
              hide={compact}
            />
            <Tooltip
              cursor={{ fill: isDark ? 'rgba(59,130,246,0.08)' : 'rgba(59,130,246,0.05)' }}
              contentStyle={{
                backgroundColor: tooltipBg,
                borderColor: tooltipBorder,
                borderRadius: 10,
                fontSize: 12,
                color: tooltipText,
                boxShadow: '0 10px 30px rgba(0,0,0,0.22)',
              }}
              formatter={(value, name) => [
                Number(value).toLocaleString(),
                name === 'youtubeSubscribersNet'
                  ? 'YouTube net subs (demo)'
                  : 'Instagram net followers (demo)',
              ]}
            />
            <Bar dataKey="youtubeSubscribersNet" fill="#3b82f6" radius={[4, 4, 0, 0]} isAnimationActive animationDuration={600} />
            <Bar dataKey="instagramFollowersNet" fill="#8b5cf6" radius={[4, 4, 0, 0]} isAnimationActive animationDuration={700} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }} aria-label="Demo preview daily channel performance chart">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 8, left: compact ? -20 : -8, bottom: 0 }}>
          <defs>
            <linearGradient id={compact ? 'cpYtFillHero' : 'cpYtFill'} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity={isDark ? 0.34 : 0.22} />
              <stop offset="100%" stopColor="#2563eb" stopOpacity={0} />
            </linearGradient>
            <linearGradient id={compact ? 'cpIgFillHero' : 'cpIgFill'} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#a78bfa" stopOpacity={isDark ? 0.32 : 0.2} />
              <stop offset="100%" stopColor="#7c3aed" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fill: tickColor, fontSize: 11 }}
            axisLine={{ stroke: gridColor }}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            tick={{ fill: tickColor, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={formatCompact}
            hide={compact}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: tooltipBg,
              borderColor: tooltipBorder,
              borderRadius: 10,
              fontSize: 12,
              color: tooltipText,
              boxShadow: '0 10px 30px rgba(0,0,0,0.22)',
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
              stroke="#38bdf8"
              strokeWidth={2.2}
              fillOpacity={1}
              fill={`url(#${compact ? 'cpYtFillHero' : 'cpYtFill'})`}
              activeDot={{ r: 4, strokeWidth: 0, fill: '#38bdf8' }}
              isAnimationActive
              animationDuration={650}
            />
          )}
          {(mode === 'combined' || mode === 'instagram') && (
            <Area
              type="monotone"
              dataKey="instagramReach"
              stroke="#a78bfa"
              strokeWidth={2.2}
              fillOpacity={1}
              fill={`url(#${compact ? 'cpIgFillHero' : 'cpIgFill'})`}
              activeDot={{ r: 4, strokeWidth: 0, fill: '#a78bfa' }}
              isAnimationActive
              animationDuration={750}
            />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
