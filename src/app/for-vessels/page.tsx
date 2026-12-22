'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Database,
  FileSignature,
  FileText,
  Layers,
  Link2,
  MapPin,
  Navigation,
  Radar,
  RefreshCw,
  Route,
  Shield,
  Ship,
  UserCog,
  Users,
  Zap,
} from 'lucide-react';
import { FeatureDirectory, type Feature } from '@/components/wk/feature-directory';
import { getStripeProducts, type StripeProduct } from '@/app/actions';
import { overlayCatalogAndStripePrice } from '@/lib/subscription-tier-pricing';
import {
  VESSEL_PLAN_CARDS,
  VESSEL_MULTI_VESSEL_NOTE,
  VESSEL_SEAT_BILLING_NOTE,
  vesselCheckoutFieldsFromCard,
} from '@/lib/vessel-plans';
import { SeaJourneyPlusIcon } from '@/components/icons/seajourney-plus-icon';
import { SeaJourneyStandardIcon } from '@/components/icons/seajourney-standard-icon';
import { PlanCardLogo } from '@/components/icons/plan-card-logo';

const LINKED_ACCOUNT_FEATURES: Feature[] = [
  {
    Icon: Link2,
    title: 'Linked team accounts',
    description: 'Give captains, officers, engineers and managers their own vessel logins.',
    color: '#0ea5e9',
    tier: 'SeaJourney Plus',
  },
  {
    Icon: UserCog,
    title: 'Role permissions',
    description: 'Choose which logs, reports and documents each role can access.',
    color: '#6366f1',
    tier: 'SeaJourney Plus',
  },
  {
    Icon: Shield,
    title: 'Vessel-paid seats',
    description: 'Cover the same crew app through any SeaJourney vessel plan.',
    color: '#16a34a',
    tier: 'SeaJourney Standard',
  },
];

const OPERATIONS_FEATURES: Feature[] = [
  {
    Icon: BookOpen,
    title: 'Passage logbook',
    description: 'Log ports, times, weather and distance manually or from AIS tracks.',
    color: '#0ea5e9',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Route,
    title: 'Passage tracks map',
    description: 'Replay voyages and review routes between ports.',
    color: '#8b5cf6',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Navigation,
    title: 'Bridge watch log',
    description: 'Keep a chronological record of bridge watches for officers and captains.',
    color: '#06b6d4',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Clock,
    title: 'Watch schedules',
    description: 'Assign officers, publish watch rotas and adjust shifts.',
    color: '#f59e0b',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: RefreshCw,
    title: 'Onboard crew tracker',
    description: 'See who’s on board, on leave or due to rotate.',
    color: '#14b8a6',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: MapPin,
    title: 'Daily state logs',
    description: 'Record daily vessel activity and crew leave in a shared calendar.',
    color: '#3b82f6',
    tier: 'SeaJourney Standard',
  },
];

const AIS_FEATURES: Feature[] = [
  {
    Icon: Database,
    title: 'AIS history import',
    description: 'Import historical port calls, vessel activity and passages from AIS.',
    color: '#0ea5e9',
    tier: 'SeaJourney Plus',
  },
  {
    Icon: Radar,
    title: 'Live AIS tracking',
    description: 'Follow your vessel’s position and activity on the map.',
    color: '#8b5cf6',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Ship,
    title: 'Vessel state history',
    description: 'Review time underway, at anchor and moored based on AIS movement.',
    color: '#16a34a',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Zap,
    title: 'Review AIS suggestions',
    description: 'Compare AIS suggestions with daily logs and approve individual changes.',
    color: '#0d9488',
    tier: 'SeaJourney Plus',
  },
];

const CREW_FEATURES: Feature[] = [
  {
    Icon: Users,
    title: 'Crew management',
    description: 'Invite crew and review their assignments, sea time and certificates.',
    color: '#0ea5e9',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: CheckCircle2,
    title: 'Assignment dates',
    description: 'Check arrival and departure dates for each crew assignment.',
    color: '#16a34a',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: FileSignature,
    title: 'Captain sign-off',
    description: 'Sign sea service testimonials digitally and issue verification codes.',
    color: '#3b82f6',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: BarChart3,
    title: 'Crew analytics',
    description: 'Review logging activity and certificate progress across your crew.',
    color: '#8b5cf6',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: FileText,
    title: 'Export reports',
    description: 'Export sea time, daily logs and passages as CSV, Excel or PDF files.',
    color: '#f59e0b',
    tier: 'SeaJourney Standard',
  },
  {
    Icon: Layers,
    title: 'Document generator',
    description:
      'Create documents from templates, share them with crew and archive them with verification codes.',
    color: '#6366f1',
    tier: 'SeaJourney Standard',
  },
];

