'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FileSignature,
  FolderOpen,
  Loader2,
  Upload,
} from 'lucide-react';

import { useSupabase, useUser } from '@/supabase';
import { useDoc } from '@/supabase/database';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { UserProfile } from '@/lib/types';
import {
  hasCrewRecordsAccess,
  isCrewLimitedAccount,
  isVesselLinkedAccount,
} from '@/supabase/database/subscription-helpers';
import { isVesselLinkedFeatureGranted } from '@/lib/vessel-linked-features';
import { useFeatureFlags } from '@/hooks/use-feature-flags';
import { TestimonialsWorkspace } from '@/components/career-documents/testimonials-workspace';
import { ProofOfServicePanel } from '@/components/career-documents/proof-of-service-panel';
import { VesselDocumentsArchive } from '@/components/career-documents/vessel-documents-archive';
import { CrewRecordDocumentsPanel } from '@/components/dashboard/crew-record-documents-panel';
import { CareerDocumentsPageHeader } from '@/components/dashboard/career-documents-page-ui';
import { track } from '@/lib/analytics';

/** Canonical crew tabs. Older ?tab= values are mapped in normalizeTab(). */
export type CareerDocumentsTab = 'papers' | 'request';

const TAB_META: Record<
  CareerDocumentsTab,
  { label: string; description: string; icon: typeof FolderOpen }
> = {
  papers: {
    label: 'My papers',
    description:
      'Everything in one place — vessel-issued files, proofs, approved testimonials, and copies you upload.',
    icon: FolderOpen,
  },
  request: {
    label: 'Get signed',
    description:
      'Ask a captain to sign a sea-service testimonial, then track and download it.',
    icon: FileSignature,
  },
};

function normalizeTab(raw: string | null): CareerDocumentsTab | null {
  if (!raw) return null;
  if (raw === 'papers' || raw === 'archive' || raw === 'proof') return 'papers';
  if (raw === 'request' || raw === 'testimonials') return 'request';
  return null;
}

