'use client';

import { useState, useEffect, useMemo } from 'react';
import { supabase } from "@/lib/supabaseClient"; // adjust path to wherever you exported createClient(...)
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  Check,
  Star,
  Shield,
  TrendingUp,
  Loader2,
  AlertTriangle,
  Download,
  FileText,
  Anchor,
  Link2,
  UserCog,
  Mail,
  User as UserIcon,
  CreditCard,
  PauseCircle,
  Users,
  ChevronDown,
  Clock,
} from 'lucide-react';
import { useUser, useSupabase } from '@/supabase';
import { useDoc } from '@/supabase/database';
import {
  canonicalizeVesselTier,
  hasActiveSubscription,
  isPersonalPlanPausedForVessel,
} from '@/supabase/database/subscription-helpers';
import { crewVesselBoostLabel } from '@/lib/crew-vessel-feature-boost';
import { useCrewVesselFeatureBoost } from '@/contexts/crew-vessel-feature-boost-context';
import { useToast } from '@/hooks/use-toast';
import type { UserProfile } from '@/lib/types';
import { format } from 'date-fns';
import { UpcomingInvoiceRow } from '@/components/dashboard/vessel-invoice-preview';
import { distinctCrew, nextSeatAnniversary } from '@/lib/vessel-seat-period';
import { createCheckoutSession } from '@/app/actions';
import { CREW_TRIAL_DISPLAY_LABEL } from '@/lib/stripe-checkout-trials';
import { cn } from '@/lib/utils';
import { track } from '@/lib/analytics';
import { SeaJourneyPlusIcon } from '@/components/icons/seajourney-plus-icon';
import { SeaJourneyStandardIcon } from '@/components/icons/seajourney-standard-icon';
import { SeaJourneyCrewFreeIcon } from '@/components/icons/seajourney-crew-free-icon';
import { PlanCardLogo } from '@/components/icons/plan-card-logo';
import { CrewFreeStoreLinks } from '@/components/crew-free-store-links';
import {
  formatSubscriptionTierLabel,
  resolveDisplayedSubscriptionTier,
} from '@/lib/subscription-tier-labels';
import {
  catalogMonthlyPriceLabel,
  overlayCatalogAndStripePrice,
} from '@/lib/subscription-tier-pricing';
import { CREW_FREE_PLAN } from '@/lib/crew-plans';
import {
  VESSEL_PLAN_CARDS,
  vesselCheckoutFieldsFromCard,
  vesselMonthlyBreakdown,
  saleTierForVesselPricing,
} from '@/lib/vessel-plans';
import {
  DashboardHeader,
  DashboardPanel,
} from '@/components/dashboard/dashboard-home-ui';
import { Pill, studioTable } from '@/components/admin/ais-monitor/studio';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface Plan {
  name: string;
  price: string;
  priceSuffix: string;
  priceLine?: string;
  description: string;
  features: string[];
  icon: typeof SeaJourneyPlusIcon | typeof SeaJourneyStandardIcon | typeof SeaJourneyCrewFreeIcon;
  color: 'blue' | 'purple' | 'orange' | 'green';
  highlighted?: boolean;
  priceId?: string;
  comingSoon?: boolean;
  availableDate?: string;
  trialLabel?: string;
  catalogKey?: string;
  everythingInStandardPlus?: boolean;
  cta?: string;
}

// Minimal shape of Stripe price coming from /api/billing
interface StripePrice {
  id: string;
  unit_amount: number | null;
  recurring?: {
    interval: string;
  } | null;
  metadata?: {
    tier?: string;
    [key: string]: any;
  } | null;
  nickname?: string | null;
  [key: string]: any;
}

// Minimal shape of Stripe subscription coming from /api/billing
interface StripeSubscription {
  id: string;
  status: string;
  cancel_at_period_end?: boolean | null;
  current_period_end?: number | null; // unix timestamp (seconds)
  [key: string]: any;
}

interface StripeSubscriptionData {
  subscription: StripeSubscription | null;
  [key: string]: any;
}

// Crew plan templates - for individual crew members
const crewPlanTemplates: Omit<Plan, 'priceId'>[] = [
  {
    name: CREW_FREE_PLAN.name,
    catalogKey: CREW_FREE_PLAN.catalogKey,
    price: CREW_FREE_PLAN.price,
    priceSuffix: CREW_FREE_PLAN.priceSuffix,
    description: CREW_FREE_PLAN.description,
    features: [...CREW_FREE_PLAN.features],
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
    icon: isPlus ? SeaJourneyPlusIcon : SeaJourneyStandardIcon,
    color: isPlus ? 'purple' : 'blue',
  };
});

function tierMark(tier: string) {
  const saleTier = saleTierForVesselPricing(tier);
  if (saleTier === 'vessel_standard' || tier === 'standard') return SeaJourneyStandardIcon;
  if (saleTier === 'vessel_plus' || ['premium', 'professional', 'pro'].includes(tier)) {
    return SeaJourneyPlusIcon;
  }
  return SeaJourneyCrewFreeIcon;
}

function PlanLogo({ icon: Icon }: Pick<Plan, 'icon'>) {
  return (
    <PlanCardLogo
      icon={Icon}
      tone={
        Icon === SeaJourneyPlusIcon
          ? 'plus'
          : Icon === SeaJourneyStandardIcon
            ? 'standard'
            : 'free'
      }
      className={cn(
        'size-[50px] rounded-xl',
        Icon === SeaJourneyCrewFreeIcon ? 'dark:bg-slate-800' : undefined,
      )}
      iconClassName="size-8"
    />
  );
}

