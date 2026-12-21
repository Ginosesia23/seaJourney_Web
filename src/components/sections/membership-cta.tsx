'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Check,
  Star,
  Shield,
  TrendingUp,
  ArrowRight,
  Loader2,
  Ship,
  User,
  type LucideIcon,
} from 'lucide-react';
import { SeaJourneyPlusIcon } from '@/components/icons/seajourney-plus-icon';
import { SeaJourneyStandardIcon } from '@/components/icons/seajourney-standard-icon';
import { SeaJourneyCrewFreeIcon } from '@/components/icons/seajourney-crew-free-icon';
import { PlanCardLogo } from '@/components/icons/plan-card-logo';
import { CrewFreeStoreLinks } from '@/components/crew-free-store-links';
import { motion } from 'framer-motion';
import {
  createCheckoutSession,
  getStripeProducts,
  type StripeProduct, // ⚠️ This should now represent a Stripe.Price object
} from '@/app/actions';
import { useUser } from '@/supabase';
import { useDoc } from '@/supabase/database';
import { hasActiveSubscription } from '@/supabase/database/subscription-helpers';
import { useToast } from '@/hooks/use-toast';
import type { UserProfile } from '@/lib/types';
import Link from 'next/link';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  CREW_TRIAL_DISPLAY_LABEL,
  VESSEL_TRIAL_DISPLAY_LABEL,
} from '@/lib/stripe-checkout-trials';
import {
  catalogMonthlyPriceLabel,
  overlayCatalogAndStripePrice,
} from '@/lib/subscription-tier-pricing';
import { CREW_FREE_PLAN } from '@/lib/crew-plans';
import {
  VESSEL_PLANS_HEADLINE,
  VESSEL_PLAN_CARDS,
  VESSEL_MULTI_VESSEL_NOTE,
  VESSEL_SEAT_BILLING_NOTE,
  vesselCheckoutFieldsFromCard,
} from '@/lib/vessel-plans';

interface Plan {
  name: string;
  price: string;
  priceSuffix: string;
  priceLine?: string;
  description: string;
  features: string[];
  cta: string;
  icon: LucideIcon | typeof SeaJourneyPlusIcon | typeof SeaJourneyStandardIcon | typeof SeaJourneyCrewFreeIcon;
  color: 'blue' | 'purple' | 'orange' | 'green';
  highlighted?: boolean;
  priceId?: string; // Stripe price ID
  comingSoon?: boolean; // Coming soon flag
  availableDate?: string; // Available date
  trialLabel?: string;
  catalogKey?: string;
  everythingInStandardPlus?: boolean;
}

// These are just design defaults; real prices will be overridden from Stripe
const planTemplates: Omit<Plan, 'priceId'>[] = [
  {
    name: CREW_FREE_PLAN.name,
    catalogKey: CREW_FREE_PLAN.catalogKey,
    price: CREW_FREE_PLAN.price,
    priceSuffix: CREW_FREE_PLAN.priceSuffix,
    description: CREW_FREE_PLAN.description,
    features: [...CREW_FREE_PLAN.features],
    cta: CREW_FREE_PLAN.cta,
    icon: SeaJourneyCrewFreeIcon,
    color: 'blue',
  },
  {
    name: 'Crew Paid',
    catalogKey: 'premium',
    price: catalogMonthlyPriceLabel('premium'),
    priceSuffix: '/ month',
    description: 'All app features for crew without a paying vessel.',
    features: [
      'Everything in Crew Free',
      'Personal AIS history and live tracking',
      'Passage logbook',
      'Bridge watch log',
      'MCA forms and document generation',
      'Visa tracker',
      'Certificate expiry',
      'Advanced analytics',
      'Multi-format exports',
    ],
    cta: 'Get Started',
    highlighted: true,
    icon: SeaJourneyPlusIcon,
    color: 'purple',
    trialLabel: CREW_TRIAL_DISPLAY_LABEL,
  },
];

const vesselPlanTemplates: Omit<Plan, 'priceId'>[] = VESSEL_PLAN_CARDS.map((card) => {
  const fields = vesselCheckoutFieldsFromCard(card, 'monthly');
  const isPlus = card.tier === 'vessel_plus';
  return {
    ...fields,
    trialLabel: VESSEL_TRIAL_DISPLAY_LABEL,
    icon: isPlus ? SeaJourneyPlusIcon : SeaJourneyStandardIcon,
    color: isPlus ? 'purple' : 'blue',
  };
});

