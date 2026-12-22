
'use client';

import { Suspense, useState, useEffect, useRef, useMemo } from 'react';
import Header from '@/components/layout/header';
import Footer from '@/components/layout/footer';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  Check,
  Loader2,
  Star,
  Shield,
  TrendingUp,
  ArrowRight,
  Ship,
  User,
  type LucideIcon,
} from 'lucide-react';
import { SeaJourneyPlusIcon } from '@/components/icons/seajourney-plus-icon';
import { SeaJourneyStandardIcon } from '@/components/icons/seajourney-standard-icon';
import { SeaJourneyCrewFreeIcon } from '@/components/icons/seajourney-crew-free-icon';
import { PlanCardLogo } from '@/components/icons/plan-card-logo';
import { CrewFreeStoreLinks } from '@/components/crew-free-store-links';
import Link from 'next/link';
import { useSupabase, useUser } from '@/supabase';
import { useDoc } from '@/supabase/database';
import {
  hasActiveSubscription,
  hasDashboardAccess,
  isCrewFreeAccount,
} from '@/supabase/database/subscription-helpers';
import { fetchCrewVesselFeatureBoost } from '@/lib/crew-vessel-feature-boost';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { useToast } from '@/hooks/use-toast';
import {
  createCheckoutSession,
  getStripeProducts,
  type StripeProduct,
} from '@/app/actions';
import { PromoCodeApply } from '@/components/offers/promo-code-apply';
import type { UserProfile } from '@/lib/types';
import { track } from '@/lib/analytics';
import { motion } from 'framer-motion';
import {
  CREW_TRIAL_DISPLAY_LABEL,
  VESSEL_TRIAL_DISPLAY_LABEL,
} from '@/lib/stripe-checkout-trials';
import {
  catalogMonthlyPriceLabel,
  overlayCatalogAndStripePrice,
} from '@/lib/subscription-tier-pricing';
import {
  VESSEL_PLAN_CARDS,
  VESSEL_PLANS_HEADLINE,
  VESSEL_MULTI_VESSEL_NOTE,
  VESSEL_TRIAL_TERMS,
  VESSEL_PLUS_TRIAL_INCLUSION_NOTE,
  vesselCheckoutFieldsFromCard,
} from '@/lib/vessel-plans';
import { CREW_FREE_PLAN, CREW_PAID_PLAN } from '@/lib/crew-plans';

interface Plan {
  name: string;
  price: string;
  priceSuffix: string;
  /** Full marketing price line (base + seats) for vessel cards */
  priceLine?: string;
  description: string;
  features: string[];
  cta: string;
  icon: LucideIcon | typeof SeaJourneyPlusIcon | typeof SeaJourneyStandardIcon | typeof SeaJourneyCrewFreeIcon;
  color: 'blue' | 'purple' | 'orange';
  highlighted?: boolean;
  priceId?: string; // Stripe price ID
  comingSoon?: boolean; // Coming soon flag
  availableDate?: string; // Available date
  /** Shown on plan cards for new checkouts (Stripe Checkout includes matching trial) */
  trialLabel?: string;
  catalogKey?: string;
  everythingInStandardPlus?: boolean;
}

// Crew plan templates - for individual crew members
const crewPlanTemplates: Omit<Plan, 'priceId'>[] = [
  {
    name: CREW_PAID_PLAN.name,
    catalogKey: CREW_PAID_PLAN.catalogKey,
    price: CREW_PAID_PLAN.price,
    priceSuffix: CREW_PAID_PLAN.priceSuffix,
    trialLabel: CREW_TRIAL_DISPLAY_LABEL,
    description: CREW_PAID_PLAN.description,
    features: [...CREW_PAID_PLAN.features],
    cta: CREW_PAID_PLAN.cta,
    highlighted: true,
    icon: SeaJourneyPlusIcon,
    color: 'purple',
  },
];

function buildVesselPlanTemplates(
  billing: 'monthly' | 'annual',
): Omit<Plan, 'priceId'>[] {
  return VESSEL_PLAN_CARDS.map((card) => {
    const fields = vesselCheckoutFieldsFromCard(card, billing);
    const isPlus = card.tier === 'vessel_plus';
    return {
      ...fields,
      trialLabel: VESSEL_TRIAL_DISPLAY_LABEL,
      icon: isPlus ? SeaJourneyPlusIcon : SeaJourneyStandardIcon,
      color: isPlus ? 'purple' : 'blue',
    };
  });
}

