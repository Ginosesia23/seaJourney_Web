'use client';

import { useEffect, useRef, useMemo, useState, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { useUser, useSupabase } from '@/supabase';
import { useDoc } from '@/supabase/database';
import {
  hasDashboardAccess as checkDashboardAccess,
  isCrewFreeAccount,
  isVesselLinkedAccount,
} from '@/supabase/database/subscription-helpers';
import { isVesselLinkedHrefAllowed } from '@/lib/vessel-linked-features';
import { isCrewRestrictedDashboardHrefAllowed } from '@/lib/feature-flags/crew-restricted-nav';
import { CrewVesselFeatureBoostProvider, useCrewVesselFeatureBoost } from '@/contexts/crew-vessel-feature-boost-context';
import { useFeatureFlags } from '@/hooks/use-feature-flags';
import { Loader2 } from 'lucide-react';
import { ActivityRail } from '@/components/activity-rail/activity-rail';
import { ActivityRailProvider } from '@/components/activity-rail/activity-rail-provider';
import { CalendarColorStyleProvider } from '@/components/calendar-color-style-provider';
import { parseCalendarColorStyle } from '@/lib/calendar-state-colors';
import { AppSidebar } from '@/components/app-sidebar';
import { SiteHeader } from '@/components/site-header';
import {
  SidebarInset,
  SidebarProvider,
} from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';
import { useTheme } from 'next-themes';
import type { UserProfile } from '@/lib/types';

/** Lazy so non-crew dashboard pages don't pay for this bundle until first visit. */
const ManageCrewPage = dynamic(
  () => import('@/components/dashboard/manage-crew-page'),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-[40vh] w-full items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    ),
  },
);

function DashboardContent({ children }: { children: React.ReactNode }) {
  const { user, isUserLoading } = useUser();
  const { supabase } = useSupabase();
  const router = useRouter();
  const pathname = usePathname();
  const { theme } = useTheme();
  const redirectingRef = useRef(false);
  const expiredCompRef = useRef(false);
  const {
    isRouteEnabled,
    isLoading: isFlagsLoading,
    isAdmin,
    flags,
    tierAccess,
  } = useFeatureFlags();

  const featureGate = useMemo(
    () => ({ enabledMap: flags, tierAccess, isAdmin }),
    [flags, tierAccess, isAdmin],
  );

  const {
    data: userProfile,
    isLoading: isProfileLoading,
  } = useDoc<UserProfile>('users', user?.id);

  const {
    boost: vesselBoost,
    managerTier,
    assignedVesselId,
    isLoading: isBoostLoading,
  } = useCrewVesselFeatureBoost();
  const vesselContext = useMemo(
    () => ({ boost: vesselBoost, managerTier, assignedVesselId }),
    [vesselBoost, managerTier, assignedVesselId],
  );

  // Paid crew, vessel-managed crew, or free crew covered by a vessel plan.
  // Unattached Crew Free stays on the mobile app and is sent to /offers.
  const hasActiveSubscription = checkDashboardAccess(userProfile, {
    managerTier,
    assignedVesselId,
  });

  // Only block the shell on the *first* auth/profile load. Background refetches
  // must not unmount SidebarProvider / page children (that feels like a full
  // dashboard reload on every navigation or tab focus).
  const isInitialBoot =
    isUserLoading ||
    (!!user && !userProfile && isProfileLoading) ||
    (!!userProfile && isCrewFreeAccount(userProfile) && isBoostLoading);

  useEffect(() => {
    if (!user || !userProfile || expiredCompRef.current) return;
    const stripeId = (userProfile as { stripe_subscription_id?: string | null })
      .stripe_subscription_id;
    const periodEnd = (userProfile as { current_period_end?: string | null })
      .current_period_end;
    if (stripeId || !periodEnd) return;
    if (new Date(periodEnd).getTime() > Date.now()) return;
    expiredCompRef.current = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      await fetch('/api/users/expire-comp-grant', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    })();
  }, [user, userProfile, supabase]);
  
  // Debug: Log the actual data structure to verify we're reading correctly