export default function ManageSubscriptionPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isChangingPlan, setIsChangingPlan] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [comparePlans, setComparePlans] = useState(false);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [stripeSubscription, setStripeSubscription] =
    useState<StripeSubscriptionData | null>(null);
  /** Tier from Stripe price metadata (matches Stripe Dashboard); synced to profile when billing loads with auth. */
  const [stripeTierLive, setStripeTierLive] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<Array<{
    id: string;
    number: string | null;
    amount: number;
    currency: string;
    status: string;
    date: number;
    periodStart: number | null;
    periodEnd: number | null;
    hostedInvoiceUrl: string | null;
    invoicePdf: string | null;
    description: string;
  }>>([]);
  const [invoiceLoadFailed, setInvoiceLoadFailed] = useState(false);
  const [isLoadingInvoices, setIsLoadingInvoices] = useState(false);
  const [vesselSeatSnapshot, setVesselSeatSnapshot] = useState<{
    totalAssigned: number;
    vesselName: string | null;
  } | null>(null);
  const [isLoadingSeats, setIsLoadingSeats] = useState(false);

  const { user } = useUser();
  const { supabase } = useSupabase();
  const router = useRouter();
  const { toast } = useToast();

  const { data: userProfileRaw, isLoading: isProfileLoading } =
    useDoc<UserProfile>('users', user?.id);
  const { boost: vesselBoost, vesselName: boostVesselName } = useCrewVesselFeatureBoost();
  const vesselFeatureBoostLabel = crewVesselBoostLabel(vesselBoost);

  const userProfile = useMemo(() => {
    if (!userProfileRaw) return null;
    return {
      ...userProfileRaw,
      subscriptionTier:
        (userProfileRaw as any).subscription_tier ||
        userProfileRaw.subscriptionTier ||
        'free',
      subscriptionStatus:
        (userProfileRaw as any).subscription_status ||
        userProfileRaw.subscriptionStatus ||
        'inactive',
    } as UserProfile;
  }, [userProfileRaw]);

  // Determine if user is a vessel account - check both camelCase and snake_case
  const userRole = userProfile?.role || (userProfile as any)?.role || null;
  const isVesselAccount = userRole?.toLowerCase() === 'vessel';
  
  // Check if user has crew_limited tier (restricted access - can create new subscription)
  const isCrewLimited = useMemo(() => {
    if (!userProfile || !userProfileRaw) return false;
    const tier = (userProfile as any).subscription_tier || userProfile.subscriptionTier || 'free';
    const role = (userProfile as any).role || userProfile.role || 'crew';

    return (
      role === 'crew' &&
      tier === 'crew_limited' &&
      hasActiveSubscription(userProfileRaw)
    );
  }, [userProfile, userProfileRaw]);

  const pausedPersonalPlan = useMemo(() => {
    if (!userProfileRaw) return null;
    if (!isPersonalPlanPausedForVessel(userProfileRaw)) return null;
    return {
      tier:
        (userProfileRaw as any).personal_plan_paused_tier ||
        (userProfileRaw as any).personalPlanPausedTier ||
        'your plan',
      vesselId:
        (userProfileRaw as any).personal_plan_paused_for_vessel_id ||
        (userProfileRaw as any).personalPlanPausedForVesselId ||
        null,
    };
  }, [userProfileRaw]);

  const [pausedVesselName, setPausedVesselName] = useState<string | null>(null);
  useEffect(() => {
    const vesselId = pausedPersonalPlan?.vesselId;
    if (!vesselId || !supabase) {
      setPausedVesselName(null);
      return;
    }
    let cancelled = false;
    void supabase
      .from('vessels')
      .select('name')
      .eq('id', vesselId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setPausedVesselName((data?.name as string | undefined) || null);
      });
    return () => {
      cancelled = true;
    };
  }, [pausedPersonalPlan?.vesselId, supabase]);

  const [pendingCoverage, setPendingCoverage] = useState<{
    vesselId: string;
    vesselName: string;
  } | null>(null);

  useEffect(() => {
    if (!user?.id || !supabase || isVesselAccount) {
      setPendingCoverage(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      // Backfill: if crew already self-joined a Pro/Fleet vessel, open the
      // coverage request so the vessel inbox gets it even if join happened earlier.
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (token) {
          const { data: activeAssignments } = await supabase
            .from('vessel_assignments')
            .select('vessel_id')
            .eq('user_id', user.id)
            .is('end_date', null);
          for (const row of activeAssignments || []) {
            if (!row.vessel_id) continue;
            await fetch('/api/vessel-plan-coverage', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ vesselId: row.vessel_id }),
            });
          }
          await fetch('/api/crew/reconcile-vessel-plan', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ userId: user.id }),
          });
          router.refresh();
        }
      } catch (err) {
        console.error('[subscription] coverage backfill failed', err);
      }

      if (cancelled) return;

      const { data } = await supabase
        .from('vessel_plan_coverage_requests')
        .select('vessel_id, vessel_name, status')
        .eq('crew_user_id', user.id)
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      if (data?.vessel_id) {
        setPendingCoverage({
          vesselId: data.vessel_id as string,
          vesselName: (data.vessel_name as string) || 'a vessel',
        });
      } else {
        setPendingCoverage(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, supabase, isVesselAccount, router]);

  /** Vessel-paid billing is active only after plan coverage is approved. */
  const vesselManagedBilling =
    (Boolean(pausedPersonalPlan) || isCrewLimited) && !pendingCoverage;

  // Vessel-linked secondary accounts (Captain / Officer / Engineer / Manager
  // owned by a vessel on the Pro/Fleet plan). These accounts don't have their
  // own Stripe subscription — the vessel pays for them — so we show a
  // simplified "managed by your vessel" view instead of the plan picker.
  const isVesselLinked = useMemo(() => {
    if (!userProfile || !userProfileRaw) return false;
    const tier = ((userProfile as any).subscription_tier || userProfile.subscriptionTier || 'free').toString().toLowerCase();
    return tier === 'vessel_linked' && hasActiveSubscription(userProfileRaw);
  }, [userProfile, userProfileRaw]);

  /** Parent-vessel info shown to a vessel_linked user (vessel name, plan, manager contact). */
  type LinkedVesselInfo = {
    vesselId: string;
    vesselName: string;
    vesselType: string | null;
    /** Role label shown on this linked account, e.g. "Captain", "Officer". */
    linkedRoleLabel: string;
    /** Plan held by the vessel manager — typically vessel_pro / vessel_fleet. */
    managerTier: string | null;
    /** Display name of the vessel manager (best-effort). */
    managerName: string | null;
    /** Contact email of the vessel manager. */
    managerEmail: string | null;
  };
  const [linkedVesselInfo, setLinkedVesselInfo] = useState<LinkedVesselInfo | null>(null);
  const [isLoadingLinkedInfo, setIsLoadingLinkedInfo] = useState(false);

  useEffect(() => {
    if (!isVesselLinked || !userProfileRaw) {
      setLinkedVesselInfo(null);
      return;
    }
    const managedVesselId =
      (userProfileRaw as any).managed_by_vessel_id ||
      (userProfileRaw as any).active_vessel_id ||
      null;
    if (!managedVesselId) {
      setLinkedVesselInfo(null);
      return;
    }
    let cancelled = false;
    const linkedRoleLabel =
      ((userProfileRaw as any).position as string | null) || 'Linked account';
    setIsLoadingLinkedInfo(true);
    void (async () => {
      try {
        const { data: vesselRow } = await supabase
          .from('vessels')
          .select('id, name, type, vessel_manager_id')
          .eq('id', managedVesselId)
          .maybeSingle();
        if (cancelled) return;
        const managerId = (vesselRow as any)?.vessel_manager_id || null;
        let managerName: string | null = null;
        let managerEmail: string | null = null;
        let managerTier: string | null = null;
        if (managerId) {
          const { data: managerRow } = await supabase
            .from('users')
            .select('first_name, last_name, email, subscription_tier')
            .eq('id', managerId)
            .maybeSingle();
          if (!cancelled && managerRow) {
            const first = (managerRow as any).first_name || '';
            const last = (managerRow as any).last_name || '';
            managerName = `${first} ${last}`.trim() || null;
            managerEmail = (managerRow as any).email || null;
            managerTier = (managerRow as any).subscription_tier || null;
          }
        }
        if (cancelled) return;
        setLinkedVesselInfo({
          vesselId: managedVesselId,
          vesselName: (vesselRow as any)?.name || 'Your vessel',
          vesselType: (vesselRow as any)?.type || null,
          linkedRoleLabel,
          managerTier,
          managerName,
          managerEmail,
        });
      } catch (err) {
        if (cancelled) return;
        console.error('[SUBSCRIPTION PAGE] Failed to load linked vessel info:', err);
        setLinkedVesselInfo({
          vesselId: managedVesselId,
          vesselName: 'Your vessel',
          vesselType: null,
          linkedRoleLabel,
          managerTier: null,
          managerName: null,
          managerEmail: null,
        });
      } finally {
        if (!cancelled) setIsLoadingLinkedInfo(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isVesselLinked, userProfileRaw]);
  
  const selectedPlanTemplates = isVesselAccount ? vesselPlanTemplates : crewPlanTemplates;

  // Format subscription tier for display
  const formatTierName = formatSubscriptionTierLabel;

  const profileTierRaw = userProfile
    ? (userProfile as any).subscription_tier ||
      (userProfile as any).subscriptionTier ||
      'free'
    : 'free';

  const displayedTierSlug = resolveDisplayedSubscriptionTier({
    profileTier: profileTierRaw,
    stripeTierLive,
    userProfile: userProfileRaw ?? userProfile,
  });

  /** Prefer DB tier for demo/manual accounts; otherwise Stripe when linked. */
  const displayedPlanName = formatSubscriptionTierLabel(displayedTierSlug);

  const vesselPayBreakdown = useMemo(() => {
    if (!isVesselAccount || !vesselSeatSnapshot) return null;
    return vesselMonthlyBreakdown(
      canonicalizeVesselTier(displayedTierSlug || userProfile?.subscriptionTier),
      vesselSeatSnapshot.totalAssigned,
    );
  }, [
    isVesselAccount,
    vesselSeatSnapshot,
    displayedTierSlug,
    userProfile?.subscriptionTier,
  ]);

  // Check if a plan is the current active plan
  const isCurrentPlan = (planName: string) => {
    if (!userProfile) return false;
    const userTier = displayedTierSlug;
    if (planName === 'Crew Free') {
      return userTier === 'free' || userTier === 'crew_limited';
    }
    const normalizedUserTier = formatSubscriptionTierLabel(userTier).toLowerCase();
    const normalizedPlanName = planName.toLowerCase();
    return (
      normalizedUserTier === normalizedPlanName ||
      normalizedUserTier.includes(normalizedPlanName) ||
      normalizedPlanName.includes(normalizedUserTier)
    );
  };

  // Occupied crew seats for vessel accounts
  useEffect(() => {
    if (!isVesselAccount || !user?.id || !supabase) {
      setVesselSeatSnapshot(null);
      return;
    }

    let cancelled = false;
    setIsLoadingSeats(true);

    void (async () => {
      try {
        let vesselId =
          (userProfileRaw as { active_vessel_id?: string } | null)?.active_vessel_id ?? null;
        let vesselName: string | null = null;

        if (!vesselId) {
          const { data: managed } = await supabase
            .from('vessels')
            .select('id, name')
            .eq('vessel_manager_id', user.id)
            .order('name', { ascending: true })
            .limit(1)
            .maybeSingle();
          vesselId = (managed?.id as string | undefined) ?? null;
          vesselName = (managed?.name as string | undefined) ?? null;
        } else {
          const { data: v } = await supabase
            .from('vessels')
            .select('name')
            .eq('id', vesselId)
            .maybeSingle();
          vesselName = (v?.name as string | undefined) ?? null;
        }

        if (!vesselId) {
          if (!cancelled) setVesselSeatSnapshot({ totalAssigned: 0, vesselName: null });
          return;
        }

        const { data: assignments } = await supabase
          .from('vessel_assignments')
          .select('id, user_id, seat_billing_approved')
          .eq('vessel_id', vesselId)
          .is('end_date', null);

        const rows = assignments || [];
        const userIds = [...new Set(rows.map((r) => r.user_id as string))];
        let vesselRoleIds = new Set<string>();
        if (userIds.length > 0) {
          const { data: users } = await supabase
            .from('users')
            .select('id, role')
            .in('id', userIds);
          vesselRoleIds = new Set(
            (users || [])
              .filter((u) => (u.role as string)?.toLowerCase() === 'vessel')
              .map((u) => u.id as string),
          );
        }

        vesselRoleIds.add(user.id);
        const crewRows = distinctCrew(rows, vesselRoleIds);
        const billedSeats = crewRows.filter((r) => r.seat_billing_approved).length;

        if (!cancelled) {
          setVesselSeatSnapshot({
            totalAssigned: billedSeats,
            vesselName,
          });
        }
      } catch (e) {
        console.error('[SUBSCRIPTION PAGE] seat snapshot failed', e);
        if (!cancelled) setVesselSeatSnapshot(null);
      } finally {
        if (!cancelled) setIsLoadingSeats(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isVesselAccount, user?.id, supabase, userProfileRaw]);

  // Fetch invoices for vessel accounts
  useEffect(() => {
    const controller = new AbortController();
    setInvoices([]);
    setInvoiceLoadFailed(false);
    const fetchInvoices = async () => {
      if (!isVesselAccount || !user?.id) {
        setInvoices([]);
        return;
      }

      setIsLoadingInvoices(true);
      try {
        // Get auth token
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) {
          throw new Error('No active session');
        }

        const response = await fetch('/api/billing/invoices', {
          signal: controller.signal,
          headers: {
            'Authorization': `Bearer ${session.access_token}`,
          },
        });

        if (!response.ok) {
          throw new Error('Failed to fetch invoices');
        }

        const { invoices: fetchedInvoices } = await response.json();
        if (controller.signal.aborted) return;
        setInvoices(fetchedInvoices || []);
      } catch (error) {
        if (controller.signal.aborted) return;
        setInvoiceLoadFailed(true);
        console.error('[SUBSCRIPTION PAGE] Error fetching invoices:', error);
        toast({
          title: 'Error',
          description: 'Failed to load invoices. Please try again later.',
          variant: 'destructive',
        });
      } finally {
        if (!controller.signal.aborted) setIsLoadingInvoices(false);
      }
    };

    fetchInvoices();
    return () => controller.abort();
  }, [isVesselAccount, user?.id, supabase, toast, stripeSubscription?.subscription?.id]);

  // Fetch subscription data and plans via API
  useEffect(() => {
    const fetchData = async () => {
      if (!user?.email) return;

      // Wait for user profile to load before determining vessel account status
      if (isProfileLoading || !userProfile) {
        return;
      }

      try {
        setIsLoading(true);

        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        const billingHeaders: HeadersInit = {};
        if (token) {
          billingHeaders.Authorization = `Bearer ${token}`;
        }

        const res = await fetch(
          `/api/billing?email=${encodeURIComponent(user.email)}&isVesselAccount=${isVesselAccount}`,
          { headers: billingHeaders },
        );

        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(
            body.error || 'Failed to load subscription information.',
          );
        }

        const {
          subscriptionData,
          stripePrices,
          stripeTierLive: tierFromStripe,
        }: {
          subscriptionData: StripeSubscriptionData | null;
          stripePrices: StripePrice[];
          stripeTierLive?: string | null;
        } = await res.json();

        setStripeTierLive(
          typeof tierFromStripe === 'string' ? tierFromStripe : null,
        );

        setStripeSubscription(subscriptionData || null);

        const mappedPlans: Plan[] = selectedPlanTemplates.map((template) =>
          overlayCatalogAndStripePrice(template, stripePrices),
        );

        setPlans(mappedPlans);
      } catch (error: any) {
        console.error('[SUBSCRIPTION PAGE] Failed to fetch subscription data:', error?.message || error);
        
        const errorMessage = error?.message || 'Failed to load subscription information.';
        const isProductIdError = errorMessage.includes('product ID') || errorMessage.includes('not configured');
        
        toast({
          title: 'Error',
          description: isProductIdError
            ? `${errorMessage} Please check your environment variables.`
            : `${errorMessage} Please try again.`,
          variant: 'destructive',
        });
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [user?.email, toast, isVesselAccount, isProfileLoading, userProfile, supabase]);

  const handleChangePlan = async (plan: Plan) => {
    track('subscription_upgrade_tapped', { plan: plan.name, source: 'subscription' });
    if (!plan.priceId) {
      toast({
        title: 'Error',
        description: 'Plan price information is missing. Please try again later.',
        variant: 'destructive',
      });
      return;
    }

    if (plan.comingSoon) {
      toast({
        title: 'Coming Soon',
        description: `This plan will be available in ${
          plan.availableDate || '2026'
        }.`,
      });
      return;
    }

    // Crew on a vessel Professional/Fleet assignment use the vessel plan;
    // their personal Stripe subscription stays paused until they leave.
    if (vesselManagedBilling) {
      toast({
        title: 'Personal plan paused',
        description:
          'Your personal plan is paused while you use vessel coverage. When you are signed off, your own plan resumes on your next billing cycle.',
        variant: 'destructive',
      });
      return;
    }

    // For crew_limited users, always allow creating a new subscription
    // (they may not have a Stripe subscription, or may have one that can't be changed)
    if (isCrewLimited) {
      if (!user?.id || !user?.email) {
        toast({
          title: 'Error',
          description: 'You must be logged in to subscribe to a plan.',
          variant: 'destructive',
        });
        return;
      }

      setIsChangingPlan(plan.name);

      try {
        const { sessionId, url } = await createCheckoutSession(
          plan.priceId,
          user.id,
          user.email,
        );

        if (url) {
          router.push(url);
        } else {
          throw new Error('Could not create a checkout session.');
        }
      } catch (error: any) {
        console.error('Failed to create subscription:', error);
        toast({
          title: 'Subscription Failed',
          description:
            error.message ||
            'Failed to create subscription. Please try again.',
          variant: 'destructive',
        });
        setIsChangingPlan(null);
      }
      return;
    }

    // Vessel converting from DB trial (or no Stripe sub yet): checkout with base + seats
    if (!stripeSubscription?.subscription && isVesselAccount && user?.id && user?.email) {
      setIsChangingPlan(plan.name);
      try {
        const vesselId =
          (userProfileRaw as { active_vessel_id?: string } | null)?.active_vessel_id ?? null;
        const { url } = await createCheckoutSession(plan.priceId, user.id, user.email, {
          vesselId,
          skipTrial: true,
        });
        if (url) {
          router.push(url);
        } else {
          throw new Error('Could not create a checkout session.');
        }
      } catch (error: any) {
        console.error('Failed to create vessel subscription:', error);
        toast({
          title: 'Subscription Failed',
          description:
            error.message ||
            'Failed to create subscription. Please try again.',
          variant: 'destructive',
        });
        setIsChangingPlan(null);
      }
      return;
    }

    // For users with existing subscriptions, change the plan
    if (!stripeSubscription?.subscription) {
      toast({
        title: 'Error',
        description: 'Unable to change plan. Please try again later.',
        variant: 'destructive',
      });
      return;
    }

    setIsChangingPlan(plan.name);

    try {
      const res = await fetch('/api/billing/change-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscriptionId: stripeSubscription.subscription.id,
          priceId: plan.priceId,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          body.error || 'Failed to change subscription plan.',
        );
      }

      const json = await res.json();

      if (json.mode === 'downgrade_scheduled') {
        toast({
          title: 'Downgrade scheduled',
          description: `Your plan will change on ${new Date(json.effectiveAt * 1000).toLocaleDateString()}.`,
        });
      } else {
        toast({
          title: 'Subscription updated',
          description: 'Your plan has been updated.',
        });
      }
      
      // Refresh subscription data (auth header syncs profile tier/period from Stripe)
      if (user?.email) {
        const { data: s } = await supabase.auth.getSession();
        const h: HeadersInit = {};
        if (s.session?.access_token) {
          h.Authorization = `Bearer ${s.session.access_token}`;
        }
        const refreshed = await fetch(
          `/api/billing?email=${encodeURIComponent(user.email)}&isVesselAccount=${isVesselAccount}`,
          { headers: h },
        );
        if (refreshed.ok) {
          const body = await refreshed.json();
          setStripeSubscription(body.subscriptionData || null);
          setStripeTierLive(
            typeof body.stripeTierLive === 'string' ? body.stripeTierLive : null,
          );
        }
      }

      // Refresh page after a short delay
      setTimeout(() => {
        router.refresh();
      }, 1000);
    } catch (error: any) {
      console.error('Failed to change plan:', error);
      toast({
        title: 'Change Failed',
        description:
          error.message ||
          'Failed to change subscription plan. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsChangingPlan(null);
    }
  };

  const handleCancelSubscription = async () => {
    if (!stripeSubscription?.subscription) {
      toast({
        title: 'Error',
        description: 'Unable to cancel subscription. Please contact support.',
        variant: 'destructive',
      });
      return;
    }

    setIsCancelling(true);

    try {
      const res = await fetch('/api/billing/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscriptionId: stripeSubscription.subscription.id,
          // You can also pass `cancelAtPeriodEnd: false` if your API expects it
          cancelAtPeriodEnd: false,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to cancel subscription.');
      }

      toast({
        title: 'Subscription Cancelled',
        description:
          'Your subscription has been cancelled. You will retain access until the end of your billing period.',
      });

      // Refresh subscription data (auth header syncs profile tier/period from Stripe)
      if (user?.email) {
        const { data: s } = await supabase.auth.getSession();
        const h: HeadersInit = {};
        if (s.session?.access_token) {
          h.Authorization = `Bearer ${s.session.access_token}`;
        }
        const refreshed = await fetch(
          `/api/billing?email=${encodeURIComponent(user.email)}&isVesselAccount=${isVesselAccount}`,
          { headers: h },
        );
        if (refreshed.ok) {
          const body = await refreshed.json();
          setStripeSubscription(body.subscriptionData || null);
          setStripeTierLive(
            typeof body.stripeTierLive === 'string' ? body.stripeTierLive : null,
          );
        }
      }

      router.refresh();
    } catch (error: any) {
      console.error('Failed to cancel subscription:', error);
      toast({
        title: 'Cancellation Failed',
        description:
          error.message ||
          'Failed to cancel subscription. Please contact support.',
        variant: 'destructive',
      });
    } finally {
      setIsCancelling(false);
      setShowCancelDialog(false);
    }
  };

  const handleResumeSubscription = async () => {
    const sub = stripeSubscription?.subscription;
    if (!sub) {
      toast({
        title: "Error",
        description: "Unable to load subscription details. Refresh the page or contact support.",
        variant: "destructive",
      });
      return;
    }

    const st = String(sub.status ?? '');
    const canResumeInStripe =
      sub.cancel_at_period_end === true &&
      st !== 'canceled' &&
      st !== 'incomplete_expired' &&
      ['active', 'trialing', 'past_due'].includes(st);

    if (!canResumeInStripe) {
      toast({
        title: "Resume not available",
        description:
          'Stripe only allows “resume” while a subscription is still active but scheduled to cancel. If your plan has already ended, start a new subscription from the Offers page.',
        variant: "destructive",
      });
      return;
    }

    try {
      // ✅ Get access token from Supabase (browser/localStorage)
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
  
      if (sessionErr || !token) {
        throw new Error("You are not logged in. Please sign in again.");
      }
  
      const res = await fetch("/api/billing/resume", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        // ✅ No need to send subscriptionId anymore (server should look it up from DB)
        body: JSON.stringify({}),
      });
  
      const body = await res.json().catch(() => ({}));
  
      if (!res.ok) {
        throw new Error(body.error || "Failed to resume subscription.");
      }
  
      toast({
        title: "Subscription Resumed",
        description: "Your subscription has been resumed.",
      });
  
      // Refresh subscription data (auth header syncs profile tier/period from Stripe)
      if (user?.email) {
        const h: HeadersInit = {
          Authorization: `Bearer ${token}`,
        };
        const refreshed = await fetch(
          `/api/billing?email=${encodeURIComponent(user.email)}&isVesselAccount=${isVesselAccount}`,
          { headers: h },
        );
        if (refreshed.ok) {
          const body = await refreshed.json();
          setStripeSubscription(body.subscriptionData || null);
          setStripeTierLive(
            typeof body.stripeTierLive === 'string' ? body.stripeTierLive : null,
          );
        }
      }
  
      router.refresh();
    } catch (error: any) {
      console.error("Failed to resume subscription:", error);
      toast({
        title: "Resume Failed",
        description: error?.message || "Failed to resume subscription. Please contact support.",
        variant: "destructive",
      });
    }
  };
  

  if (isLoading || isProfileLoading) {
    return (
      <div className="flex flex-col items-center justify-center gap-6 py-24">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const subscription = stripeSubscription?.subscription || null;
  const subStatus = String(subscription?.status ?? '');
  const isFullyCanceled =
    subStatus === 'canceled' || subStatus === 'incomplete_expired';
  /** Still active in Stripe but will cancel at period end — only case where Resume works */
  const isScheduledToCancelAtPeriodEnd =
    Boolean(subscription?.cancel_at_period_end) &&
    !isFullyCanceled &&
    ['active', 'trialing', 'past_due'].includes(subStatus);
  /** UI: subscription is “cancelled” in a broad sense (scheduled or already ended) */
  const isCancelled = isScheduledToCancelAtPeriodEnd || isFullyCanceled;
  const currentPeriodEnd = subscription?.current_period_end
    ? new Date(subscription.current_period_end * 1000)
    : null;

  const annualBase = isVesselAccount && subscription?.items?.data?.some(
    (item: {price?: {recurring?: {interval?: string}}}) => item.price?.recurring?.interval === 'year',
  );
  const seatDate = annualBase
    ? stripeSubscription?.seatPeriodEnd ?? (subscription?.billing_cycle_anchor
        ? nextSeatAnniversary(subscription.billing_cycle_anchor, Date.now() / 1000) : null)
    : subscription?.current_period_end;
  const seatRenewal = seatDate ? format(new Date(seatDate * 1000), 'd MMM yyyy') : 'the next seat renewal';
  const showPlans = comparePlans || isFullyCanceled || (!subscription && !vesselManagedBilling);
  const upcoming = vesselPayBreakdown && !isCancelled && subscription ? {
    label: annualBase ? 'Estimated monthly seat fees' : 'Estimated next payment',
    total: annualBase ? vesselPayBreakdown.seatsGbp : vesselPayBreakdown.totalGbp,
    detail: [
      ...(!annualBase ? [`£${vesselPayBreakdown.baseGbp.toFixed(2)} base`] : []),
      `${vesselPayBreakdown.seatCount} crew ${vesselPayBreakdown.seatCount === 1 ? 'seat' : 'seats'} × £${vesselPayBreakdown.seatUnitGbp.toFixed(2)}`,
    ].join(' + '),
  } : null;
  const matchedPlan = plans.find((p) => isCurrentPlan(p.name));
  const statusLabel = vesselManagedBilling
    ? 'Paused on vessel'
    : pendingCoverage
      ? 'Awaiting vessel approval'
    : isFullyCanceled
      ? 'Canceled'
      : isScheduledToCancelAtPeriodEnd
        ? 'Cancelling'
        : isCrewLimited
          ? 'Vessel-managed'
          : subscription
            ? subscription.status.charAt(0).toUpperCase() + subscription.status.slice(1)
            : hasActiveSubscription(userProfileRaw)
              ? 'Active'
              : 'Inactive';

  const statusTone = vesselManagedBilling
    ? 'sky'
    : pendingCoverage
      ? 'amber'
    : isFullyCanceled
      ? 'destructive'
      : isScheduledToCancelAtPeriodEnd
        ? 'amber'
        : subStatus === 'past_due'
          ? 'amber'
          : 'emerald';

  const statusPillTone =
    statusTone === 'sky'
      ? 'sky'
      : statusTone === 'amber'
        ? 'amber'
        : statusTone === 'destructive'
          ? 'destructive'
          : 'emerald';

  const displayedPlanTitle = vesselManagedBilling
    ? 'Crew Limited'
    : displayedPlanName === 'Free'
      ? isCrewLimited && !pendingCoverage
        ? 'Crew Limited'
        : 'Free'
      : displayedPlanName.startsWith('Crew') || displayedPlanName.startsWith('Vessel')
        ? displayedPlanName
        : isVesselAccount
          ? `Vessel ${displayedPlanName}`
          : `Crew ${displayedPlanName}`;

  // Vessel-linked secondary account — they don't have their own subscription;
  // the vessel pays. Show a simplified "managed by your vessel" view with
  // the parent vessel's name, the user's role on the vessel, and the
  // vessel manager's contact info.
  if (isVesselLinked) {
    const vesselName = linkedVesselInfo?.vesselName || 'Your vessel';
    const vesselType = linkedVesselInfo?.vesselType || null;
    const linkedRoleLabel = linkedVesselInfo?.linkedRoleLabel || 'Linked account';
    const managerTier = (linkedVesselInfo?.managerTier || '').toLowerCase();
    const managerPlanLabel = managerTier
      ? managerTier
          .replace(/^vessel_/, 'Vessel ')
          .replace(/\b\w/g, (c) => c.toUpperCase())
      : 'Vessel plan';
    const managerName = linkedVesselInfo?.managerName || null;
    const managerEmail = linkedVesselInfo?.managerEmail || null;
    // Build a friendly "you" label for the link diagram (first name → email → "Your account").
    const ownFirstName =
      ((userProfileRaw as any)?.first_name as string | undefined) ||
      (userProfile?.firstName as string | undefined) ||
      null;
    const ownEmail = (user?.email as string | undefined) || null;
    const youLabel = ownFirstName || ownEmail || 'Your account';
    return (
      <div className="flex flex-col gap-6 pb-8">
        <DashboardHeader
          icon={CreditCard}
          breadcrumb="Subscription"
          title="Subscription"
          description="This is a vessel-linked account — billing is handled by the vessel."
        />

        <DashboardPanel
          title="Vessel-linked account"
          description="Linked to a vessel plan — billing and access are managed by the vessel."
        >
          <div className="space-y-4">
            <div className="flex items-stretch gap-2 sm:gap-3">
              <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-md border border-border bg-muted/40 p-3 text-center">
                <div className="flex h-8 w-8 flex-none items-center justify-center rounded-md border border-border bg-background text-foreground">
                  <UserIcon className="h-3.5 w-3.5" />
                </div>
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  You
                </div>
                <div
                  className="w-full truncate text-sm font-medium text-foreground"
                  title={youLabel}
                >
                  {youLabel}
                </div>
                <Pill tone="muted">{linkedRoleLabel}</Pill>
              </div>

              <div className="flex flex-col items-center justify-center px-0.5">
                <div className="h-px w-5 bg-border sm:w-8" aria-hidden />
                <div className="my-1 flex h-6 w-6 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground">
                  <Link2 className="h-3 w-3" />
                </div>
                <div className="h-px w-5 bg-border sm:w-8" aria-hidden />
              </div>

              <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-md border border-border bg-muted/40 p-3 text-center">
                <PlanLogo icon={tierMark(managerTier)} />
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Vessel
                </div>
                {isLoadingLinkedInfo && !linkedVesselInfo ? (
                  <>
                    <div className="h-4 w-24 animate-pulse rounded bg-muted" />
                    <div className="h-3 w-16 animate-pulse rounded bg-muted" />
                  </>
                ) : (
                  <>
                    <div
                      className="w-full truncate text-sm font-medium text-foreground"
                      title={vesselName}
                    >
                      {vesselName}
                    </div>
                    <Pill tone="sky">{managerPlanLabel}</Pill>
                  </>
                )}
              </div>
            </div>

            <p className="text-center text-xs text-muted-foreground">
              This account is linked to{' '}
              <span className="font-medium text-foreground">{vesselName}</span>
              {vesselType ? (
                <>
                  {' '}
                  <span className="inline-flex items-center gap-1 align-middle">
                    <Anchor className="h-3 w-3" /> {vesselType}
                  </span>
                </>
              ) : null}
              . Access and billing are handled by the vessel.
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-border bg-muted/40 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <UserCog className="h-3 w-3" /> Your role
                </div>
                <div className="mt-1.5">
                  <Pill tone="muted">{linkedRoleLabel}</Pill>
                </div>
              </div>
              <div className="rounded-md border border-border bg-muted/40 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <Shield className="h-3 w-3" /> Paid by
                </div>
                <div className="mt-1 truncate text-sm font-medium text-foreground">
                  {vesselName}
                </div>
                <div className="mt-1">
                  <Pill tone="muted">via {managerPlanLabel}</Pill>
                </div>
              </div>
            </div>

            {(managerName || managerEmail) && (
              <div className="rounded-md border border-border bg-background p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <Mail className="h-3 w-3" /> Vessel manager
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  {managerName && (
                    <span className="text-sm font-medium text-foreground">
                      {managerName}
                    </span>
                  )}
                  {managerEmail && (
                    <a
                      href={`mailto:${managerEmail}`}
                      className="text-sm text-foreground underline-offset-4 hover:underline"
                    >
                      {managerEmail}
                    </a>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Contact the vessel manager to change your access or unlink this account.
                </p>
              </div>
            )}
          </div>
        </DashboardPanel>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 pb-8">
      <DashboardHeader
        icon={CreditCard}
        breadcrumb="Subscription"
        title="Subscription"
      />

      <DashboardPanel title="Current plan">
        <div className="flex flex-col gap-4 sm:flex-row sm:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex items-center gap-3">
              <PlanLogo icon={tierMark(vesselManagedBilling ? "crew_limited" : displayedTierSlug)} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-semibold tracking-tight">{displayedPlanTitle}</h2>
                  <Pill tone={statusPillTone}>{statusLabel}</Pill>
                </div>
                <p className="break-words text-sm text-muted-foreground">
                  {isVesselAccount && vesselSeatSnapshot?.vesselName
                    ? vesselSeatSnapshot.vesselName
                    : user?.email}
                  {subscription && !isCancelled && !vesselManagedBilling && currentPeriodEnd && !upcoming && (
                    <> · {annualBase ? 'Annual base renews' : 'Renews'} {format(currentPeriodEnd, 'd MMM yyyy')}</>
                  )}
                </p>
              </div>
            </div>
            {vesselManagedBilling && isCrewLimited && !pausedPersonalPlan && (
              <p className="max-w-2xl text-sm text-muted-foreground">
                This account is covered by a vessel plan. You can still upgrade to your own personal
                crew subscription below.
              </p>
            )}
            {vesselFeatureBoostLabel && vesselManagedBilling && (
              <p className="max-w-2xl text-sm text-emerald-600">
                {vesselFeatureBoostLabel} active via{' '}
                <span className="font-medium">{boostVesselName || 'your current vessel'}</span>. When
                you leave that assignment, access returns to your personal plan tier.
              </p>
            )}
          </div>
          {isVesselAccount && !isCancelled ? (
            <div className="shrink-0 sm:text-right">
              {isLoadingSeats ? (
                <p className="text-sm text-muted-foreground">Loading crew seats…</p>
              ) : !upcoming && vesselSeatSnapshot ? (
                <p className="text-sm text-muted-foreground">{vesselSeatSnapshot.totalAssigned} crew seats approved</p>
              ) : null}
            </div>
          ) : !isVesselAccount && matchedPlan && !vesselManagedBilling && !isCancelled ? (
            <p className="text-lg font-semibold tabular-nums">
              {matchedPlan.price} <span className="text-sm font-normal text-muted-foreground">{matchedPlan.priceSuffix}</span>
            </p>
          ) : null}
        </div>
        {upcoming && vesselPayBreakdown && !isLoadingSeats && (
          <dl className="mt-5 grid grid-cols-2 gap-y-4 rounded-xl bg-slate-50 py-4 dark:bg-slate-800/60 lg:grid-cols-3">
            <div className="px-4">
              <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <Clock className="size-4" /> Next renewal
              </dt>
              <dd className="mt-2 text-lg font-semibold tracking-tight">
                {currentPeriodEnd ? format(currentPeriodEnd, 'd MMM yyyy') : 'Pending'}
              </dd>
              <dd className="text-xs text-muted-foreground">{annualBase ? 'Annual base plan' : 'Monthly plan'}</dd>
            </div>
            <div className="border-l px-4">
              <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <Users className="size-4" /> Crew seats
              </dt>
              <dd className="mt-2 text-lg font-semibold tabular-nums">{vesselPayBreakdown.seatCount} approved</dd>
              <dd className="text-xs text-muted-foreground">£{vesselPayBreakdown.seatUnitGbp.toFixed(2)} per seat / month</dd>
            </div>
            <div className="col-span-2 border-t px-4 pt-4 lg:col-span-1 lg:border-l lg:border-t-0 lg:pt-0">
              <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <CreditCard className="size-4" /> {upcoming.label}
              </dt>
              <dd className="mt-2 text-lg font-semibold tabular-nums text-sky-700 dark:text-sky-300">£{upcoming.total.toFixed(2)}</dd>
              <dd className="text-xs text-muted-foreground">{upcoming.detail}</dd>
            </div>
          </dl>
        )}
        {upcoming && !isLoadingSeats && (
          <p className="mt-3 text-sm text-muted-foreground">
            {annualBase
              ? `Approved crew seats renew on ${seatRenewal}, separately from the annual base plan.`
              : `Approve current crew on the crew page to add their seats from ${seatRenewal}. Unapproved assigned crew are not billed.`}
          </p>
        )}
        {(subscription || vesselManagedBilling) && !isCancelled && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <Button size="sm" variant="outline" aria-expanded={comparePlans} aria-controls="available-plans"
              onClick={() => setComparePlans(open => !open)}>
              {comparePlans ? 'Hide plans' : vesselManagedBilling ? 'View plans' : 'Change plan'}
              <ChevronDown className={cn('ml-2 h-4 w-4', comparePlans && 'rotate-180')} />
            </Button>
            {subscription && !vesselManagedBilling && (
              <button type="button" onClick={() => setShowCancelDialog(true)}
                className="py-1 text-sm text-muted-foreground hover:text-destructive hover:underline">
                Cancel subscription
              </button>
            )}
          </div>
        )}
      </DashboardPanel>

      {(isScheduledToCancelAtPeriodEnd ||
        isFullyCanceled ||
        vesselManagedBilling ||
        pendingCoverage) && (
        <div className="space-y-3">
          {pendingCoverage && (
            <div className="flex items-start gap-3 rounded-md border border-border bg-muted/30 p-3">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div className="text-sm">
                <p className="font-medium text-foreground">Waiting for vessel approval</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  You asked to use {pendingCoverage.vesselName}&apos;s subscription. Your personal
                  plan stays active until the vessel account approves the request.
                </p>
              </div>
            </div>
          )}

          {vesselManagedBilling && pausedPersonalPlan && (
            <div className="flex items-start gap-3 rounded-md border border-border bg-muted/30 p-3">
              <PauseCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="text-sm">
                <p className="font-medium text-foreground">Personal plan paused</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Your {formatTierName(pausedPersonalPlan.tier)} plan is on hold while you use
                  coverage on {pausedVesselName || 'this vessel'}. You will not be billed for it.
                  When you are signed off, your own plan resumes on your next billing cycle.
                </p>
              </div>
            </div>
          )}

          {isScheduledToCancelAtPeriodEnd && currentPeriodEnd && (
            <div className="flex flex-col gap-3 rounded-md border border-border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div className="text-sm">
                  <p className="font-medium text-foreground">Cancellation scheduled</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    You keep access until {format(currentPeriodEnd, 'd MMM yyyy')}. Resume to keep
                    billing past that date.
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={handleResumeSubscription}
                className="h-8 shrink-0 self-start rounded-md text-xs sm:self-center"
              >
                Resume subscription
              </Button>
            </div>
          )}

          {isFullyCanceled && (
            <div className="flex flex-col gap-3 rounded-md border border-border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm">
                <p className="font-medium text-foreground">Subscription ended</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  There is no active Stripe subscription to resume. Choose a plan below to continue.
                </p>
              </div>
              <Button
                size="sm"
                className="h-8 shrink-0 rounded-md text-xs"
                onClick={() =>
                  document.getElementById('available-plans')?.scrollIntoView({ behavior: 'smooth' })
                }
              >
                View plans
              </Button>
            </div>
          )}
        </div>
      )}

      <div id="available-plans" hidden={!showPlans} className="scroll-mt-24" role="region" aria-label="Available plans">
        {showPlans && (
          <div
            className={cn(
              'grid gap-4 md:grid-cols-2',
              isVesselAccount ? 'mx-auto max-w-4xl lg:grid-cols-2' : 'lg:grid-cols-2',
            )}
          >
            {plans.map((plan) => {
              const isCurrent = isCurrentPlan(plan.name) && !vesselManagedBilling;
              const planLocked = vesselManagedBilling;

              return (
                <div
                  key={plan.name}
                  className={cn(
                    'flex h-full flex-col rounded-md border border-border bg-background transition-colors',
                    isCurrent && 'ring-1 ring-border',
                  )}
                >
                  <div className="space-y-3 border-b border-border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <PlanLogo icon={plan.icon} />
                        <div className="min-w-0">
                          <h3 className="text-sm font-medium leading-tight">{plan.name}</h3>
                          {isVesselAccount ? (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {plan.color === 'purple' ? 'Full vessel suite' : 'Core vessel tools'}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      {plan.priceLine ? (
                        <div className="shrink-0 text-right">
                          <p className="font-mono text-lg font-medium tabular-nums tracking-tight">{plan.price}</p>
                          <p className="text-[11px] text-muted-foreground">{plan.priceSuffix}</p>
                        </div>
                      ) : (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {isCurrent && (
                            <Pill tone="emerald">
                              <Check className="mr-0.5 h-2.5 w-2.5" />
                              Current
                            </Pill>
                          )}
                          {plan.comingSoon && <Pill tone="muted">Coming soon</Pill>}
                          {plan.highlighted && !isVesselAccount && !isCurrent && !plan.comingSoon && (
                            <Pill tone="sky">
                              <Star className="mr-0.5 h-2.5 w-2.5 fill-current" />
                              Popular
                            </Pill>
                          )}
                        </div>
                      )}
                    </div>

                    {plan.priceLine && (isCurrent || plan.comingSoon) ? (
                      <div className="flex flex-wrap gap-1.5">
                        {isCurrent && (
                          <Pill tone="emerald">
                            <Check className="mr-0.5 h-2.5 w-2.5" />
                            Current
                          </Pill>
                        )}
                        {plan.comingSoon && <Pill tone="muted">Coming soon</Pill>}
                      </div>
                    ) : null}

                    <div>
                      {plan.priceLine ? (
                        <p className="text-sm font-medium leading-snug">{plan.priceLine}</p>
                      ) : (
                        <div className="mt-2 flex items-baseline gap-1.5">
                          <span className="font-mono text-2xl font-medium tabular-nums tracking-tight">
                            {plan.price}
                          </span>
                          <span className="text-xs text-muted-foreground">{plan.priceSuffix}</span>
                        </div>
                      )}
                      {plan.trialLabel &&
                        isCrewLimited &&
                        !vesselManagedBilling &&
                        !pendingCoverage &&
                        plan.priceId &&
                        !plan.comingSoon && (
                          <p className="mt-1.5 text-xs font-medium text-emerald-600">
                            {plan.trialLabel}
                          </p>
                        )}
                      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                        {plan.description}
                      </p>
                    </div>
                  </div>

                  <ul className="flex-1 space-y-2 px-4 py-4 text-xs">
                    {plan.everythingInStandardPlus ? (
                      <li className="font-medium text-foreground">Everything in Standard, plus:</li>
                    ) : null}
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="leading-snug text-foreground/90">{feature}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="border-t border-border p-4 pt-2">
                    {plan.catalogKey === 'free' ? (
                      <CrewFreeStoreLinks
                        className="mb-3"
                        noteClassName="text-muted-foreground"
                        buttonClassName="h-8 rounded-md border-border bg-muted/40 text-xs text-foreground hover:bg-muted"
                      />
                    ) : null}
                    {isCurrent ? (
                      <Button disabled className="h-8 w-full rounded-md text-xs">
                        Current plan
                      </Button>
                    ) : plan.comingSoon ? (
                      <Button disabled variant="outline" className="h-8 w-full rounded-md text-xs">
                        Available later {plan.availableDate || '2026'}
                      </Button>
                    ) : planLocked ? (
                      <Button disabled variant="outline" className="h-8 w-full rounded-md text-xs">
                        Unavailable while paused
                      </Button>
                    ) : plan.catalogKey === 'free' ? (
                      <Button disabled variant="outline" className="h-8 w-full rounded-md text-xs">
                        Cancel Paid to return to Free
                      </Button>
                    ) : (
                      <Button
                        onClick={() => handleChangePlan(plan)}
                        disabled={!plan.priceId || isChangingPlan === plan.name}
                        className="h-8 w-full rounded-md text-xs"
                        variant={plan.highlighted ? 'default' : 'outline'}
                      >
                        {isChangingPlan === plan.name ? (
                          <>
                            <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                            Changing…
                          </>
                        ) : (
                          'Switch to this plan'
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {isVesselAccount && (
        <DashboardPanel
          title="Invoices & receipts"
          flush
        >
          <UpcomingInvoiceRow key={user?.id} vessel={vesselSeatSnapshot?.vesselName ?? null} />
          {isLoadingInvoices ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : invoiceLoadFailed ? (
            <p role="alert" className="p-5 text-sm text-muted-foreground">Invoices are unavailable. Refresh this page to try again.</p>
          ) : invoices.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <FileText className="mx-auto mb-2 h-8 w-8 text-muted-foreground/40" />
              <p className="text-sm font-medium text-foreground">No invoices yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Invoices appear here once your vessel subscription has been billed.
              </p>
            </div>
          ) : (
            <div className={studioTable.wrap}>
              <table className="w-full text-sm">
                <thead>
                  <tr className={studioTable.headRow}>
                    <th className={`${studioTable.head} px-4 text-left`}>Invoice #</th>
                    <th className={`${studioTable.head} px-4 text-left`}>Date</th>
                    <th className={`${studioTable.head} px-4 text-left`}>Period</th>
                    <th className={`${studioTable.head} px-4 text-left`}>Amount</th>
                    <th className={`${studioTable.head} px-4 text-left`}>Status</th>
                    <th className={`${studioTable.head} px-4 text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => (
                    <tr key={invoice.id} className={studioTable.row}>
                      <td className={`${studioTable.cell} px-4 font-medium`}>
                        {invoice.number || invoice.id.slice(-8)}
                      </td>
                      <td className={`${studioTable.cell} px-4 text-xs tabular-nums text-muted-foreground`}>
                        {format(new Date(invoice.date), 'd MMM yyyy')}
                      </td>
                      <td className={`${studioTable.cell} px-4 text-xs text-muted-foreground`}>
                        {invoice.periodStart && invoice.periodEnd ? (
                          <>
                            {format(new Date(invoice.periodStart), 'd MMM')} –{' '}
                            {format(new Date(invoice.periodEnd), 'd MMM yyyy')}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={`${studioTable.cell} px-4 font-mono text-xs tabular-nums`}>
                        {new Intl.NumberFormat('en-GB', {
                          style: 'currency',
                          currency: invoice.currency.toUpperCase(),
                        }).format(invoice.amount / 100)}
                      </td>
                      <td className={`${studioTable.cell} px-4`}>
                        <Pill
                          tone={
                            invoice.status === 'paid'
                              ? 'emerald'
                              : invoice.status === 'open'
                                ? 'muted'
                                : 'destructive'
                          }
                          className="capitalize"
                        >
                          {invoice.status}
                        </Pill>
                      </td>
                      <td className={`${studioTable.cell} px-4 text-right`}>
                        {invoice.invoicePdf || invoice.hostedInvoiceUrl ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              const url = invoice.invoicePdf || invoice.hostedInvoiceUrl;
                              if (url) window.open(url, '_blank');
                            }}
                            className="h-8 rounded-md text-xs"
                          >
                            <Download className="mr-1.5 h-3.5 w-3.5" />
                            Download
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DashboardPanel>
      )}

      <AlertDialog open={showCancelDialog} onOpenChange={setShowCancelDialog}>
        <AlertDialogContent className="rounded-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel subscription?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to cancel? You keep access until{' '}
              {currentPeriodEnd
                ? format(currentPeriodEnd, 'd MMM yyyy')
                : 'the end of your billing period'}
              . After that you move to the free plan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-md">Keep subscription</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleCancelSubscription}
              disabled={isCancelling}
              className="rounded-md bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isCancelling ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Cancelling…
                </>
              ) : (
                'Yes, cancel subscription'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