function CareerDocumentsHubInner() {
  const { user } = useUser();
  const { supabase } = useSupabase();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isEnabled } = useFeatureFlags();
  const { data: userProfileRaw, isLoading } = useDoc<UserProfile>('users', user?.id);
  const [vesselOptions, setVesselOptions] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [uploadOpen, setUploadOpen] = useState(false);

  const profile = useMemo(() => {
    if (!userProfileRaw) return null;
    const p = userProfileRaw as unknown as Record<string, unknown>;
    return {
      ...userProfileRaw,
      role: (p.role as string) || userProfileRaw.role || 'crew',
      subscriptionTier:
        (p.subscription_tier as string) || (p.subscriptionTier as string) || 'free',
      linkedAccountFeatures:
        (p.linked_account_features as Record<string, boolean>) || undefined,
    } as UserProfile & { linkedAccountFeatures?: Record<string, boolean> };
  }, [userProfileRaw]);

  const isLinked = Boolean(profile && isVesselLinkedAccount(profile));
  const isCrewLimited = Boolean(profile && isCrewLimitedAccount(profile));

  const canRequest =
    isEnabled('testimonials') &&
    (!isLinked || isVesselLinkedFeatureGranted(profile, 'testimonials'));

  const canProof =
    isEnabled('proof_of_service') &&
    (!isLinked || isVesselLinkedFeatureGranted(profile, 'proof_of_service'));

  const canPapers =
    Boolean(profile && hasCrewRecordsAccess(profile)) || isCrewLimited || isLinked;

  const availableTabs = useMemo(() => {
    const tabs: CareerDocumentsTab[] = [];
    if (canPapers) tabs.push('papers');
    if (canRequest) tabs.push('request');
    return tabs;
  }, [canPapers, canRequest]);

  const tabFromUrl = normalizeTab(searchParams?.get('tab') ?? null);
  const wantProofFocus = searchParams?.get('tab') === 'proof';
  const [tab, setTab] = useState<CareerDocumentsTab>('papers');

  useEffect(() => {
    if (availableTabs.length === 0) return;
    const next =
      tabFromUrl && availableTabs.includes(tabFromUrl)
        ? tabFromUrl
        : availableTabs[0];
    setTab(next);
  }, [tabFromUrl, availableTabs]);

  useEffect(() => {
    if (isLoading || !profile) return;
    const role = profile.role;
    if (role === 'vessel' || role === 'admin') {
      router.replace('/dashboard/vessel-documents');
    }
  }, [isLoading, profile, router]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    void (async () => {
      const { data: assignments } = await supabase
        .from('vessel_assignments')
        .select('vessel_id')
        .eq('user_id', user.id);
      const ids = [
        ...new Set(
          (assignments || [])
            .map((a) => a.vessel_id as string)
            .filter(Boolean),
        ),
      ];
      if (ids.length === 0) {
        if (!cancelled) setVesselOptions([]);
        return;
      }
      const { data: vessels } = await supabase
        .from('vessels')
        .select('id, name')
        .in('id', ids);
      if (cancelled) return;
      setVesselOptions(
        (vessels || []).map((v) => ({
          id: v.id as string,
          name: (v.name as string) || 'Vessel',
        })),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, user?.id]);

  const handleTabChange = (value: string) => {
    const next = value as CareerDocumentsTab;
    if (next !== tab) track('records_filter_changed', { filter: next, area: 'career_documents' });
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState({}, '', url.toString());
  };

  const goRequest = () => {
    if (!canRequest) return;
    handleTabChange('request');
  };

  if (isLoading) {
    return (
      <div className="flex flex-col gap-6">
        <div className="space-y-2 border-b border-border pb-5">
          <Skeleton className="h-3 w-40 rounded-md" />
          <Skeleton className="h-7 w-56 rounded-md" />
          <Skeleton className="h-4 w-96 max-w-full rounded-md" />
        </div>
        <Skeleton className="h-8 w-72 rounded-md" />
        <Skeleton className="h-64 w-full rounded-md" />
      </div>
    );
  }

  if (availableTabs.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <CareerDocumentsPageHeader
          title="Career documents"
          description="Your sea-service papers in one place."
        />
        <div className="overflow-hidden rounded-md border border-border bg-background">
          <div className="border-b border-border bg-muted/40 px-4 py-2.5">
            <p className="text-xs font-medium text-foreground">
              No career documents available
            </p>
          </div>
          <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
            <FolderOpen className="h-5 w-5 text-muted-foreground" />
            <p className="mt-3 max-w-md text-xs text-muted-foreground">
              Your plan or account permissions don&apos;t include career document
              tools yet.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <CareerDocumentsPageHeader
        title="Career documents"
        description="Collect, request, and download your sea-service papers."
        actions={
          tab === 'papers' ? (
            <div className="flex flex-wrap gap-2">
              {canRequest ? (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={goRequest}
                >
                  <FileSignature className="mr-1.5 h-3.5 w-3.5" />
                  Request testimonial
                </Button>
              ) : null}
              {user?.id ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={() => setUploadOpen((v) => !v)}
                >
                  <Upload className="mr-1.5 h-3.5 w-3.5" />
                  {uploadOpen ? 'Hide upload' : 'Upload existing'}
                </Button>
              ) : null}
            </div>
          ) : null
        }
      />

      {availableTabs.length > 1 ? (
        <div className="flex flex-col gap-2">
          <div className="flex w-fit flex-wrap items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5">
            <Tabs value={tab} onValueChange={handleTabChange}>
              <TabsList className="h-auto bg-transparent p-0">
                {availableTabs.map((id) => {
                  const meta = TAB_META[id];
                  const Icon = meta.icon;
                  return (
                    <TabsTrigger
                      key={id}
                      value={id}
                      className={cn(
                        'inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-xs data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {meta.label}
                    </TabsTrigger>
                  );
                })}
              </TabsList>
            </Tabs>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {TAB_META[tab].description}
          </p>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {TAB_META[availableTabs[0]!].description}
        </p>
      )}

      <Tabs value={tab} onValueChange={handleTabChange}>
        {canPapers ? (
          <TabsContent
            value="papers"
            className="mt-0 space-y-5 focus-visible:outline-none"
          >
            {user?.id && uploadOpen ? (
              <div className="overflow-hidden rounded-md border border-border bg-background">
                <div className="border-b border-border bg-muted/40 px-4 py-2.5">
                  <p className="text-xs font-medium text-foreground">
                    Upload an existing document
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Digital copies of testimonials and papers you already have —
                    including ones from before SeaJourney.
                  </p>
                </div>
                <div className="px-4 py-4">
                  <CrewRecordDocumentsPanel
                    crewUserId={user.id}
                    canManage
                    selfUpload
                    vesselOptions={vesselOptions}
                  />
                </div>
              </div>
            ) : null}

            <VesselDocumentsArchive
              embedded
              forcePersonal
              initialTypeFilter={wantProofFocus ? 'proof' : 'all'}
            />

            {canProof ? (
              <details className="group overflow-hidden rounded-md border border-border bg-background">
                <summary className="cursor-pointer list-none border-b border-border bg-muted/40 px-4 py-2.5 marker:content-none [&::-webkit-details-marker]:hidden">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-foreground">
                        Proof of service downloads
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Download one file or combine several proofs into a pack.
                      </p>
                    </div>
                    <span className="text-[11px] text-muted-foreground group-open:hidden">
                      Show
                    </span>
                    <span className="hidden text-[11px] text-muted-foreground group-open:inline">
                      Hide
                    </span>
                  </div>
                </summary>
                <div className="px-4 py-4">
                  <ProofOfServicePanel embedded />
                </div>
              </details>
            ) : null}
          </TabsContent>
        ) : null}

        {canRequest ? (
          <TabsContent
            value="request"
            className="mt-0 focus-visible:outline-none"
          >
            <TestimonialsWorkspace embedded />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}

export default function CareerDocumentsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[220px] items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading career documents…
        </div>
      }
    >
      <CareerDocumentsHubInner />
    </Suspense>
  );
}