useEffect(() => {
    if (userProfile && user) {
      const rawStatus = (userProfile as any).subscription_status;
      const camelStatus = (userProfile as any).subscriptionStatus;
      console.log('[DASHBOARD] Subscription Check:', {
        userId: user.id,
        allKeys: Object.keys(userProfile),
        raw_subscription_status: rawStatus,
        camelCase_subscriptionStatus: camelStatus,
        hasActiveSubscription,
        pathname,
      });
    }
  }, [userProfile, user, hasActiveSubscription, pathname]);

  // Access control
  useEffect(() => {
    // Prevent multiple redirects
    if (redirectingRef.current) return;
    
    if (isInitialBoot) return;

    if (!user) {
      router.push('/login');
      return;
    }

    // Only redirect to offers if:
    // 1. User doesn't have active subscription (check both field names to be sure)
    // 2. We're actually in the dashboard routes (not on offers page)
    // 3. We're not already on /offers
    // 4. We have the user profile data loaded (to avoid false negatives)
    if (
      userProfile && // Make sure we have profile data
      !hasActiveSubscription && 
      pathname.startsWith('/dashboard') &&
      pathname !== '/offers'
    ) {
      console.log('[DASHBOARD] Redirecting to offers - subscription not active', {
        raw_subscription_status: (userProfile as any).subscription_status,
        hasActiveSubscription,
        pathname,
      });
      redirectingRef.current = true;
      router.replace('/offers');
      return;
    }
    
    // If subscription is active, allow access to dashboard
    if (hasActiveSubscription) {
      redirectingRef.current = false; // Reset redirect flag if subscription is active
    }

    // Vessel managers can now see the dashboard summary (no redirect)
    // They can navigate to crew page if needed
  }, [user, isInitialBoot, hasActiveSubscription, pathname, userProfile, router]);

  // Platform feature flags: hide disabled product routes for non-admins.
  // Sidebar already omits the links; this covers typed/bookmarked URLs.
  useEffect(() => {
    if (isInitialBoot || isFlagsLoading || isAdmin) return;
    if (!user || !hasActiveSubscription) return;
    if (pathname === '/dashboard') return;
    if (!isRouteEnabled(pathname)) {
      router.replace('/dashboard');
      return;
    }
    if (isVesselLinkedAccount(userProfile) && !isVesselLinkedHrefAllowed(userProfile, pathname)) {
      router.replace('/dashboard');
      return;
    }
    if (
      !isCrewRestrictedDashboardHrefAllowed(
        pathname,
        userProfile,
        vesselContext,
        featureGate,
      )
    ) {
      router.replace('/dashboard');
    }
  }, [
    isInitialBoot,
    isFlagsLoading,
    isAdmin,
    user,
    hasActiveSubscription,
    pathname,
    userProfile,
    vesselContext,
    isRouteEnabled,
    featureGate,
    router,
  ]);

  const isMapPage =
    pathname === '/dashboard/world-map' || pathname === '/dashboard/passages-map';

  // Keep Manage Crew mounted after first visit so leaving/returning doesn't
  // remount the dossier (which felt like a full page reload).
  const isCrewRoute = pathname === '/dashboard/crew';
  const [keepCrewAlive, setKeepCrewAlive] = useState(isCrewRoute);
  if (isCrewRoute && !keepCrewAlive) {
    setKeepCrewAlive(true);
  }

  if (isInitialBoot) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-background">
        <Loader2 className="h-12 w-12 animate-spin text-primary" />
      </div>
    );
  }

  if (!user || (!hasActiveSubscription && pathname !== '/offers')) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-background">
        <Loader2 className="h-12 w-12 animate-spin text-primary" />
      </div>
    );
  }

  // Once bootstrapped, keep SidebarProvider mounted. Swapping the whole shell for a
  // spinner (feature gates / flag refresh) remounts every page and feels like a
  // full dashboard reload on navigation.
  const gateContent =
    !!userProfile &&
    !isAdmin &&
    !isFlagsLoading &&
    pathname !== '/dashboard' &&
    (!isRouteEnabled(pathname) ||
      (isVesselLinkedAccount(userProfile) &&
        !isVesselLinkedHrefAllowed(userProfile, pathname)) ||
      !isCrewRestrictedDashboardHrefAllowed(
        pathname,
        userProfile,
        vesselContext,
        featureGate,
      ));

  return (
    <ActivityRailProvider>
      <SidebarProvider
        style={
          {
            "--sidebar-width": "16.5rem",
            "--header-height": "4rem",
          } as React.CSSProperties
        }
      >
      <AppSidebar variant="inset" userProfile={userProfile} />
      <SidebarInset className="flex h-svh flex-col overflow-hidden md:mr-0">
        <SiteHeader className="shrink-0" userProfile={userProfile} />
        <div
          className={cn(
            'flex-1 flex flex-col min-h-0 overflow-hidden',
            isMapPage ? 'bg-[#070e1a]' : 'bg-content-background',
          )}
        >
          {gateContent ? (
            <div className="flex min-h-[40vh] w-full flex-1 items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <>
              {keepCrewAlive && (
                <div
                  className={cn(
                    'flex-1 min-h-0 overflow-y-auto overscroll-contain px-8 py-4',
                    !isCrewRoute && 'hidden',
                  )}
                  aria-hidden={!isCrewRoute}
                >
                  <Suspense
                    fallback={
                      <div className="flex min-h-[40vh] w-full items-center justify-center">
                        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                      </div>
                    }
                  >
                    <ManageCrewPage />
                  </Suspense>
                </div>
              )}
              {!isCrewRoute && (
                <div
                  className={cn(
                    'flex-1 min-h-0 overflow-y-auto overscroll-contain',
                    !isMapPage && 'px-8 py-4',
                    isMapPage && 'h-full',
                  )}
                >
                  {children}
                </div>
              )}
            </>
          )}
        </div>
      </SidebarInset>
        <ActivityRail />
      </SidebarProvider>
    </ActivityRailProvider>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user } = useUser();
  const { data: userProfile } = useDoc<UserProfile>('users', user?.id);
  const initialCalendarStyle = parseCalendarColorStyle(
    (userProfile as { calendar_color_style?: unknown; calendarColorStyle?: unknown } | null)
      ?.calendarColorStyle ??
      (userProfile as { calendar_color_style?: unknown } | null)?.calendar_color_style,
  );

  return (
    <CrewVesselFeatureBoostProvider userProfile={userProfile}>
      <CalendarColorStyleProvider userId={user?.id} initialStyle={initialCalendarStyle}>
        <DashboardContent>{children}</DashboardContent>
      </CalendarColorStyleProvider>
    </CrewVesselFeatureBoostProvider>
  );
}