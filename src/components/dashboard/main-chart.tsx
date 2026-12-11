'use client';

import { useMemo } from 'react';
import { BarChart, Bar, ResponsiveContainer, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { useCalendarColorStyle } from '@/components/calendar-color-style-provider';
import { calendarStateSolid } from '@/lib/calendar-state-colors';

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="rounded-xl border bg-background p-2 shadow-sm">
        <div className="grid grid-cols-1 gap-1">
          <p className="font-bold text-foreground mb-1">{label}</p>
          {payload
            .slice()
            .reverse()
            .map((p: any, index: number) => (
              <div key={index} className="flex justify-between items-center gap-4">
                <div className="flex items-center gap-2">
                  <div className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.fill }}></div>
                  <span className="text-xs uppercase text-muted-foreground">{p.name}</span>
                </div>
                <span className="font-bold text-foreground text-sm">{p.value}</span>
              </div>
            ))}
        </div>
      </div>
    );
  }

  return null;
};

interface MainChartProps {
  data: { month: string; [key: string]: number | string }[];
}

const dataKeyDefs = [
  { key: 'underway', name: 'Underway', state: 'underway' as const },
  { key: 'inPort', name: 'Moored', state: 'in-port' as const },
  { key: 'atAnchor', name: 'At Anchor', state: 'at-anchor' as const },
  { key: 'onLeave', name: 'On Leave', state: 'on-leave' as const },
  { key: 'inYard', name: 'In Yard', state: 'in-yard' as const },
];

export default function MainChart({ data }: MainChartProps) {
  const { style, appearance, colorRevision } = useCalendarColorStyle();
  const dataKeys = useMemo(
    () =>
      dataKeyDefs.map((item) => ({
        ...item,
        color: calendarStateSolid(item.state, style, appearance),
      })),
    [appearance, colorRevision, style],
  );

  return (
    <div className="h-[250px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 5, right: 0, left: -20, bottom: 5 }}>
          <XAxis
            dataKey="month"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            stroke="hsl(var(--muted-foreground))"
            fontSize={12}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            stroke="hsl(var(--muted-foreground))"
            fontSize={12}
          />
          <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="hsl(var(--border) / 0.5)" />
          <Tooltip
            content={<CustomTooltip />}
            cursor={{ fill: 'hsl(var(--muted))', opacity: 0.5 }}
          />

          {dataKeys.map((item, index) => (
            <Bar
              key={item.key}
              dataKey={item.key}
              name={item.name}
              stackId="a"
              fill={item.color}
              radius={
                index ===
                dataKeys.filter((dk) => data[0] && (data[0][dk.key] as number) > 0).length - 1
                  ? [4, 4, 0, 0]
                  : [0, 0, 0, 0]
              }
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
