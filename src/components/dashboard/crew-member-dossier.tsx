'use client';

/**
 * CrewMemberDossier — layout shell for the vessel-manager crew detail view.
 * Overview shows the key numbers. Other sections open straight onto their content.
 */

import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

export type CrewDossierSection =
  | 'overview'
  | 'calendar'
  | 'career'
  | 'documents'
  | 'leave'
  | 'watches'
  | 'profile';

export type CrewDossierStatKey =
  | 'seaService'
  | 'totalDays'
  | 'leaveDays'
  | 'documents';

export interface CrewDossierStat {
  key: CrewDossierStatKey;
  label: string;
  value: string | number;
  hint?: string;
  loading?: boolean;
}

export interface CrewDossierAttentionItem {
  id: string;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

const SECTIONS: {
  id: CrewDossierSection;
  label: string;
}[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'career', label: 'Career' },
  { id: 'documents', label: 'Documents' },
  { id: 'leave', label: 'Leave' },
  { id: 'watches', label: 'Watches' },
  { id: 'profile', label: 'Details' },
];

export interface CrewMemberDossierProps {
  section: CrewDossierSection;
  onSectionChange: (section: CrewDossierSection) => void;
  stats: CrewDossierStat[];
  onStatClick?: (key: CrewDossierStatKey) => void;
  attentionItems?: CrewDossierAttentionItem[];
  /** Small control next to sea-service context (e.g. crew vs vessel logs). */
  dataSourceControl?: ReactNode;
  periodControl?: ReactNode;
  children: ReactNode;
}

export function CrewMemberDossier({
  section,
  onSectionChange,
  stats,
  onStatClick,
  attentionItems = [],
  dataSourceControl,
  periodControl,
  children,
}: CrewMemberDossierProps) {
  const showSummary = section === 'overview';
  const visibleAttention = attentionItems.filter((item) => {
    if (item.id === 'leave-conflict' && section === 'leave') return false;
    if (item.id === 'official-details' && section === 'profile') return false;
    return true;
  });

  return (
    <div className="flex flex-col gap-5">
      {periodControl}

      {visibleAttention.length > 0 ? (
        <ul className="space-y-2">
          {visibleAttention.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{item.title}</p>
                  <p className="mt-0.5 text-sm leading-snug text-muted-foreground">
                    {item.description}
                  </p>
                </div>
              </div>
              {item.onAction && item.actionLabel ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={item.onAction}
                >
                  {item.actionLabel}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <div
        role="tablist"
        aria-label="Crew member sections"
        className="flex flex-wrap gap-x-1 border-b border-border"
      >
        {SECTIONS.map(({ id, label }) => {
          const active = section === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSectionChange(id)}
              className={cn(
                'inline-flex shrink-0 items-center border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
                active
                  ? 'border-foreground text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
            </button>
          );
        })}
      </div>

      {showSummary ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-medium text-foreground">This period</h2>
              <p className="text-sm text-muted-foreground">
                Sea service, leave, and documents for the selected stay.
              </p>
            </div>
            {dataSourceControl}
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {stats.map((stat) => {
              const clickable = !!onStatClick;
              const Comp = clickable ? 'button' : 'div';
              return (
                <Comp
                  key={stat.key}
                  type={clickable ? 'button' : undefined}
                  onClick={clickable ? () => onStatClick?.(stat.key) : undefined}
                  className={cn(
                    'rounded-lg border border-border bg-background px-4 py-3 text-left',
                    clickable &&
                      'transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  )}
                >
                  <div className="text-sm text-muted-foreground">{stat.label}</div>
                  <div className="mt-1 text-2xl font-medium tabular-nums tracking-tight text-foreground">
                    {stat.loading ? '…' : stat.value}
                  </div>
                  {stat.hint ? (
                    <p className="mt-1 text-sm leading-snug text-muted-foreground">{stat.hint}</p>
                  ) : null}
                </Comp>
              );
            })}
          </div>
        </section>
      ) : null}

      <div>{children}</div>
    </div>
  );
}