function vesselPlansFromCatalog(prices: StripeProduct[] | null) {
  return VESSEL_PLAN_CARDS.map((card) => {
    const fields = vesselCheckoutFieldsFromCard(card, 'monthly');
    const overlaid = overlayCatalogAndStripePrice(fields, prices);
    return {
      name: card.name,
      slug: card.catalogKey,
      price: overlaid.price,
      priceSuffix: overlaid.priceSuffix ?? card.priceSuffixMonthly,
      priceLine: overlaid.priceLine ?? card.priceLineMonthly,
      summary: card.description,
      features: card.features,
      everythingInStandardPlus: card.everythingInStandardPlus,
      isPlus: card.tier === 'vessel_plus',
    };
  });
}

const categories = [
  { id: 'operations', title: 'Vessel operations', features: OPERATIONS_FEATURES },
  { id: 'crew', title: 'Crew & documents', features: CREW_FEATURES },
  { id: 'ais', title: 'AIS tracking', features: AIS_FEATURES },
  { id: 'accounts', title: 'Accounts & access', features: LINKED_ACCOUNT_FEATURES },
];

export default function ForVesselsPage() {
  const [stripePrices, setStripePrices] = useState<StripeProduct[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    getStripeProducts(true, { includeSeats: true })
      .then((prices) => {
        if (!cancelled) setStripePrices(prices);
      })
      .catch((error: unknown) => {
        console.error(
          '[FOR VESSELS] Failed to load vessel Stripe prices:',
          error instanceof Error ? error.message : error,
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const plans = vesselPlansFromCatalog(stripePrices);

  return (
    <FeatureDirectory categories={categories} vessel>
      <section
        id="plans"
        className="mt-14 scroll-mt-24 border-t border-[color:var(--wk-line)] pt-10"
      >
        <h2 className="mb-6 text-3xl font-bold tracking-tight">Compare vessel plans</h2>
        <div className="grid items-stretch gap-5 lg:grid-cols-2">
          {plans.map((plan) => (
            <div
              key={plan.slug}
              className={
                plan.isPlus
                  ? 'flex h-full flex-col rounded-2xl border border-purple-500/50 bg-[var(--wk-plan-plus)] shadow-lg shadow-purple-500/15 ring-2 ring-purple-500/30'
                  : 'flex h-full flex-col rounded-2xl border border-blue-500/30 bg-[var(--wk-plan-base)] shadow-lg shadow-blue-500/10 ring-1 ring-blue-500/20'
              }
            >
              <div className="p-5">
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <PlanCardLogo
                      icon={plan.isPlus ? SeaJourneyPlusIcon : SeaJourneyStandardIcon}
                      tone={plan.isPlus ? 'plus' : 'standard'}
                      className="h-11 w-11 rounded-xl"
                      iconClassName="h-6 w-6"
                    />
                    <div className="min-w-0">
                      <h3
                        className="text-lg font-semibold leading-tight"
                        style={{ color: 'var(--wk-text)' }}
                      >
                        {plan.name}
                      </h3>
                      <p className="mt-0.5 text-xs" style={{ color: 'var(--wk-text-muted)' }}>
                        {plan.isPlus ? 'Full vessel suite' : 'Core vessel tools'}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p
                      className="text-xl font-bold tracking-tight"
                      style={{ color: 'var(--wk-text)' }}
                    >
                      {plan.price}
                    </p>
                    <p className="text-xs font-medium" style={{ color: 'var(--wk-text-muted)' }}>
                      {plan.priceSuffix}
                    </p>
                  </div>
                </div>
                <p
                  className="text-xs font-medium leading-snug"
                  style={{ color: 'var(--wk-text-soft)' }}
                >
                  {plan.priceLine}
                </p>
                <p className="mt-2 text-sm leading-snug" style={{ color: 'var(--wk-text-soft)' }}>
                  {plan.summary}
                </p>
              </div>
              <ul className="flex-1 space-y-2 border-t border-[color:var(--wk-line)] px-5 py-4 text-sm">
                {plan.everythingInStandardPlus ? (
                  <li className="text-sm font-semibold" style={{ color: 'var(--wk-text)' }}>
                    Everything in Standard, plus:
                  </li>
                ) : null}
                {plan.features.map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-2 text-sm leading-snug"
                    style={{ color: 'var(--wk-text)' }}
                  >
                    <Check
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      style={{ color: plan.isPlus ? '#8b5cf6' : '#0ea5e9' }}
                    />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-6 text-center text-sm" style={{ color: 'var(--wk-text-muted)' }}>
          {VESSEL_MULTI_VESSEL_NOTE}
        </p>
        <p className="mt-2 text-center text-sm" style={{ color: 'var(--wk-text-muted)' }}>
          {VESSEL_SEAT_BILLING_NOTE}
        </p>

        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/signup/vessel" className="wk-btn wk-btn-primary">
            Register a vessel <ArrowRight className="h-4 w-4" />
          </Link>
          <Link href="/request-demo" className="wk-btn wk-btn-ghost">
            Request a demo
          </Link>
          <Link href="/offers" className="wk-btn wk-btn-ghost">
            See all plans
          </Link>
        </div>
      </section>
    </FeatureDirectory>
  );
}
