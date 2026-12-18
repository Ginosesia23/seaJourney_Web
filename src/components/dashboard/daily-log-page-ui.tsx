'use client';

import type { LucideIcon } from 'lucide-react';
import type { CSSProperties, ComponentType, ReactNode } from 'react';
import { MapPin } from 'lucide-react';

import { cn } from '@/lib/utils';

export function DailyLogPageHeader({
  title = 'Daily log',
  description,
  actions,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <MapPin className="h-3.5 w-3.5" />
          <span>Dashboard</span>
          <span className="text-border">/</span>
          <span className="text-foreground">{title}</span>
        </div>
        <h1 className="text-xl font-medium tracking-tight text-foreground">
          {title}
        </h1>
        {description ? (
          <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

/** Full-width today composition: vessel identity + current state. */
export function DailyLogTodayStrip({
  icon: Icon,
  title,
  subtitle,
  meta,
  stateLabel,
  stateColor,
  stateIcon: StateIcon,
  trailing,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  subtitle?: string;
  meta?: string;
  stateLabel?: string | null;
  stateColor?: string;
  stateIcon?: LucideIcon | ComponentType<{ className?: string }>;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-md border border-border bg-background',
        className,
      )}
    >
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:p-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-border bg-muted/60">
            {Icon ? (
              <Icon className="h-5 w-5 text-muted-foreground" />
            ) : (
              <MapPin className="h-5 w-5 text-muted-foreground" />
            )}
          </div>
          <div className="min-w-0 space-y-1">
            <h2 className="truncate text-base font-medium tracking-tight text-foreground">
              {title}
            </h2>
            {subtitle ? (
              <p className="text-xs text-muted-foreground">{subtitle}</p>
            ) : null}
            {meta ? (
              <p className="text-[11px] text-muted-foreground/90">{meta}</p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3 sm:justify-end">
          {stateLabel ? (
            <div
              className="inline-flex items-center gap-2 rounded-md border px-3 py-2"
              style={
                stateColor
                  ? ({
                      borderColor: stateColor,
                      backgroundColor: `${stateColor}14`,
                    } as CSSProperties)
                  : undefined
              }
            >
              {StateIcon ? (
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-md"
                  style={
                    stateColor
                      ? { backgroundColor: `${stateColor}22`, color: stateColor }
                      : undefined
                  }
                >
                  <StateIcon className="h-3.5 w-3.5" />
                </span>
              ) : stateColor ? (
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: stateColor }}
                />
              ) : null}
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Today
                </p>
                <p
                  className="text-sm font-medium"
                  style={stateColor ? { color: stateColor } : undefined}
                >
                  {stateLabel}
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
              No state for today
            </div>
          )}
          {trailing}
        </div>
      </div>
    </div>
  );
}

export function DailyLogStatTiles({
  items,
}: {
  items: Array<{
    label: string;
    value: string | number;
    hint?: string;
    tone?: 'default' | 'emerald' | 'amber' | 'sky' | 'purple' | 'destructive';
  }>;
}) {
  if (items.length === 0) return null;
  return (
    <div
      className={cn(
        'grid gap-3',
        items.length <= 2 && 'sm:grid-cols-2',
        items.length === 3 && 'sm:grid-cols-3',
        items.length >= 4 && 'sm:grid-cols-2 lg:grid-cols-4',
      )}
    >
      {items.map((item) => (
        <div
          key={item.label}
          className="overflow-hidden rounded-md border border-border bg-background"
        >
          <div className="border-b border-border bg-muted/40 px-3 py-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              {item.label}
            </span>
          </div>
          <div className="px-3 py-3">
            <div
              className={cn(
                'font-mono text-2xl font-medium tabular-nums tracking-tight',
                item.tone === 'emerald' && 'text-emerald-600',
                item.tone === 'amber' && 'text-amber-600',
                item.tone === 'sky' && 'text-sky-600',
                item.tone === 'purple' && 'text-[#7629BB]',
                item.tone === 'destructive' && 'text-destructive',
                (!item.tone || item.tone === 'default') && 'text-foreground',
              )}
            >
              {item.value}
            </div>
            {item.hint ? (
              <p className="mt-1 text-[11px] text-muted-foreground">{item.hint}</p>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

export function DailyLogSection({
  title,
  description,
  action,
  flush,
  children,
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  flush?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'overflow-hidden rounded-md border border-border bg-background',
        className,
      )}
    >
      <div className="flex flex-col gap-2 border-b border-border bg-muted/40 px-4 py-2.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-xs font-medium text-foreground">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className={cn(!flush && 'px-4 py-3 sm:px-5 sm:py-4')}>{children}</div>
    </section>
  );
}

export function DailyLogEmptyState({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <div className="overflow-hidden rounded-md border border-border bg-background">
      <div className="border-b border-border bg-muted/40 px-4 py-2.5">
        <p className="text-xs font-medium text-foreground">{title}</p>
      </div>
      <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
        <Icon className="h-5 w-5 text-muted-foreground" />
        <p className="mt-3 max-w-md text-xs text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

/** Compact action tile used in the today controls grid. */
export function DailyLogActionTile({
  title,
  description,
  badge,
  icon: Icon,
  iconClassName,
  children,
  className,
}: {
  title: string;
  description?: string;
  badge?: ReactNode;
  icon?: LucideIcon;
  iconClassName?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex h-full flex-col gap-3 rounded-md border border-border bg-background p-4',
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        {Icon ? (
          <div
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted/50',
              iconClassName,
            )}
          >
            <Icon className="h-4 w-4 text-muted-foreground" />
          </div>
        ) : null}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium tracking-tight text-foreground">
              {title}
            </h3>
            {badge}
          </div>
          {description ? (
            <p className="text-xs text-muted-foreground">{description}</p>
          ) : null}
        </div>
      </div>
      <div className="mt-auto">{children}</div>
    </div>
  );
}

export function DailyLogPanel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-md border border-border bg-background',
        className,
      )}
    >
      {children}
    </div>
  );
}
