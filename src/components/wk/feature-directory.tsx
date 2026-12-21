'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Search, X } from 'lucide-react';
import { WkPageShell } from '@/components/wk/wk-page-shell';

export type Feature = {
  Icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  color: string;
  tier?: string;
};

type Category = { id: string; title: string; features: Feature[] };

export function FeatureDirectory({
  categories,
  vessel = false,
  children,
}: {
  categories: Category[];
  vessel?: boolean;
  children: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase().split(/\s+/);
  const groups = categories
    .map((group) => ({
      ...group,
      features: group.features.filter((feature) => {
        const text = [group.title, feature.title, feature.description, feature.tier]
          .join(' ')
          .toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter((group) => group.features.length);
  const count = groups.reduce((sum, group) => sum + group.features.length, 0);

  return (
    <WkPageShell>
      <div className="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
        <div className="mb-6 flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            {vessel ? 'Vessel' : 'Explore'} <span className="wk-gradient-text">features</span>
          </h1>
          <div className="relative w-full lg:max-w-md">
            <Search
              aria-hidden
              className="absolute left-4 top-4 h-5 w-5 text-[color:var(--wk-text-muted)]"
            />
            <input
              type="search"
              aria-label={vessel ? 'Search vessel features' : 'Search all features'}
              placeholder={
                vessel ? 'Search for AIS, watches, crew…' : 'Search features, e.g. AIS or visa'
              }
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-[52px] w-full rounded-xl border border-[color:var(--wk-line)] bg-[var(--wk-card)] px-12 text-base placeholder:text-[color:var(--wk-text-muted)] focus:outline-none focus:ring-2 focus:ring-sky-500 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                aria-label="Clear search"
                onClick={() => setQuery('')}
                className="absolute inset-y-0 right-0 grid w-12 place-items-center"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        <div className="mb-9 flex flex-wrap items-center justify-between gap-4">
          <nav
            aria-label="Feature views"
            className="inline-flex rounded-xl border border-[color:var(--wk-line)] bg-[var(--wk-bg-subtle)] p-1"
          >
            {[
              { href: '/features', label: 'All features', active: !vessel },
              { href: '/for-vessels', label: 'For vessels', active: vessel },
            ].map(({ href, label, active }) => (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`rounded-lg px-4 py-2 text-sm font-semibold ${active ? 'bg-[var(--wk-card)] text-[color:var(--wk-accent)] shadow-sm' : 'text-[color:var(--wk-text-soft)] hover:underline'}`}
              >
                {label}
              </Link>
            ))}
          </nav>
          {vessel && (
            <div className="flex gap-5 text-sm font-semibold text-[color:var(--wk-accent)]">
              <a href="#plans" className="hover:underline">
                Compare plans
              </a>
              <Link href="/request-demo" className="hover:underline">
                Request a demo
              </Link>
            </div>
          )}
        </div>
        <div className="grid items-start gap-8 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-14">
          <nav aria-label="Feature categories" className="lg:sticky lg:top-24">
            <p
              role="status"
              className="mb-3 text-sm font-semibold text-[color:var(--wk-text-muted)]"
            >
              {count} {count === 1 ? 'feature' : 'features'}
              {query.trim() && ' found'}
            </p>
            <div className="flex flex-wrap gap-2 lg:flex-col lg:gap-1">
              {groups.map((group) => (
                <a
                  key={group.id}
                  href={`#${group.id}`}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[var(--wk-bg-raised)] px-3 py-2 text-sm font-medium hover:bg-[var(--wk-accent-soft)] lg:bg-transparent lg:py-3"
                >
                  {group.title}
                  <span className="text-xs tabular-nums text-[color:var(--wk-text-muted)]">
                    {group.features.length}
                  </span>
                </a>
              ))}
            </div>
          </nav>
          <div className="min-w-0 space-y-10">
            {!count && (
              <div>
                <h2 className="text-xl font-semibold">No matching features</h2>
                <button
                  className="mt-3 font-semibold text-[color:var(--wk-accent)]"
                  onClick={() => setQuery('')}
                >
                  Show all features
                </button>
              </div>
            )}
            {groups.map((group) => (
              <section key={group.id} id={group.id} className="scroll-mt-24">
                <h2 className="mb-4 text-2xl font-bold tracking-tight">{group.title}</h2>
                <ul className="divide-y divide-[color:var(--wk-line)] rounded-2xl border border-[color:var(--wk-line)] bg-[var(--wk-card)] px-4 sm:px-6">
                  {group.features.map(({ title, description, Icon, color, tier }) => (
                    <li key={title} className="flex gap-3 py-5 sm:gap-4">
                      <span
                        aria-hidden
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
                        style={{
                          color,
                          backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`,
                        }}
                      >
                        <Icon className="h-5 w-5" />
                      </span>
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="font-semibold">{title}</h3>
                          {tier && (
                            <span className="rounded-md bg-[var(--wk-accent-soft)] px-2 py-1 text-xs font-medium text-[color:var(--wk-accent)]">
                              {tier}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm leading-relaxed text-[color:var(--wk-text-soft)]">
                          {description}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
        {children}
      </div>
    </WkPageShell>
  );
}