export default function MembershipCTA() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [purchasingPlan, setPurchasingPlan] = useState<string | null>(null);
  const [showVesselPlans, setShowVesselPlans] = useState(false);
  const { user } = useUser();
  const router = useRouter();
  const { toast } = useToast();

  // Get user profile to check subscription status
  const { data: userProfile, isLoading: isProfileLoading } =
    useDoc<UserProfile>('users', user?.id);
  const hasActiveSub = hasActiveSubscription(userProfile);

  // Format subscription tier for display
  const formatTierName = (tier: string) => {
    if (!tier || tier === 'free') return 'Free';
    const cleaned = tier.replace(/^(sj_|sea_journey_)/i, '').trim();
    return cleaned
      .split('_')
      .map(
        (word) =>
          word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
      )
      .join(' ');
  };

  const currentTier = userProfile
    ? formatTierName(
        (userProfile as any).subscription_tier ||
          (userProfile as any).subscriptionTier ||
          'free',
      )
    : 'Free';

  // Check if a plan is the current active plan
  const isCurrentPlan = (planName: string) => {
    if (!hasActiveSub || !userProfile) return false;
    const userTier =
      (userProfile as any).subscription_tier ||
      (userProfile as any).subscriptionTier ||
      'free';
    const normalizedUserTier = formatTierName(userTier).toLowerCase();
    const normalizedPlanName = planName.toLowerCase();
    return (
      normalizedUserTier === normalizedPlanName ||
      normalizedUserTier.includes(normalizedPlanName) ||
      normalizedPlanName.includes(normalizedUserTier)
    );
  };

  const selectedPlanTemplates = showVesselPlans ? vesselPlanTemplates : planTemplates;

  useEffect(() => {
    const fetchProducts = async () => {
      try {
        const stripePrices: StripeProduct[] = await getStripeProducts(showVesselPlans, {
          includeSeats: showVesselPlans,
        });

        const mappedPlans: Plan[] = selectedPlanTemplates.map((template) =>
          overlayCatalogAndStripePrice(template, stripePrices),
        );

        setPlans(mappedPlans);
      } catch (error: any) {
        console.error('[MEMBERSHIP CTA] Error fetching products:', error?.message || error);
        setPlans(
          selectedPlanTemplates.map((t) => ({ ...t, priceId: undefined })),
        );
      } finally {
        setIsLoading(false);
      }
    };

    fetchProducts();
  }, [showVesselPlans, selectedPlanTemplates]);

  const handlePurchase = async (plan: Plan) => {
    if (plan.comingSoon) {
      toast({
        title: 'Coming Soon',
        description: `This plan will be available in ${
          plan.availableDate || '2026'
        }.`,
        variant: 'default',
      });
      return;
    }

    if (plan.catalogKey === 'free' || plan.name === 'Crew Free') {
      router.push('/signup');
      return;
    }

    if (!plan.priceId) {
      toast({
        title: 'Plan Unavailable',
        description:
          'This plan is not currently available. Please try again later.',
        variant: 'destructive',
      });
      return;
    }

    if (!user) {
      // Route to vessel sign up if viewing vessel plans, otherwise crew sign up
      const signupPath = showVesselPlans ? '/signup/vessel' : '/signup';
      router.push(`${signupPath}?redirect=/`);
      return;
    }

    setPurchasingPlan(plan.name);

    try {
      const vesselId = showVesselPlans
        ? ((userProfile as { active_vessel_id?: string; activeVesselId?: string } | null)
            ?.active_vessel_id ??
            (userProfile as { activeVesselId?: string } | null)?.activeVesselId ??
            null)
        : null;
      const { sessionId, url } = await createCheckoutSession(
        plan.priceId,
        user.id,
        user.email!,
        showVesselPlans ? { vesselId, skipTrial: true } : undefined,
      );

      if (url) {
        router.push(url);
      } else {
        throw new Error('Could not create a checkout session.');
      }
    } catch (error: any) {
      console.error('Stripe checkout error:', error);
      toast({
        title: 'Purchase Failed',
        description:
          error.message || 'An unexpected error occurred.',
        variant: 'destructive',
      });
      setPurchasingPlan(null);
    }
  };

  if (isLoading || isProfileLoading) {
    return (
      <section
        className="py-20 sm:py-28 relative overflow-hidden"
        style={{ backgroundColor: '#000b15' }}
      >
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="flex items-center justify-center min-h-[400px]">
            <Loader2 className="h-12 w-12 animate-spin text-blue-400" />
          </div>
        </div>
      </section>
    );
  }

  // Hide membership plans section if user is logged in
  if (user) {
    return null;
  }

  return (
    <section
      id="become-a-member"
      className="py-20 sm:py-28 relative overflow-hidden"
      style={{ backgroundColor: '#000b15' }}
    >
      {/* Background decoration */}
      <div className="absolute inset-0 opacity-10">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-blue-500 rounded-full blur-3xl"></div>
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-purple-500 rounded-full blur-3xl"></div>
      </div>

      <div className="container mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        <div className="mx-auto max-w-3xl text-center mb-16">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5 }}
          >
            <h2 className="font-headline text-4xl font-bold tracking-tight text-white sm:text-5xl mb-4">
              {hasActiveSub && user
                ? 'Change Your Plan'
                : showVesselPlans
                ? VESSEL_PLANS_HEADLINE
                : 'Become a Member Now'}
            </h2>
            <p className="mt-6 text-xl leading-8 text-blue-100">
              {hasActiveSub && user
                ? 'Upgrade or downgrade your subscription to match your needs. Changes take effect immediately.'
                : showVesselPlans
                ? 'SeaJourney Standard and Plus — pick the plan that fits your vessel. Start with a 30-day free trial.'
                : 'Choose the perfect plan for your maritime career. Start your journey today.'}
            </p>
            <p className="mt-5 text-base sm:text-lg leading-relaxed text-emerald-200/95 max-w-2xl mx-auto">
              <span className="font-semibold text-emerald-300">Crew plans</span> include a{' '}
              {CREW_TRIAL_DISPLAY_LABEL.toLowerCase()} at checkout.{' '}
              <span className="font-semibold text-emerald-300">Vessel plans</span> include a{' '}
              {VESSEL_TRIAL_DISPLAY_LABEL.toLowerCase()} at checkout.
            </p>
          </motion.div>
        </div>

        {/* Plan Type Toggle */}
        <div className="flex justify-center mb-12">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
            className="flex items-center gap-4 p-4 rounded-xl border-2 border-white/30 bg-white/10 backdrop-blur-md shadow-lg"
          >
            <div className="flex items-center gap-2">
              <User className="h-5 w-5 text-white" />
              <Label htmlFor="plan-toggle-membership" className="text-white font-medium cursor-pointer">
                Crew Plans
              </Label>
            </div>
            <Switch
              id="plan-toggle-membership"
              checked={showVesselPlans}
              onCheckedChange={setShowVesselPlans}
              className="data-[state=checked]:bg-blue-600"
            />
            <div className="flex items-center gap-2">
              <Ship className="h-5 w-5 text-white" />
              <Label htmlFor="plan-toggle-membership" className="text-white font-medium cursor-pointer">
                Vessel Plans
              </Label>
            </div>
          </motion.div>
        </div>

        <div
          className={`mx-auto mt-16 grid max-w-lg grid-cols-1 gap-8 lg:max-w-none ${
            showVesselPlans ? 'lg:grid-cols-2 max-w-4xl' : 'lg:grid-cols-3'
          }`}
        >
          {plans.map((plan, index) => {
            const Icon = plan.icon;
            const isHighlighted = plan.highlighted;
            const isCurrent = isCurrentPlan(plan.name);
            
            return (
              <motion.div
                key={plan.name}
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.5, delay: index * 0.1 }}
                className={isCurrent ? 'scale-105' : ''}
              >
                <Card
                  className={`flex flex-col rounded-2xl border transition-all duration-300 ${
                    isCurrent ? 'hover:scale-102' : 'hover:scale-105'
                  } ${
                    isHighlighted
                      ? 'border-purple-500/50 ring-2 ring-purple-500/30 dark:border-purple-500/50 dark:ring-purple-500/30'
                      : plan.color === 'blue'
                      ? 'border-blue-500/30 ring-1 ring-blue-500/20 dark:border-blue-500/30 dark:ring-blue-500/20'
                      : plan.color === 'purple'
                      ? 'border-purple-500/30 ring-1 ring-purple-500/20 dark:border-purple-500/30 dark:ring-purple-500/20'
                      : plan.color === 'green'
                      ? 'border-green-600/30 ring-1 ring-green-600/20 dark:border-green-500/30 dark:ring-green-500/20'
                      : 'border-orange-600/30 ring-1 ring-orange-600/20 dark:border-orange-500/30 dark:ring-orange-500/20'
                  } ${
                    isHighlighted
                      ? 'bg-purple-50/80 dark:bg-purple-950/20'
                      : plan.color === 'blue'
                      ? 'bg-slate-50 dark:bg-[rgba(2,22,44,0.6)]'
                      : 'bg-slate-50 dark:bg-[rgba(2,22,44,0.6)]'
                  } ${
                    plan.color === 'blue'
                      ? 'shadow-lg shadow-blue-500/10 dark:shadow-blue-500/15 hover:shadow-xl hover:shadow-blue-500/20 dark:hover:shadow-blue-500/30'
                      : plan.color === 'purple'
                      ? 'shadow-lg shadow-purple-500/15 dark:shadow-purple-500/25 hover:shadow-xl hover:shadow-purple-500/25 dark:hover:shadow-purple-500/40'
                      : plan.color === 'green'
                      ? 'shadow-lg shadow-green-600/20 dark:shadow-green-500/25 hover:shadow-xl hover:shadow-green-600/30 dark:hover:shadow-green-500/40'
                      : plan.name === 'Vessel Fleet'
                      ? 'shadow-lg shadow-orange-600/20 dark:shadow-orange-500/25 hover:shadow-xl hover:shadow-orange-600/30 dark:hover:shadow-orange-500/40'
                      : 'shadow-lg shadow-orange-600/20 dark:shadow-orange-500/25 hover:shadow-xl hover:shadow-orange-600/30 dark:hover:shadow-orange-500/40'
                  } backdrop-blur-sm dark:backdrop-blur-[20px]`}
                >
                  <CardHeader className="flex-grow pb-6">
                    {(isCurrent || plan.comingSoon || (!showVesselPlans && isHighlighted)) && (
                      <div className="flex justify-between items-start mb-4">
                        {isCurrent && (
                          <div className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border bg-green-100 dark:bg-green-500/20 border-green-300 dark:border-green-500/50 text-green-700 dark:text-green-400">
                            <Check className="h-3.5 w-3.5" />
                            Current Plan
                          </div>
                        )}
                        {plan.comingSoon && (
                          <div className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border ml-auto bg-orange-100 dark:bg-orange-500/20 border-orange-300 dark:border-orange-500/50 text-orange-700 dark:text-orange-400">
                            Coming Soon
                          </div>
                        )}
                        {!showVesselPlans && isHighlighted && !isCurrent && !plan.comingSoon && (
                          <div className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border ml-auto bg-purple-100 dark:bg-purple-500/20 border-purple-300 dark:border-purple-500/50 text-purple-700 dark:text-purple-400">
                            <Star className="h-3.5 w-3.5 fill-current" />
                            Most Popular
                          </div>
                        )}
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-4 mb-5">
                      <div className="flex min-w-0 items-center gap-4">
                        <PlanCardLogo
                          icon={Icon}
                          tone={
                            Icon === SeaJourneyCrewFreeIcon
                              ? 'free'
                              : plan.color === 'purple'
                                ? 'plus'
                                : 'standard'
                          }
                        />
                        <div className="min-w-0">
                          <CardTitle className="font-headline text-2xl leading-tight text-gray-900 dark:text-white">
                            {plan.name}
                          </CardTitle>
                          {showVesselPlans ? (
                            <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">
                              {plan.color === 'purple' ? 'Full vessel suite' : 'Core vessel tools'}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      {plan.priceLine ? (
                        <div className="shrink-0 text-right">
                          <p className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
                            {plan.price}
                          </p>
                          <p className="text-sm font-semibold text-gray-600 dark:text-slate-400">
                            {plan.priceSuffix}
                          </p>
                        </div>
                      ) : null}
                    </div>
                    {plan.priceLine ? (
                      <p className="text-sm font-medium text-gray-600 dark:text-slate-300 mb-2">
                        {plan.priceLine}
                      </p>
                    ) : (
                      <div className="flex items-baseline gap-2 mb-2">
                        <span className="text-5xl font-bold tracking-tight text-gray-900 dark:text-white">
                          {plan.price}
                        </span>
                        <span className="text-base font-semibold text-gray-600 dark:text-slate-400">
                          {plan.priceSuffix}
                        </span>
                      </div>
                    )}
                    {plan.trialLabel && plan.priceId && !plan.comingSoon && (
                      <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400 mb-1">
                        {plan.trialLabel}
                      </p>
                    )}
                    <CardDescription className="text-gray-600 dark:text-blue-100/80 text-base mt-4">
                      {plan.description}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="border-t border-gray-200 dark:border-white/10 pt-5 pb-5">
                    <ul className={`text-sm ${showVesselPlans ? 'space-y-2.5' : 'space-y-4'}`}>
                      {plan.everythingInStandardPlus ? (
                        <li className="font-semibold text-gray-800 dark:text-white/95">
                          Everything in Standard, plus:
                        </li>
                      ) : null}
                      {plan.features.map((feature, idx) => (
                        <li key={idx} className="flex items-start gap-2.5">
                          <Check
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              plan.color === 'blue'
                                ? 'text-blue-600 dark:text-blue-400'
                                : plan.color === 'purple'
                                ? 'text-purple-600 dark:text-purple-400'
                                : plan.color === 'green'
                                ? 'text-green-600 dark:text-green-400'
                                : 'text-orange-600 dark:text-orange-400'
                            }`}
                          />
                          <span className="text-gray-700 dark:text-white/90 leading-snug">
                            {feature}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                  <CardFooter className="pt-0">
                    {plan.catalogKey === 'free' ? (
                      <CrewFreeStoreLinks
                        className="w-full"
                        noteClassName="text-gray-500 dark:text-white/60"
                        buttonClassName="h-12 border-gray-300 bg-gray-100 text-gray-900 hover:bg-gray-200 dark:border-white/20 dark:bg-white/10 dark:text-white dark:hover:bg-white/20"
                      />
                    ) : isCurrent ? (
                    <Button
                      asChild
                        className="w-full rounded-xl text-base font-semibold h-12 bg-blue-600 hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-700 text-white border-0 shadow-lg"
                      >
                        <Link
                          href="/dashboard"
                          className="flex items-center justify-center gap-2"
                        >
                          Go to Dashboard
                          <ArrowRight className="h-4 w-4" />
                        </Link>
                      </Button>
                    ) : plan.comingSoon ? (
                      <Button
                        disabled
                        className="w-full rounded-xl text-base font-semibold h-12 bg-gray-100 dark:bg-white/5 text-gray-400 dark:text-white/50 border border-gray-300 dark:border-white/10 cursor-not-allowed"
                      >
                        <div className="flex items-center justify-center gap-2">
                          Available Later{' '}
                          {plan.availableDate || '2026'}
                        </div>
                      </Button>
                    ) : (
                      <Button
                        onClick={() => handlePurchase(plan)}
                        disabled={
                          (plan.catalogKey !== 'free' && !plan.priceId) ||
                          purchasingPlan === plan.name
                        }
                      className={`w-full rounded-xl text-base font-semibold h-12 ${
                        isHighlighted
                            ? 'bg-gradient-to-r from-purple-600 to-purple-500 hover:from-purple-700 hover:to-purple-600 text-white border-0 shadow-lg shadow-purple-500/30 disabled:opacity-50'
                            : 'bg-gray-100 hover:bg-gray-200 dark:bg-white/10 dark:hover:bg-white/20 text-gray-900 dark:text-white border border-gray-300 dark:border-white/20 disabled:opacity-50'
                      }`}
                    >
                        {purchasingPlan === plan.name ? (
                          <div className="flex items-center justify-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Processing...
                          </div>
                        ) : (
                          <div className="flex items-center justify-center gap-2">
                            {hasActiveSub && user
                              ? 'Switch Plan'
                              : plan.cta}
                        <ArrowRight className="h-4 w-4" />
                          </div>
                        )}
                    </Button>
                    )}
                  </CardFooter>
                </Card>
              </motion.div>
            );
          })}
        </div>

        {showVesselPlans ? (
          <div className="mx-auto mt-12 max-w-2xl space-y-2 text-center text-sm text-blue-100/90">
            <p>{VESSEL_MULTI_VESSEL_NOTE}</p>
            <p>{VESSEL_SEAT_BILLING_NOTE}</p>
          </div>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, delay: 0.4 }}
            className="mt-16 text-center"
          >
            <div
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full border"
              style={{
                backgroundColor: 'rgba(59, 130, 246, 0.1)',
                borderColor: 'rgba(59, 130, 246, 0.3)',
              }}
            >
              <Shield className="h-5 w-5 text-blue-400" />
              <p className="text-blue-200 font-medium">
                <span className="text-white font-bold">Cancel anytime</span> - Flexible billing
              </p>
            </div>
          </motion.div>
        )}
      </div>
    </section>
  );
}