// Default to crew plans (backward compatibility)
const planTemplates = crewPlanTemplates;

const freeTier = {
  name: CREW_FREE_PLAN.name,
  description: CREW_FREE_PLAN.description,
  features: [...CREW_FREE_PLAN.features],
};


function OffersPageInner() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [purchasingPlan, setPurchasingPlan] = useState<string | null>(null);
  const [showVesselPlans, setShowVesselPlans] = useState(false);
  const [vesselBillingAnnual, setVesselBillingAnnual] = useState(false);
  const redirectingRef = useRef(false);

  const { user, isUserLoading } = useUser();
  const { supabase } = useSupabase();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const codeParam = (searchParams.get('code') || '').trim().toUpperCase();
  const { toast } = useToast();

  // Get user profile to check subscription status and role
  const {
    data: userProfileRaw,
    isLoading: isProfileLoading,
    forceRefetch: refetchProfile,
  } = useDoc<UserProfile>('users', user?.id);
  
  // Transform user profile to handle both snake_case (from DB) and camelCase (from types)
  const userProfile = useMemo(() => {
    if (!userProfileRaw) return null;
    
    return {
      ...userProfileRaw,
      role: (userProfileRaw as any).role || 'crew',
      subscriptionTier: (userProfileRaw as any).subscription_tier || (userProfileRaw as any).subscriptionTier || 'free',
      subscriptionStatus: (userProfileRaw as any).subscription_status || (userProfileRaw as any).subscriptionStatus || 'inactive',
    } as UserProfile;
  }, [userProfileRaw]);
  
  const hasActiveSub = userProfile ? hasActiveSubscription(userProfile) : false;
  const [crewCoverageReady, setCrewCoverageReady] = useState(false);
  const [crewCoveredByVessel, setCrewCoveredByVessel] = useState(false);
  const hasDashboard = userProfileRaw
    ? hasDashboardAccess(userProfileRaw) || crewCoveredByVessel
    : false;

  useEffect(() => {
    if (!user?.id || !userProfileRaw || !isCrewFreeAccount(userProfileRaw)) {
      setCrewCoveredByVessel(false);
      setCrewCoverageReady(true);
      return;
    }

    let cancelled = false;
    setCrewCoverageReady(false);
    void fetchCrewVesselFeatureBoost(supabase, user.id)
      .then((coverage) => {
        if (cancelled) return;
        setCrewCoveredByVessel(hasDashboardAccess(userProfileRaw, coverage));
      })
      .catch(() => {
        if (!cancelled) setCrewCoveredByVessel(false);
      })
      .finally(() => {
        if (!cancelled) setCrewCoverageReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, userProfileRaw, supabase]);
  
  // Determine if user is a vessel account - properly extract role
  const userRole = userProfile?.role || 'crew';
  const isVesselAccount = userRole?.toLowerCase() === 'vessel';
  
  // Initialize toggle based on user role, but allow manual switching
  useEffect(() => {
    if (userProfile && !showVesselPlans && isVesselAccount) {
      setShowVesselPlans(true);
    }
  }, [userProfile, isVesselAccount]);
  
  const vesselBilling = vesselBillingAnnual ? 'annual' : 'monthly';
  const selectedPlanTemplates = useMemo(
    () => (showVesselPlans ? buildVesselPlanTemplates(vesselBilling) : crewPlanTemplates),
    [showVesselPlans, vesselBilling],
  );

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

  // Redirect to dashboard if user has active subscription
  useEffect(() => {
    // Prevent multiple redirects
    if (redirectingRef.current) return;
    
    // Wait for loading to complete
    if (isUserLoading || isProfileLoading) {
      return;
    }
    if (user && userProfileRaw && isCrewFreeAccount(userProfileRaw) && !crewCoverageReady) {
      return;
    }
    
    // If no user, allow them to see offers
    if (!user) {
      return;
    }

    // Only proceed if we're actually on the offers page
    if (pathname !== '/offers') {
      return;
    }

    // Only redirect if subscription is active and we're on offers page
    if (hasDashboard) {
      redirectingRef.current = true;
      router.replace('/dashboard');
    }
  }, [user, userProfile, userProfileRaw, isUserLoading, isProfileLoading, router, pathname, hasDashboard, crewCoverageReady]);

  useEffect(() => {
    // Don't fetch products if user has active subscription (will redirect)
    if (hasActiveSub) return;

    if (isUserLoading) return;
    // Logged-out visitors still need plan cards. Only wait for a profile when signed in.
    if (user && (isProfileLoading || !userProfile)) {
      return;
    }
    
    const fetchProducts = async () => {
      try {
        const stripePrices: StripeProduct[] = await getStripeProducts(showVesselPlans, {
          includeSeats: showVesselPlans,
        });

        const stripeInterval =
          showVesselPlans && vesselBillingAnnual ? 'year' : 'month';
        const mappedPlans: Plan[] = selectedPlanTemplates.map((template) =>
          overlayCatalogAndStripePrice(template, stripePrices, {
            interval: stripeInterval,
          }),
        );

        setPlans(mappedPlans);
      } catch (error: any) {
        console.error('[OFFERS PAGE] Error fetching products:', error?.message || error);
        
        // Fallback to templates without price IDs
        setPlans(
          selectedPlanTemplates.map((t) => ({ ...t, priceId: undefined })),
        );
        
        // Show more specific error message
        const errorMessage = error?.message || 'Could not load subscription plans.';
        const isProductIdError = errorMessage.includes('product ID') || errorMessage.includes('not configured');
        
        toast({
          title: 'Error',
          description: isProductIdError 
            ? `${errorMessage} Please check your environment variables.`
            : `${errorMessage} Please try again later.`,
          variant: 'destructive',
        });
      } finally {
        setIsLoading(false);
      }
    };

    fetchProducts();
  }, [
    toast,
    hasActiveSub,
    showVesselPlans,
    vesselBillingAnnual,
    selectedPlanTemplates,
    isProfileLoading,
    isUserLoading,
    user,
    userProfile,
  ]);


  const handlePurchase = async (plan: Plan) => {
    track('subscription_upgrade_tapped', {
      plan: plan.name,
      audience: showVesselPlans ? 'vessel' : 'crew',
      billing: showVesselPlans ? vesselBilling : 'monthly',
    });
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
      // Sign up first, then return to offers to complete checkout.
      const signupPath = showVesselPlans ? '/signup/vessel' : '/signup';
      const params = new URLSearchParams({ redirect: '/offers', plan: plan.name });
      router.push(`${signupPath}?${params.toString()}`);
      return;
    }
  
    setPurchasingPlan(plan.name);
  
    try {
      const vesselId =
        showVesselPlans
          ? ((userProfileRaw as { active_vessel_id?: string } | null)?.active_vessel_id ?? null)
          : null;
      const { sessionId, url } = await createCheckoutSession(
        plan.priceId,
        user.id,
        user.email!,
        showVesselPlans
          ? { vesselId, skipTrial: true }
          : undefined,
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
        description: error.message || 'An unexpected error occurred.',
        variant: 'destructive',
      });
      setPurchasingPlan(null);
    }
  };
  
  // Show loading state while checking subscription
  if (isLoading || isUserLoading || (user && isProfileLoading)) {
    return (
      <div className="flex min-h-screen flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <Loader2 className="h-12 w-12 animate-spin text-primary" />
        </main>
        <Footer />
      </div>
    );
  }
  
  // Show loading/redirect state if user has active subscription
  if (
    user &&
    (hasDashboard ||
      (userProfileRaw && isCrewFreeAccount(userProfileRaw) && !crewCoverageReady))
  ) {
    return (
      <div className="flex min-h-screen flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <Loader2 className="h-12 w-12 animate-spin text-primary" />
        </main>
        <Footer />
      </div>
    );
  }
  
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Header />
      <main className="flex-1">
        <section
          className="py-20 sm:py-28 relative overflow-hidden bg-background dark:bg-[#000b15]"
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
                <h1 className="font-headline text-4xl font-bold tracking-tight text-foreground sm:text-5xl mb-4">
                  {hasActiveSub && user
                    ? 'Change Your Plan'
                    : showVesselPlans
                    ? VESSEL_PLANS_HEADLINE
                    : 'Choose Your Voyage'}
                </h1>
                <p className="mt-6 text-xl leading-8 text-muted-foreground">
                  {hasActiveSub && user
                    ? 'Upgrade or downgrade your subscription to match your needs. Changes take effect immediately.'
                    : showVesselPlans
                    ? 'SeaJourney Standard and Plus — pick the plan that fits your vessel. Start with a 30-day free trial.'
                    : 'Find the perfect fit for your maritime career and get ready to set sail. Start your journey today.'}
                </p>
              </motion.div>
            </div>

            {/* Plan Type Toggle */}
            <div className="flex justify-center mb-8">
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.2 }}
                className="flex items-center gap-4 p-4 rounded-xl border-2 border-border dark:border-white/30 bg-white/10 backdrop-blur-md shadow-lg"
              >
                <div className="flex items-center gap-2">
                  <User className="h-5 w-5 text-foreground" />
                  <Label htmlFor="plan-toggle" className="text-foreground font-medium cursor-pointer">
                    Crew Plans
                  </Label>
                </div>
                <Switch
                  id="plan-toggle"
                  checked={showVesselPlans}
                  onCheckedChange={setShowVesselPlans}
                  className="data-[state=checked]:bg-blue-600"
                />
                <div className="flex items-center gap-2">
                  <Ship className="h-5 w-5 text-foreground" />
                  <Label htmlFor="plan-toggle" className="text-foreground font-medium cursor-pointer">
                    Vessel Plans
                  </Label>
                </div>
              </motion.div>
            </div>

            {showVesselPlans ? (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.24 }}
                className="flex justify-center mb-8"
              >
                <div className="flex items-center gap-4 p-3 rounded-xl border border-border dark:border-white/20 bg-white/5 backdrop-blur-sm">
                  <Label
                    htmlFor="vessel-billing-toggle"
                    className={`cursor-pointer text-sm font-medium ${!vesselBillingAnnual ? 'text-foreground' : 'text-muted-foreground'}`}
                  >
                    Monthly
                  </Label>
                  <Switch
                    id="vessel-billing-toggle"
                    checked={vesselBillingAnnual}
                    onCheckedChange={setVesselBillingAnnual}
                    className="data-[state=checked]:bg-blue-600"
                  />
                  <Label
                    htmlFor="vessel-billing-toggle"
                    className={`cursor-pointer text-sm font-medium ${vesselBillingAnnual ? 'text-foreground' : 'text-muted-foreground'}`}
                  >
                    Annual
                  </Label>
                  <span className="text-xs text-emerald-700 dark:text-emerald-300 hidden sm:inline">
                    12 months for the price of 10
                  </span>
                </div>
              </motion.div>
            ) : null}

            {user && !hasActiveSub && !isVesselAccount && !showVesselPlans ? (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.28 }}
                className="mb-10"
              >
                <PromoCodeApply
                  initialCode={codeParam}
                  onApplied={() => {
                    refetchProfile();
                  }}
                />
              </motion.div>
            ) : null}

              <div className={`mx-auto grid max-w-lg grid-cols-1 gap-5 lg:max-w-none ${showVesselPlans ? 'lg:grid-cols-2 max-w-4xl' : 'lg:grid-cols-2 max-w-4xl'}`}>
              {/* Free tier card - only show for crew plans */}
              {!showVesselPlans && (
              <motion.div
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.5, delay: 0 }}
                className="h-full"
              >
                <Card className="flex h-full flex-col rounded-2xl border border-blue-500/30 ring-1 ring-blue-500/20 dark:border-blue-500/30 dark:ring-blue-500/20 transition-all duration-300 hover:scale-[1.02] bg-slate-50 dark:bg-[rgba(2,22,44,0.6)] shadow-lg shadow-blue-500/10 dark:shadow-blue-500/15 hover:shadow-xl hover:shadow-blue-500/20 dark:hover:shadow-blue-500/30 backdrop-blur-sm dark:backdrop-blur-[20px]">
                  <CardHeader className="pb-4">
                    <div className="flex items-center gap-3 mb-3">
                      <PlanCardLogo
                        icon={SeaJourneyCrewFreeIcon}
                        tone="free"
                        className="h-11 w-11 rounded-xl"
                        iconClassName="h-6 w-6"
                      />
                      <CardTitle className="font-headline text-lg text-gray-900 dark:text-white">
                        {freeTier.name}
                      </CardTitle>
                    </div>
                    <div className="flex items-baseline gap-2 mb-2">
                      <span className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">Free</span>
                      </div>
                    <CardDescription className="text-gray-600 dark:text-blue-100/80 text-sm mt-2">
                      {freeTier.description}
                    </CardDescription>
                    </CardHeader>
                  <CardContent className="flex-1 border-t border-gray-200 dark:border-white/10 pt-4 pb-4">
                    <ul className="space-y-2 text-sm">
                      {freeTier.features.map((feature, idx) => (
                        <li key={idx} className="flex items-start gap-3">
                          <div className="mt-0.5 h-5 w-5 rounded-full flex items-center justify-center flex-shrink-0 bg-blue-100 dark:bg-blue-500/20">
                            <Check className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                          </div>
                          <span className="text-gray-700 dark:text-white/90">{feature}</span>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  <CardFooter className="pt-0">
                      <CrewFreeStoreLinks
                        className="w-full"
                        noteClassName="text-gray-500 dark:text-white/60"
                        buttonClassName="h-10 border-gray-300 bg-gray-100 text-gray-900 hover:bg-gray-200 dark:border-white/20 dark:bg-white/10 dark:text-white dark:hover:bg-white/20"
                      />
                    </CardFooter>
                  </Card>
              </motion.div>
              )}

              {/* Paid plan cards */}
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
                    transition={{ duration: 0.5, delay: (index + 1) * 0.1 }}
                    className={`h-full ${isCurrent ? 'scale-[1.01]' : ''}`}
                  >
                        <Card
                      className={`flex h-full flex-col rounded-2xl border transition-all duration-300 ${
                        isCurrent ? 'hover:scale-[1.01]' : 'hover:scale-[1.02]'
                      } ${
                        isHighlighted || plan.color === 'purple'
                          ? 'border-purple-500/50 ring-2 ring-purple-500/30 dark:border-purple-500/50 dark:ring-purple-500/30'
                          : plan.color === 'blue'
                          ? 'border-blue-500/30 ring-1 ring-blue-500/20 dark:border-blue-500/30 dark:ring-blue-500/20'
                          : 'border-orange-500/30 ring-1 ring-orange-500/20 dark:border-orange-500/30 dark:ring-orange-500/20'
                      } ${
                        isHighlighted || plan.color === 'purple'
                          ? 'bg-purple-50/80 dark:bg-purple-950/20'
                          : plan.color === 'blue'
                          ? 'bg-slate-50 dark:bg-[rgba(2,22,44,0.6)]'
                          : 'bg-slate-50 dark:bg-[rgba(2,22,44,0.6)]'
                      } ${
                        plan.color === 'blue'
                          ? 'shadow-lg shadow-blue-500/10 dark:shadow-blue-500/15 hover:shadow-xl hover:shadow-blue-500/20 dark:hover:shadow-blue-500/30'
                          : plan.color === 'purple'
                          ? 'shadow-lg shadow-purple-500/20 dark:shadow-purple-500/30 hover:shadow-xl hover:shadow-purple-500/30 dark:hover:shadow-purple-500/50'
                          : 'shadow-lg shadow-orange-500/10 dark:shadow-orange-500/15 hover:shadow-xl hover:shadow-orange-500/20 dark:hover:shadow-orange-500/30'
                      } backdrop-blur-sm dark:backdrop-blur-[20px]`}
                    >
                      <CardHeader className="pb-4">
                        {(isCurrent || plan.comingSoon || (!showVesselPlans && isHighlighted)) && (
                          <div className="flex justify-between items-start mb-3">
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
                        <div className="flex items-start justify-between gap-3 mb-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <PlanCardLogo
                              icon={Icon}
                              tone={plan.color === 'purple' ? 'plus' : 'standard'}
                              className="h-11 w-11 rounded-xl"
                              iconClassName="h-6 w-6"
                            />
                            <div className="min-w-0">
                              <CardTitle className="font-headline text-lg leading-tight text-gray-900 dark:text-white">
                                {plan.name}
                              </CardTitle>
                              {showVesselPlans ? (
                                <p className="mt-0.5 text-xs text-gray-500 dark:text-slate-400">
                                  {plan.color === 'purple' ? 'Full vessel suite' : 'Core vessel tools'}
                                </p>
                              ) : null}
                            </div>
                          </div>
                          {plan.priceLine ? (
                            <div className="shrink-0 text-right">
                              <p className="text-xl font-bold tracking-tight text-gray-900 dark:text-white">
                                {plan.price}
                              </p>
                              <p className="text-xs font-medium text-gray-600 dark:text-slate-400">
                                {plan.priceSuffix}
                              </p>
                            </div>
                          ) : null}
                        </div>
                        {plan.priceLine ? (
                          <p className="text-xs font-medium text-gray-600 dark:text-slate-300 mb-2">
                            {plan.priceLine}
                          </p>
                        ) : (
                          <div className="flex items-baseline gap-2 mb-2">
                            <span className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
                              {plan.price}
                            </span>
                            <span className="text-sm font-medium text-gray-600 dark:text-slate-400">
                              {plan.priceSuffix}
                            </span>
                          </div>
                        )}
                        {plan.trialLabel &&
                          plan.priceId &&
                          !plan.comingSoon &&
                          !(hasActiveSub && user) && (
                            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 mb-1">
                              {plan.trialLabel}
                            </p>
                          )}
                        <CardDescription className="text-gray-600 dark:text-blue-100/80 text-sm mt-2">
                          {plan.description}
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="flex-1 border-t border-gray-200 dark:border-white/10 pt-4 pb-4">
                        <ul className="space-y-2 text-sm">
                          {plan.everythingInStandardPlus ? (
                            <li className="text-gray-800 dark:text-white/95 font-semibold">
                              Everything in Standard, plus:
                            </li>
                          ) : null}
                          {plan.features.map((feature, idx) => (
                            <li
                              key={idx}
                              className="flex items-start gap-2.5"
                            >
                              <Check
                                className={`mt-0.5 h-4 w-4 shrink-0 ${
                                  plan.color === 'blue'
                                    ? 'text-blue-600 dark:text-blue-400'
                                    : plan.color === 'purple'
                                    ? 'text-purple-600 dark:text-purple-400'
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
                        {isCurrent ? (
                            <Button
                            asChild
                            className="w-full rounded-xl text-sm font-semibold h-10 bg-blue-600 hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-700 text-white border-0 shadow-lg"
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
                            className="w-full rounded-xl text-sm font-semibold h-10 bg-gray-100 dark:bg-white/5 text-gray-400 dark:text-white/50 border border-gray-300 dark:border-white/10 cursor-not-allowed"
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
                              !plan.priceId ||
                              purchasingPlan === plan.name
                            }
                            className={`w-full rounded-xl text-sm font-semibold h-10 ${
                              isHighlighted || plan.color === 'purple'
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
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                className="mx-auto mt-12 max-w-3xl space-y-6 text-left"
              >
                <p className="text-center text-sm text-muted-foreground">{VESSEL_MULTI_VESSEL_NOTE}</p>
                <p className="text-center text-sm text-emerald-700 dark:text-emerald-200">
                  {VESSEL_PLUS_TRIAL_INCLUSION_NOTE}
                </p>
                <ul className="rounded-xl border border-border dark:border-white/15 bg-white/5 p-6 space-y-2 text-sm text-muted-foreground">
                  {VESSEL_TRIAL_TERMS.map((term) => (
                    <li key={term} className="flex gap-2">
                      <Check className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
                      <span>{term}</span>
                    </li>
                  ))}
                </ul>
              </motion.div>
            ) : null}

            {/* Additional CTA Section - only show for crew accounts */}
            {!isVesselAccount && !showVesselPlans && (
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
                <p className="text-muted-foreground font-medium">
                  <span className="text-foreground font-bold">
                    Cancel anytime
                  </span>{' '}
                  - Flexible billing
                </p>
              </div>
            </motion.div>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

export default function OffersPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen flex-col bg-background">
          <Header />
          <main className="flex flex-1 items-center justify-center">
            <Loader2 className="h-12 w-12 animate-spin text-primary" />
          </main>
          <Footer />
        </div>
      }
    >
      <OffersPageInner />
    </Suspense>
  );
}
