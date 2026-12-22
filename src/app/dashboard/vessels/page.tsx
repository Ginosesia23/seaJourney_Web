'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { PlusCircle, Loader2, Ship, ChevronDown, Search, LayoutGrid, List, PlayCircle, Trash2, CalendarIcon, ShieldCheck, ChevronsUpDown, Check, Edit, XCircle, CreditCard } from 'lucide-react';
import { format, eachDayOfInterval, startOfDay, endOfDay, parse, isAfter, isSameDay, isBefore } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useUser, useSupabase } from '@/supabase';
import { useCollection, useDoc } from '@/supabase/database';
import { createVessel, getVesselStateLogs, getVesselSeaService, updateUserProfile, deleteVesselStateLogs, updateStateLogsBatch, getVesselAssignment, getVesselAssignments, updateVesselAssignment, createVesselAssignment } from '@/supabase/database/queries';
import Link from 'next/link';
import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import type { Vessel, StateLog, UserProfile, SeaServiceRecord, DailyStatus, VesselAssignment } from '@/lib/types';
import { useCalendarColorStyle } from '@/components/calendar-color-style-provider';
import { calendarStateSolid, withCalendarStateColors } from '@/lib/calendar-state-colors';
import { crewVesselLimit, hasActiveSubscription } from '@/supabase/database/subscription-helpers';
import { isCrewLimitedNavigationRestricted } from '@/lib/crew-vessel-feature-boost';
import { useCrewVesselFeatureBoost } from '@/contexts/crew-vessel-feature-boost-context';
import { vesselTypes, vesselTypeValues } from '@/lib/vessel-types';
import { vesselsCatalogTableForRole } from '@/lib/vessels/public-identity';
import { cn } from '@/lib/utils';
import { track } from '@/lib/analytics';
import { VesselSummaryCard, VesselSummarySkeleton } from '@/components/dashboard/vessel-summary-card';
import { AdminVesselEditDialog } from '@/components/dashboard/admin-vessel-edit-dialog';
import {
  AdminVesselsTable,
  type VesselManagerInfo,
} from '@/components/dashboard/admin-vessels-table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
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

type VesselPeopleMember = {
  userId: string;
  name: string;
  email: string | null;
  role: string | null;
  position: string | null;
  startDate: string | null;
  endDate: string | null;
};

function displayPersonName(u: {
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
}): string {
  const full = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
  return full || u.email || 'Unknown';
}

const vesselSchema = z.object({
  name: z.string().min(2, 'Vessel name is required.'),
  type: z.enum(vesselTypeValues, {
    required_error: 'Please select a vessel type.',
  }),
  officialNumber: z.string().optional(),
});
type VesselFormValues = z.infer<typeof vesselSchema>;

const pastVesselSchema = z.object({
  vesselId: z.string().min(1, 'Please select a vessel.'),
  startDate: z.date({ required_error: 'A start date is required.' }),
  endDate: z.date({ required_error: 'An end date is required.' }),
}).refine((data) => {
  if (data.endDate && data.endDate < data.startDate) {
    return false;
  }
  return true;
}, {
  message: "End date must be after start date",
  path: ["endDate"],
});

type PastVesselFormValues = z.infer<typeof pastVesselSchema>;

const vesselStateDefs: { value: DailyStatus; label: string }[] = [
  { value: 'underway', label: 'Underway' },
  { value: 'at-anchor', label: 'At Anchor' },
  { value: 'in-port', label: 'Moored' },
  { value: 'on-leave', label: 'On Leave' },
  { value: 'in-yard', label: 'In Yard' },
];

export default function VesselsPage() {
  const router = useRouter();
  const { style: calendarColorStyle, appearance: calendarAppearance, colorRevision } =
    useCalendarColorStyle();
  const vesselStates = useMemo(
    () => withCalendarStateColors(vesselStateDefs, calendarColorStyle, calendarAppearance),
    [calendarAppearance, calendarColorStyle, colorRevision],
  );
  const [vesselStateLogs, setVesselStateLogs] = useState<Map<string, StateLog[]>>(new Map());
  const [allSeaService, setAllSeaService] = useState<SeaServiceRecord[]>([]);
  const [expandedVesselId, setExpandedVesselId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [layout, setLayout] = useState<'card' | 'table'>('table');

  useEffect(() => {
    const term = searchTerm.trim();
    if (!term) return;
    const timer = window.setTimeout(() => {
      track('vessel_searched', { query_length: term.length });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);
  const [resumingVesselId, setResumingVesselId] = useState<string | null>(null);
  const [vesselToDelete, setVesselToDelete] = useState<{ id: string; name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isAddPastVesselDialogOpen, setIsAddPastVesselDialogOpen] = useState(false);
  const [isSavingPastVessel, setIsSavingPastVessel] = useState(false);
  const [requestingCaptaincyVesselId, setRequestingCaptaincyVesselId] = useState<string | null>(null);
  const [isRequestingCaptaincy, setIsRequestingCaptaincy] = useState(false);
  const [isCaptaincyDialogOpen, setIsCaptaincyDialogOpen] = useState(false);
  const [captaincyDocumentUrls, setCaptaincyDocumentUrls] = useState<string[]>(['']);
  const [captaincyRequests, setCaptaincyRequests] = useState<Map<string, { id: string; status: string; created_at?: string }>>(new Map());
  const [vesselSearchTerm, setVesselSearchTerm] = useState('');
  const [vesselSearchResults, setVesselSearchResults] = useState<Array<{ id: string; name: string; type: string }>>([]);
  const [isSearchingVessels, setIsSearchingVessels] = useState(false);
  const [isVesselSearchOpen, setIsVesselSearchOpen] = useState(false);
  const [isAddVesselDialogOpen, setIsAddVesselDialogOpen] = useState(false);
  const [isSavingVessel, setIsSavingVessel] = useState(false);
  const [vesselAssignments, setVesselAssignments] = useState<Map<string, { startDate: string; endDate: string | null; assignmentId?: string }>>(new Map()); // vesselId -> assignment dates
  const [allVesselAssignments, setAllVesselAssignments] = useState<VesselAssignment[]>([]); // Full assignment objects for editing
  const [subscribedVesselIds, setSubscribedVesselIds] = useState<Set<string>>(new Set());
  const [vesselCrewCounts, setVesselCrewCounts] = useState<Map<string, number>>(new Map()); // vesselId -> crew count (for admin)
  /** Distinct non–vessel-account users with an ended assignment on this vessel (tracked as past). */
  const [vesselPastPeopleCounts, setVesselPastPeopleCounts] = useState<Map<string, number>>(new Map());
  const [vesselActivePeople, setVesselActivePeople] = useState<
    Map<string, VesselPeopleMember[]>
  >(new Map());
  const [vesselPastPeople, setVesselPastPeople] = useState<
    Map<string, VesselPeopleMember[]>
  >(new Map());
  const [peopleDialog, setPeopleDialog] = useState<{
    vesselId: string;
    vesselName: string;
    kind: 'active' | 'past';
  } | null>(null);
  const [isEditStartDateDialogOpen, setIsEditStartDateDialogOpen] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<{ vesselId: string; assignment: VesselAssignment } | null>(null);
  const [isUpdatingStartDate, setIsUpdatingStartDate] = useState(false);
  const [adminEditVesselOpen, setAdminEditVesselOpen] = useState(false);
  const [adminEditVessel, setAdminEditVessel] = useState<Vessel | null>(null);
  const [vesselManagers, setVesselManagers] = useState<Map<string, VesselManagerInfo>>(new Map());
  const [vesselsRefresh, setVesselsRefresh] = useState(0);

  const { user } = useUser();
  const { supabase } = useSupabase();
  const { toast } = useToast();

  const pastVesselForm = useForm<PastVesselFormValues>({
    resolver: zodResolver(pastVesselSchema),
    defaultValues: { 
      vesselId: '', 
      startDate: undefined, 
      endDate: undefined
    },
  });

  const addVesselForm = useForm<VesselFormValues>({
    resolver: zodResolver(vesselSchema),
    defaultValues: {
      name: '',
      type: undefined,
      officialNumber: '',
    },
  });

  // Handler to create new vessel from search
  async function handleCreateVesselFromSearch(data: VesselFormValues) {
    if (!user?.id) return;
    setIsSavingVessel(true);

    try {
      const newVessel = await createVessel(supabase, {
        name: data.name,
        type: data.type,
        officialNumber: data.officialNumber,
      });
      
      // Set the newly created vessel as selected in the form
      pastVesselForm.setValue('vesselId', newVessel.id);
      
      addVesselForm.reset();
      setIsAddVesselDialogOpen(false);
      setVesselSearchTerm(''); // Clear search term
      setIsVesselSearchOpen(false); // Close search popover
      track('vessel_added', { source: 'search' });
      toast({ title: 'Vessel Added', description: `${data.name} has been added and selected.` });
    } catch (error: any) {
      console.error('Error adding vessel:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to add vessel. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsSavingVessel(false);
    }
  }

  // Fetch user profile to get activeVesselId / role (drives catalog table choice)
  const { data: userProfileRaw, isLoading: isLoadingProfile } = useDoc<UserProfile>('users', user?.id);
  const { boost: vesselBoost, managerTier, assignedVesselId } = useCrewVesselFeatureBoost();
  
  // Transform user profile to handle both snake_case (from DB) and camelCase (from types)
  const currentUserProfile = useMemo(() => {
    if (!userProfileRaw) return null;
    
    const activeVesselId = (userProfileRaw as any).active_vessel_id || (userProfileRaw as any).activeVesselId;
    const position = (userProfileRaw as any).position || (userProfileRaw as any).position || '';
    const role = (userProfileRaw as any).role || userProfileRaw.role || 'crew';
    const startDate = (userProfileRaw as any).start_date || (userProfileRaw as any).startDate || null;
    
    return {
      ...userProfileRaw,
      activeVesselId: activeVesselId || undefined,
      position: position,
      role: role,
      startDate: startDate || undefined,
      subscriptionTier: (userProfileRaw as any).subscription_tier || userProfileRaw.subscriptionTier || 'free',
      subscriptionStatus: (userProfileRaw as any).subscription_status || userProfileRaw.subscriptionStatus || 'inactive',
    } as UserProfile;
  }, [userProfileRaw]);

  // Query vessel catalog. Crew/captain use vessels_public_identity (no private
  // management columns). Admins and vessel managers may read full vessels rows.
  const vesselsCatalogTable = vesselsCatalogTableForRole(currentUserProfile?.role);
  const { data: allVessels, isLoading: isLoadingVessels } = useCollection<Vessel>(
    user?.id && currentUserProfile ? vesselsCatalogTable : null,
    user?.id && currentUserProfile
      ? { orderBy: 'name', ascending: true, refreshTrigger: vesselsRefresh }
      : undefined
  );

  // Restricted-access tiers (crew_limited + vessel_linked) — both are
  // free vessel-managed accounts that should not see the personal "My Vessels"
  // crew page (they don't have a personal vessel history; they belong to one).
  const isRestrictedTier = useMemo(() => {
    if (!currentUserProfile || !userProfileRaw) return false;
    const tier = ((currentUserProfile as any).subscription_tier || currentUserProfile.subscriptionTier || 'free').toString().toLowerCase();
    if (tier === 'vessel_linked') return hasActiveSubscription(userProfileRaw);
    return isCrewLimitedNavigationRestricted(currentUserProfile, vesselBoost, {
      managerTier,
      assignedVesselId,
    });
  }, [currentUserProfile, userProfileRaw, vesselBoost, managerTier, assignedVesselId]);

  // Redirect restricted-tier users away from vessels page
  useEffect(() => {
    if (!isLoadingProfile && isRestrictedTier) {
      router.push('/dashboard');
    }
  }, [isLoadingProfile, isRestrictedTier, router]);

  // Check if user is a captain (has captain role, or position contains "captain", or role is "vessel"/"admin")
  const isCaptain = useMemo(() => {
    if (!currentUserProfile) return false;
    const position = currentUserProfile.position?.toLowerCase() || '';
    const role = currentUserProfile.role?.toLowerCase() || '';
    return role === 'captain' || position.includes('captain') || role === 'vessel' || role === 'admin';
  }, [currentUserProfile]);

  // Fetch state logs and sea service for each vessel
  // For admins, we don't need to fetch logs for all vessels (they see all vessels regardless)
  // For non-admins, fetch logs to filter which vessels to show
  useEffect(() => {
    if (allVessels && user?.id) {
      const fetchData = async () => {
        const newLogs = new Map<string, StateLog[]>();
        const serviceRecords: SeaServiceRecord[] = [];
        
        // For admins, we can skip fetching logs (they see all vessels anyway)
        // But we still fetch for display purposes if needed
        // For now, let's still fetch but it's optional for admins
        await Promise.all(allVessels.map(async (vessel) => {
          const [logs, seaService] = await Promise.all([
            getVesselStateLogs(supabase, vessel.id, user.id),
            getVesselSeaService(supabase, user.id, vessel.id)
          ]);
          
          if (logs && logs.length > 0) {
            newLogs.set(vessel.id, logs);
          }
          if (seaService && seaService.length > 0) {
            serviceRecords.push(...seaService);
          }
        }));
        
        setVesselStateLogs(newLogs);
        setAllSeaService(serviceRecords);
      };
      fetchData();
    }
  }, [allVessels, user?.id, supabase]);

  // Fetch vessel assignments for each vessel to get join/leave dates
  useEffect(() => {
    if (user?.id) {
      const fetchAssignments = async () => {
        try {
          const assignmentsMap = new Map<string, { startDate: string; endDate: string | null; assignmentId?: string }>();
          
          // Fetch all assignments to get full objects with IDs
          const allAssignments = await getVesselAssignments(supabase, user.id);
          setAllVesselAssignments(allAssignments);
          
          // Create map for quick lookup (get most recent assignment per vessel)
          allAssignments.forEach((assignment) => {
            // Get the most recent assignment for each vessel (first one since sorted by start_date desc)
            if (!assignmentsMap.has(assignment.vesselId)) {
              assignmentsMap.set(assignment.vesselId, {
                startDate: assignment.startDate,
                endDate: assignment.endDate || null,
                assignmentId: assignment.id,
              });
            }
          });
          
          setVesselAssignments(assignmentsMap);
        } catch (error) {
          console.error('[VESSELS] Error fetching assignments:', error);
        }
      };
      fetchAssignments();
    }
  }, [user?.id, supabase]);

  // Check if user is admin
  const isAdmin = useMemo(() => {
    return currentUserProfile?.role === 'admin';
  }, [currentUserProfile?.role]);

  // Crew counts, people lists, and which vessels have an active paid subscription
  useEffect(() => {
    if (!allVessels || allVessels.length === 0) {
      setSubscribedVesselIds(new Set());
      setVesselCrewCounts(new Map());
      setVesselPastPeopleCounts(new Map());
      setVesselActivePeople(new Map());
      setVesselPastPeople(new Map());
      setVesselManagers(new Map());
      return;
    }

    const fetchVesselPeopleAndSubs = async () => {
      const crewCounts = new Map<string, number>();
      const pastCounts = new Map<string, number>();
      const activePeople = new Map<string, VesselPeopleMember[]>();
      const pastPeople = new Map<string, VesselPeopleMember[]>();
      const subscribed = new Set<string>();

      allVessels.forEach((v) => {
        crewCounts.set(v.id, 0);
        pastCounts.set(v.id, 0);
        activePeople.set(v.id, []);
        pastPeople.set(v.id, []);
      });

      const vesselIds = allVessels.map((v) => v.id);

      try {
        const [
          { data: activeRows, error: activeErr },
          { data: pastRows, error: pastErr },
        ] = await Promise.all([
          supabase
            .from('vessel_assignments')
            .select('vessel_id, user_id, start_date, end_date')
            .in('vessel_id', vesselIds)
            .is('end_date', null),
          supabase
            .from('vessel_assignments')
            .select('vessel_id, user_id, start_date, end_date')
            .in('vessel_id', vesselIds)
            .not('end_date', 'is', null),
        ]);

        if (activeErr) console.error('[VESSELS] active assignments', activeErr);
        if (pastErr) console.error('[VESSELS] past assignments', pastErr);

        const allUserIds = [
          ...new Set([
            ...(activeRows || []).map((r: { user_id: string }) => r.user_id),
            ...(pastRows || []).map((r: { user_id: string }) => r.user_id),
          ]),
        ];

        const userMap = new Map<
          string,
          {
            id: string;
            role: string | null;
            first_name: string | null;
            last_name: string | null;
            email: string | null;
            position: string | null;
          }
        >();

        if (allUserIds.length > 0) {
          const { data: usersData, error: usersErr } = await supabase
            .from('users')
            .select('id, role, first_name, last_name, email, position')
            .in('id', allUserIds);
          if (usersErr) {
            console.error('[VESSELS] users for assignments', usersErr);
          } else {
            (usersData || []).forEach((u: any) => userMap.set(u.id, u));
          }
        }

        const pushMember = (
          map: Map<string, VesselPeopleMember[]>,
          row: {
            vessel_id: string;
            user_id: string;
            start_date: string | null;
            end_date: string | null;
          },
          dedupe: Map<string, Set<string>>,
        ) => {
          const u = userMap.get(row.user_id);
          if (u?.role === 'vessel') return;
          if (!dedupe.has(row.vessel_id)) dedupe.set(row.vessel_id, new Set());
          const seen = dedupe.get(row.vessel_id)!;
          if (seen.has(row.user_id)) return;
          seen.add(row.user_id);
          const list = map.get(row.vessel_id) || [];
          list.push({
            userId: row.user_id,
            name: u ? displayPersonName(u) : 'Unknown',
            email: u?.email ?? null,
            role: u?.role ?? null,
            position: u?.position ?? null,
            startDate: row.start_date,
            endDate: row.end_date,
          });
          map.set(row.vessel_id, list);
        };

        const activeDedupe = new Map<string, Set<string>>();
        (activeRows || []).forEach((row: any) =>
          pushMember(activePeople, row, activeDedupe),
        );
        const pastDedupe = new Map<string, Set<string>>();
        (pastRows || []).forEach((row: any) =>
          pushMember(pastPeople, row, pastDedupe),
        );

        activePeople.forEach((list, vesselId) => {
          list.sort((a, b) => a.name.localeCompare(b.name));
          crewCounts.set(vesselId, list.length);
        });
        pastPeople.forEach((list, vesselId) => {
          list.sort((a, b) => a.name.localeCompare(b.name));
          pastCounts.set(vesselId, list.length);
        });
      } catch (e) {
        console.error('[VESSELS] people fetch failed', e);
      }

      // Active subscription badge: based on the vessel manager account
      try {
        const managerIds = [
          ...new Set(
            allVessels
              .map((v: any) => v.vessel_manager_id || v.vesselManagerId)
              .filter(Boolean) as string[],
          ),
        ];
        if (managerIds.length > 0) {
          const { data: managers, error: mgrErr } = await supabase
            .from('users')
            .select(
              'id, first_name, last_name, email, subscription_tier, subscription_status, cancel_at_period_end, current_period_end',
            )
            .in('id', managerIds);
          if (mgrErr) {
            console.error('[VESSELS] managers for subscription', mgrErr);
          } else {
            const activeManagers = new Set<string>();
            const managerById = new Map<string, VesselManagerInfo>();
            (managers || []).forEach((m: any) => {
              if (hasActiveSubscription(m)) activeManagers.add(m.id);
              managerById.set(m.id, {
                userId: m.id,
                name: displayPersonName(m),
                email: m.email ?? null,
              });
            });
            const nextManagers = new Map<string, VesselManagerInfo>();
            allVessels.forEach((v: any) => {
              const mid = v.vessel_manager_id || v.vesselManagerId;
              if (mid && activeManagers.has(mid)) subscribed.add(v.id);
              if (mid && managerById.has(mid)) {
                nextManagers.set(v.id, managerById.get(mid)!);
              }
            });
            setVesselManagers(nextManagers);
          }
        } else {
          setVesselManagers(new Map());
        }
      } catch (e) {
        console.error('[VESSELS] subscription badge fetch failed', e);
      }

      setVesselCrewCounts(crewCounts);
      setVesselPastPeopleCounts(pastCounts);
      setVesselActivePeople(activePeople);
      setVesselPastPeople(pastPeople);
      setSubscribedVesselIds(subscribed);
    };

    void fetchVesselPeopleAndSubs();
  }, [allVessels, supabase]);

  // Fetch captaincy requests for vessels (if user is captain)
  // Fetch ALL requests for this captain, not just for vessels they've logged time on
  const fetchCaptaincyRequests = useCallback(async () => {
    if (!isCaptain || !user?.id) {
      console.log('[CAPTAINCY REQUESTS] Skipping fetch:', { isCaptain, userId: user?.id });
      setCaptaincyRequests(new Map());
      return;
    }
    
    console.log('[CAPTAINCY REQUESTS] Fetching all requests for captain user:', user.id);
    
    // Query ALL requests for this captain user - RLS will ensure they only see their own
    const { data: allRequests, error } = await supabase
      .from('vessel_claim_requests')
      .select('id, vessel_id, status, created_at')
      .eq('requested_by', user.id)
      .order('created_at', { ascending: false });
    
    if (error) {
      console.error('[CAPTAINCY REQUESTS] Error fetching requests:', error);
      setCaptaincyRequests(new Map());
      return;
    }
    
    // Create a map of vessel_id -> { id, status }
    // For each vessel, keep only the most recent request
    const requestsMap = new Map<string, { id: string; status: string; created_at?: string }>();
    
    if (allRequests && allRequests.length > 0) {
      console.log('[CAPTAINCY REQUESTS] Raw requests from DB:', allRequests);
      // Group by vessel_id and keep the most recent one for each vessel
      const vesselRequestMap = new Map<string, typeof allRequests[0]>();
      for (const request of allRequests) {
        console.log('[CAPTAINCY REQUESTS] Processing request:', request);
        const existing = vesselRequestMap.get(request.vessel_id);
        if (!existing || new Date(request.created_at || 0) > new Date(existing.created_at || 0)) {
          vesselRequestMap.set(request.vessel_id, request);
        }
      }
      
      console.log('[CAPTAINCY REQUESTS] Grouped by vessel:', Array.from(vesselRequestMap.entries()));
      
      // Convert to the format expected by the component
      for (const [vesselId, request] of vesselRequestMap.entries()) {
        requestsMap.set(vesselId, { 
          id: request.id, 
          status: request.status,
          created_at: request.created_at 
        });
      }
    } else {
      console.log('[CAPTAINCY REQUESTS] No requests found in database');
    }
    
    console.log('[CAPTAINCY REQUESTS] Final requests map:', Array.from(requestsMap.entries()));
    console.log('[CAPTAINCY REQUESTS] Total requests found:', requestsMap.size);
    setCaptaincyRequests(requestsMap);
  }, [isCaptain, user?.id, supabase]);

  useEffect(() => {
    fetchCaptaincyRequests();
  }, [fetchCaptaincyRequests]);

  // Refetch requests when allVessels changes (to catch new vessels)
  useEffect(() => {
    if (isCaptain && allVessels && allVessels.length > 0) {
      fetchCaptaincyRequests();
    }
  }, [allVessels, isCaptain, fetchCaptaincyRequests]);

  // Search vessels when search term changes
  useEffect(() => {
    const searchVessels = async () => {
      if (!vesselSearchTerm || vesselSearchTerm.length < 2) {
        setVesselSearchResults([]);
        return;
      }

      setIsSearchingVessels(true);
      try {
        const response = await fetch('/api/vessels/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ searchTerm: vesselSearchTerm }),
        });

        if (response.ok) {
          const data = await response.json();
          setVesselSearchResults(data.vessels || []);
        } else {
          setVesselSearchResults([]);
        }
      } catch (error) {
        console.error('Error searching vessels:', error);
        setVesselSearchResults([]);
      } finally {
        setIsSearchingVessels(false);
      }
    };

    const timeoutId = setTimeout(searchVessels, 300); // Debounce
    return () => clearTimeout(timeoutId);
  }, [vesselSearchTerm]);

  // Filter vessels to only show ones the user has logged time on (except for admins who see all, and captains who also see vessels with requests)
  // Sort to show current vessel first
  const vessels = useMemo(() => {
    if (!allVessels) {
      console.log('[VESSELS PAGE] No allVessels yet');
      return [];
    }
    
    console.log('[VESSELS PAGE] Filtering vessels:', {
      isAdmin,
      isCaptain,
      allVesselsCount: allVessels.length,
      vesselStateLogsSize: vesselStateLogs.size,
      captaincyRequestsSize: captaincyRequests.size,
      role: currentUserProfile?.role
    });
    
    let filtered: Vessel[];
    if (isAdmin) {
      // Admins see all vessels
      console.log('[VESSELS PAGE] Admin user - showing all vessels:', allVessels.length);
      filtered = allVessels;
    } else if (isCaptain) {
      // Captains: show vessels with logged days OR vessels with captaincy requests
      filtered = allVessels.filter(vessel => {
        const logs = vesselStateLogs.get(vessel.id) || [];
        const hasLogs = logs.length > 0;
        const hasRequest = captaincyRequests.has(vessel.id);
        return hasLogs || hasRequest;
      });
      console.log('[VESSELS PAGE] Captain - filtered to vessels with logs or requests:', filtered.length);
    } else {
      // Other roles: show vessels with logged days OR vessels with assignments
      filtered = allVessels.filter(vessel => {
        const logs = vesselStateLogs.get(vessel.id) || [];
        const hasLogs = logs.length > 0;
        const hasAssignment = vesselAssignments.has(vessel.id);
        return hasLogs || hasAssignment;
      });
      console.log('[VESSELS PAGE] Non-admin/captain - filtered to vessels with logs or assignments:', filtered.length);
    }
    
    // Sort to show current/active vessel at the top
    const sorted = filtered.sort((a, b) => {
      const aIsCurrent = currentUserProfile?.activeVesselId === a.id;
      const bIsCurrent = currentUserProfile?.activeVesselId === b.id;
      
      // Current vessel should come first
      if (aIsCurrent && !bIsCurrent) return -1;
      if (!aIsCurrent && bIsCurrent) return 1;
      
      // If both are current or both are not, maintain original order (most recent first based on created_at)
      return 0;
    });
    
    console.log('[VESSELS PAGE] Final vessels count:', sorted.length);
    
    // Debug: Log vessels with captaincy requests
    if (isCaptain && captaincyRequests.size > 0) {
      console.log('[VESSELS PAGE] Vessels with captaincy requests:', Array.from(captaincyRequests.keys()));
      console.log('[VESSELS PAGE] Filtered vessels IDs:', sorted.map(v => v.id));
      
      // Check if any vessels with requests are missing from filtered list
      for (const [vesselId, request] of captaincyRequests.entries()) {
        const vesselInFiltered = sorted.some(v => v.id === vesselId);
        if (!vesselInFiltered) {
          const vesselInAll = allVessels?.some(v => v.id === vesselId);
          console.warn(`[VESSELS PAGE] Vessel ${vesselId} (request status: ${request.status}) not in filtered list. In allVessels: ${vesselInAll}`);
        }
      }
    }
    
    return sorted;
  }, [allVessels, vesselStateLogs, vesselAssignments, currentUserProfile, isAdmin, isCaptain, captaincyRequests]);

  const filteredVessels = useMemo(() => {
    if (!searchTerm) return vessels;
    return vessels.filter(vessel => 
      vessel.name.toLowerCase().includes(searchTerm.toLowerCase())
    );
  }, [vessels, searchTerm]);

  // Create vessel summaries for card view
  const vesselSummaries = useMemo(() => {
    return filteredVessels.map(vessel => {
      const vesselServices = allSeaService.filter(s => s.vesselId === vessel.id);
      const vesselLogs = vesselStateLogs.get(vessel.id) || [];
      
      const totalDays = vesselLogs.length;

      const dayCountByState = vesselLogs.reduce((acc, log) => {
        acc[log.state] = (acc[log.state] || 0) + 1;
        return acc;
      }, {} as Record<string, number>);

      const isCurrent = vessel.id === currentUserProfile?.activeVesselId;
      
      // Include official start date for vessel accounts
      const officialStartDate = currentUserProfile?.role === 'vessel' && currentUserProfile?.startDate 
        ? currentUserProfile.startDate 
        : undefined;

      return {
        ...vessel,
        totalDays,
        tripCount: vesselServices.length,
        dayCountByState,
        isCurrent,
        officialStartDate
      };
    });
  }, [filteredVessels, allSeaService, vesselStateLogs, currentUserProfile]);

  // Count vessels user has logged time on (or all vessels for admins)
  const vesselCount = useMemo(() => {
    if (isAdmin && allVessels) {
      return allVessels.length;
    }
    return vesselStateLogs.size;
  }, [vesselStateLogs, isAdmin, allVessels]);

  const vesselLimit = crewVesselLimit(userProfileRaw);
  const assignedVesselCount = useMemo(
    () => new Set(allVesselAssignments.map((assignment) => assignment.vesselId)).size,
    [allVesselAssignments],
  );
  const canAddVessel = vesselLimit == null || assignedVesselCount < vesselLimit;

  // Check if user can resume a vessel (only if no active vessel)
  const canResumeVessel = !currentUserProfile?.activeVesselId;

  // Loading state: for admins, only wait for vessels and profile to load (not state logs)
  // For non-admins, wait for state logs to determine which vessels to show
  // For captains, we show vessels with requests even if they don't have logs, so don't wait for logs
  const isLoading = isLoadingVessels || isLoadingProfile || 
    (!isAdmin && !isCaptain && allVessels && allVessels.length > 0 && vesselStateLogs.size === 0);
  
  console.log('[VESSELS PAGE] Loading state:', {
    isLoading,
    isLoadingVessels,
    isLoadingProfile,
    isAdmin,
    isCaptain,
    allVesselsLength: allVessels?.length,
    vesselStateLogsSize: vesselStateLogs.size,
    vesselsLength: vessels?.length,
    filteredVesselsLength: filteredVessels?.length
  });
  

  // Handler to resume a past vessel
  const handleResumeVessel = useCallback(async (vesselId: string) => {
    if (!user?.id || !currentUserProfile) return;
    
    setResumingVesselId(vesselId);
    try {
      await updateUserProfile(supabase, user.id, {
        activeVesselId: vesselId,
      });
      
      toast({
        title: 'Vessel Resumed',
        description: 'This vessel is now your active vessel. The vessel needs to approve your seat again before you are covered by their plan.',
      });
      
      router.refresh();
    } catch (error: any) {
      console.error('Error resuming vessel:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to resume vessel. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setResumingVesselId(null);
    }
  }, [user?.id, currentUserProfile, supabase, toast, router]);

  // Handler to delete vessel data
  const handleDeleteVessel = useCallback(async (vesselId: string, vesselName: string) => {
    if (!user?.id) return;
    
    setIsDeleting(true);
    try {
      // Delete all state logs for this user and vessel
      await deleteVesselStateLogs(supabase, user.id, vesselId);
      
      // If this is the active vessel, clear the activeVesselId
      if (currentUserProfile?.activeVesselId === vesselId) {
        await updateUserProfile(supabase, user.id, {
          activeVesselId: null,
        });
      }

      toast({
        title: 'Vessel Data Deleted',
        description: `All data for "${vesselName}" has been permanently deleted.`,
      });

      // Refresh the data
      if (allVessels && vessels.length > 0) {
        const newLogs = new Map<string, StateLog[]>();
        const serviceRecords: SeaServiceRecord[] = [];
        
        await Promise.all(allVessels.map(async (vessel) => {
          const [logs, seaService] = await Promise.all([
            getVesselStateLogs(supabase, vessel.id, user.id),
            getVesselSeaService(supabase, user.id, vessel.id)
          ]);
          
          if (logs && logs.length > 0) {
            newLogs.set(vessel.id, logs);
          }
          if (seaService && seaService.length > 0) {
            serviceRecords.push(...seaService);
          }
        }));

        setVesselStateLogs(newLogs);
        setAllSeaService(serviceRecords);
      }
    } catch (error: any) {
      console.error('Error deleting vessel data:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to delete vessel data. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsDeleting(false);
      setVesselToDelete(null);
    }
  }, [user?.id, currentUserProfile, supabase, toast, allVessels, vessels, vesselStateLogs]);

  // Handler to add past vessel
  const handleUpdateStartDate = useCallback(async (newStartDate: Date) => {
    if (!editingAssignment || !user?.id) return;
    
    setIsUpdatingStartDate(true);
    
    try {
      const newStartDateStr = format(newStartDate, 'yyyy-MM-dd');
      
      // Validate: new start date must be before end date (if there is one)
      if (editingAssignment.assignment.endDate) {
        const endDate = parse(editingAssignment.assignment.endDate, 'yyyy-MM-dd', new Date());
        if (isAfter(newStartDate, endDate) || isSameDay(newStartDate, endDate)) {
          toast({
            title: 'Invalid Date',
            description: 'Start date must be before the end date.',
            variant: 'destructive',
          });
          setIsUpdatingStartDate(false);
          return;
        }
      }
      
      // Validate: new start date cannot be in the future
      if (isAfter(newStartDate, new Date())) {
        toast({
          title: 'Invalid Date',
          description: 'Start date cannot be in the future.',
          variant: 'destructive',
        });
        setIsUpdatingStartDate(false);
        return;
      }
      
      // Check for overlapping assignments with OTHER vessels only
      // The database constraint prevents overlapping date ranges for the same user
      // But we allow updates to the same vessel as long as no other vessel assignment is in between
      // The constraint uses '[)' which means start is inclusive, end is exclusive
      const newEndDate = editingAssignment.assignment.endDate 
        ? parse(editingAssignment.assignment.endDate, 'yyyy-MM-dd', new Date())
        : null;
      
      // Check all other assignments on DIFFERENT vessels (excluding the current one being edited and same vessel)
      const otherVesselAssignments = allVesselAssignments.filter(
        a => a.id !== editingAssignment.assignment.id && a.vesselId !== editingAssignment.vesselId
      );
      
      for (const otherAssignment of otherVesselAssignments) {
        const otherStart = parse(otherAssignment.startDate, 'yyyy-MM-dd', new Date());
        const otherEnd = otherAssignment.endDate 
          ? parse(otherAssignment.endDate, 'yyyy-MM-dd', new Date())
          : null;
        
        // Check if the new date range overlaps with this assignment
        // For ranges [a, b) and [c, d), they overlap if: a < d AND c < b
        // Since end dates are exclusive, we need to check if ranges overlap
        const newStart = newStartDate;
        const newEnd = newEndDate || new Date('2099-12-31'); // Use far future if no end date
        const otherEndForComparison = otherEnd || new Date('2099-12-31');
        
        // Check for overlap: newStart < otherEnd AND otherStart < newEnd
        if (isBefore(newStart, otherEndForComparison) && isBefore(otherStart, newEnd)) {
          // Find the vessel name for the overlapping assignment
          const overlappingVessel = allVessels?.find(v => v.id === otherAssignment.vesselId);
          const vesselName = overlappingVessel?.name || 'another vessel';
          
          toast({
            title: 'Date Conflict',
            description: `This date range overlaps with your assignment on ${vesselName} (${format(otherStart, 'MMM d, yyyy')}${otherEnd ? ` - ${format(otherEnd, 'MMM d, yyyy')}` : ' - ongoing'}). Please choose a different date.`,
            variant: 'destructive',
          });
          setIsUpdatingStartDate(false);
          return;
        }
      }
      
      await updateVesselAssignment(supabase, editingAssignment.assignment.id, {
        startDate: newStartDateStr,
      });
      
      // Refresh assignments
      const updatedAssignments = await getVesselAssignments(supabase, user.id);
      setAllVesselAssignments(updatedAssignments);
      
      // Update the map
      const assignmentsMap = new Map<string, { startDate: string; endDate: string | null; assignmentId?: string }>();
      updatedAssignments.forEach((assignment) => {
        if (!assignmentsMap.has(assignment.vesselId)) {
          assignmentsMap.set(assignment.vesselId, {
            startDate: assignment.startDate,
            endDate: assignment.endDate || null,
            assignmentId: assignment.id,
          });
        }
      });
      setVesselAssignments(assignmentsMap);
      
      track('vessel_updated', { field: 'assignment_start' });
      toast({
        title: 'Start Date Updated',
        description: `Your join date has been updated to ${format(newStartDate, 'PPP')}.`,
      });
      
      setIsEditStartDateDialogOpen(false);
      setEditingAssignment(null);
    } catch (error: any) {
      console.error('Error updating start date:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to update start date. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsUpdatingStartDate(false);
    }
  }, [editingAssignment, user?.id, supabase, toast]);

  const handleAddPastVessel = useCallback(async (data: PastVesselFormValues) => {
    if (!user?.id || !allVessels) return;
    if (!canAddVessel) {
      toast({
        title: 'Vessel limit reached',
        description: 'Crew Free includes up to 3 vessels. Upgrade to Crew Paid to add another vessel.',
        variant: 'destructive',
      });
      return;
    }

    setIsSavingPastVessel(true);

    try {
      const startDate = startOfDay(data.startDate);
      const endDate = endOfDay(data.endDate);

      // Check for overlapping dates with other vessels
      const newDateRange = eachDayOfInterval({ start: startDate, end: endDate });
      const newDatesSet = new Set(newDateRange.map(d => format(d, 'yyyy-MM-dd')));
      
      // Check each vessel for overlaps
      for (const vessel of allVessels) {
        if (vessel.id === data.vesselId) continue; // Skip the vessel we're adding to
        
        const existingLogs = await getVesselStateLogs(supabase, vessel.id, user.id);
        
        // Check for overlaps
        const overlappingDates = existingLogs
          .filter(log => newDatesSet.has(log.date))
          .map(log => parse(log.date, 'yyyy-MM-dd', new Date()));
        
        if (overlappingDates.length > 0) {
          const vesselName = vessel.name;
          const overlapCount = overlappingDates.length;
          
          // Sort dates to get first and last
          overlappingDates.sort((a, b) => a.getTime() - b.getTime());
          const firstOverlap = format(overlappingDates[0], 'MMM d, yyyy');
          const lastOverlap = format(overlappingDates[overlappingDates.length - 1], 'MMM d, yyyy');
          
          const dateRangeText = overlapCount === 1 
            ? firstOverlap
            : overlapCount === 2
            ? `${firstOverlap} and ${lastOverlap}`
            : `${firstOverlap} through ${lastOverlap} (${overlapCount} days)`;
          
          toast({
            title: "Date Conflict Detected",
            description: `You cannot be on two vessels at the same time. The selected date range overlaps with ${overlapCount} day${overlapCount > 1 ? 's' : ''} you've already logged for "${vesselName}" (${dateRangeText}). Please adjust your dates to avoid conflicts.`,
            variant: "destructive",
          });
          setIsSavingPastVessel(false);
          return;
        }
      }

      // Create vessel assignment without creating state logs
      // Users will manually add state logs for specific dates later
      const startDateStr = format(startDate, 'yyyy-MM-dd');
      const endDateStr = format(endDate, 'yyyy-MM-dd');
      
      await createVesselAssignment(supabase, {
        userId: user.id,
        vesselId: data.vesselId,
        startDate: startDateStr,
        endDate: endDateStr,
        position: null,
      });
      
      track('vessel_added', { source: 'past_service' });
      toast({ 
        title: 'Past Vessel Added', 
        description: `Vessel assignment created from ${format(startDate, 'PPP')} to ${format(endDate, 'PPP')}. You can now manually add state logs for specific dates.` 
      });
      
      // Refresh data
      const newLogs = new Map<string, StateLog[]>();
      const serviceRecords: SeaServiceRecord[] = [];
      
      await Promise.all(allVessels.map(async (vessel) => {
        const [logs, seaService] = await Promise.all([
          getVesselStateLogs(supabase, vessel.id, user.id),
          getVesselSeaService(supabase, user.id, vessel.id)
        ]);
        
        if (logs && logs.length > 0) {
          newLogs.set(vessel.id, logs);
        }
        if (seaService && seaService.length > 0) {
          serviceRecords.push(...seaService);
        }
      }));

      setVesselStateLogs(newLogs);
      setAllSeaService(serviceRecords);

      // Reset form and close dialog
      pastVesselForm.reset();
      setIsAddPastVesselDialogOpen(false);
    } catch (error: any) {
      console.error('Error adding past vessel:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to add past vessel. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsSavingPastVessel(false);
    }
  }, [user?.id, allVessels, supabase, toast, pastVesselForm, canAddVessel]);

  // Handler to open captaincy request dialog
  const handleOpenCaptaincyDialog = useCallback((vesselId: string) => {
    setRequestingCaptaincyVesselId(vesselId);
    setCaptaincyDocumentUrls(['']);
    setIsCaptaincyDialogOpen(true);
  }, []);

  // Handler to add document URL
  const handleAddCaptaincyDocumentUrl = () => {
    setCaptaincyDocumentUrls([...captaincyDocumentUrls, '']);
  };

  // Handler to remove document URL
  const handleRemoveCaptaincyDocumentUrl = (index: number) => {
    if (captaincyDocumentUrls.length > 1) {
      setCaptaincyDocumentUrls(captaincyDocumentUrls.filter((_, i) => i !== index));
    }
  };

  // Handler to update document URL
  const handleCaptaincyDocumentUrlChange = (index: number, value: string) => {
    const newUrls = [...captaincyDocumentUrls];
    newUrls[index] = value;
    setCaptaincyDocumentUrls(newUrls);
  };

  // Handler to request captaincy
  const handleRequestCaptaincy = useCallback(async () => {
    if (!user?.id || !isCaptain || !requestingCaptaincyVesselId) return;
    
    // Filter out empty URLs
    const validDocuments = captaincyDocumentUrls.filter(url => url.trim() !== '');

    if (validDocuments.length === 0) {
      toast({
        title: 'Documents Required',
        description: 'Please provide at least one supporting document URL to prove your captaincy of this vessel.',
        variant: 'destructive',
      });
      return;
    }
    
    setIsRequestingCaptaincy(true);
    
    try {
      // Use API route to bypass RLS and avoid recursion issues
      const response = await fetch('/api/vessel-claim-requests/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vesselId: requestingCaptaincyVesselId,
          requestedRole: 'captain',
          userId: user.id, // Pass userId from authenticated user
          supportingDocuments: validDocuments,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        if (result.code === '23505') { // Unique violation
          toast({
            title: 'Request Already Exists',
            description: 'You have already submitted a captaincy request for this vessel.',
            variant: 'destructive',
          });
        } else {
          throw new Error(result.message || result.error || 'Failed to submit captaincy request');
        }
      } else {
        const data = result.request;
        console.log('[CAPTAINCY REQUEST] Successfully created request:', data);
        console.log('[CAPTAINCY REQUEST] Request status:', data.status, 'vesselId:', requestingCaptaincyVesselId);
        toast({
          title: 'Captaincy Request Submitted',
          description: 'Your request for vessel captaincy has been submitted and is pending approval.',
        });
        
        // Update local state immediately with the correct status
        setCaptaincyRequests(prev => {
          const newMap = new Map(prev);
          // Ensure status is lowercase to match our checks
          const status = (data.status || 'pending').toLowerCase();
          newMap.set(requestingCaptaincyVesselId, { id: data.id, status });
          console.log('[CAPTAINCY REQUEST] Updated local state. Map now has:', Array.from(newMap.entries()));
          console.log('[CAPTAINCY REQUEST] For vessel', requestingCaptaincyVesselId, 'status is:', status);
          return newMap;
        });
        
        // Close dialog and reset form
        setIsCaptaincyDialogOpen(false);
        setCaptaincyDocumentUrls(['']);
        setRequestingCaptaincyVesselId(null);
        
        // Refetch after a brief delay to ensure database is updated
        setTimeout(() => {
          console.log('[CAPTAINCY REQUEST] Refetching requests after creation...');
          fetchCaptaincyRequests();
        }, 300);
      }
    } catch (error: any) {
      console.error('Error requesting captaincy:', error);
      console.error('Error details:', {
        message: error.message,
        error,
      });
      toast({
        title: 'Error',
        description: error.message || 'Failed to submit captaincy request. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsRequestingCaptaincy(false);
    }
  }, [user?.id, isCaptain, toast, fetchCaptaincyRequests, requestingCaptaincyVesselId, captaincyDocumentUrls]);

  return (
    <div className="flex flex-col gap-6">
      {isAdmin ? (
        <>
          <div className="flex flex-col gap-4 border-b border-border pb-5">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Ship className="h-3.5 w-3.5" />
                <span>Platform</span>
                <span className="text-border">/</span>
                <span className="text-foreground">Vessels</span>
              </div>
              <h1 className="text-xl font-medium tracking-tight text-foreground">
                Vessels
              </h1>
              <p className="max-w-2xl text-sm text-muted-foreground">
                Platform directory of every vessel. Search, filter, and edit
                records.
              </p>
            </div>
          </div>
          <AdminVesselsTable
            vessels={allVessels ?? []}
            isLoading={isLoadingVessels || isLoadingProfile}
            crewCounts={vesselCrewCounts}
            pastCounts={vesselPastPeopleCounts}
            subscribedIds={subscribedVesselIds}
            managers={vesselManagers}
            onEdit={(vessel) => {
              setAdminEditVessel(vessel);
              setAdminEditVesselOpen(true);
            }}
            onDelete={(vessel) => setVesselToDelete(vessel)}
            onViewActiveCrew={(vessel) =>
              setPeopleDialog({
                vesselId: vessel.id,
                vesselName: vessel.name,
                kind: 'active',
              })
            }
            onViewPastCrew={(vessel) =>
              setPeopleDialog({
                vesselId: vessel.id,
                vesselName: vessel.name,
                kind: 'past',
              })
            }
          />
        </>
      ) : (
        <>
      {/* Header Section */}
      <div className="space-y-2">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="space-y-1">
            <h1 className="text-3xl font-bold tracking-tight">My Vessels</h1>
            <p className="text-muted-foreground">
              Manage your vessels, view history, and track your service time.
            </p>
            {vesselLimit != null && (
              <p className="text-xs text-muted-foreground">
                Crew Free includes up to {vesselLimit} vessels.
                {!canAddVessel ? ' Upgrade to Crew Paid to add another vessel.' : ''}
              </p>
            )}
                </div>
          <div className="flex flex-wrap items-center gap-2">
            <Dialog open={isAddPastVesselDialogOpen} onOpenChange={(open) => {
              setIsAddPastVesselDialogOpen(open);
              if (!open) {
                setVesselSearchTerm('');
                setIsVesselSearchOpen(false);
              }
            }}>
              <DialogTrigger asChild>
                <Button className="rounded-xl" disabled={!canAddVessel}>
                  <PlusCircle className="mr-2 h-4 w-4" />
                  Add Vessel Service
                </Button>
              </DialogTrigger>
            </Dialog>
          </div>
        </div>
        
        <div className="flex flex-wrap items-center gap-4">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input 
              placeholder="Filter vessels..."
              className="pl-8 rounded-xl"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
            <Button 
              variant={layout === 'table' ? 'secondary' : 'ghost'} 
              size="icon" 
              onClick={() => {
                if (layout !== 'table') track('vessels_tab_switched', { tab: 'table' });
                setLayout('table');
              }} 
              className="h-8 w-8 rounded-xl"
            >
              <List className="h-4 w-4"/>
            </Button>
            <Button 
              variant={layout === 'card' ? 'secondary' : 'ghost'} 
              size="icon" 
              onClick={() => {
                if (layout !== 'card') track('vessels_tab_switched', { tab: 'card' });
                setLayout('card');
              }} 
              className="h-8 w-8 rounded-xl"
            >
              <LayoutGrid className="h-4 w-4"/>
            </Button>
          </div>
        </div>
        <Separator />
      </div>

      {isLoading ? (
        layout === 'card' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {Array.from({ length: 3 }).map((_, i) => <VesselSummarySkeleton key={i} />)}
          </div>
        ) : (
          <Card className="rounded-xl border">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[50px]"></TableHead>
                      <TableHead>Vessel Name</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Crew Count</TableHead>
                      <TableHead className="whitespace-nowrap">Past (people)</TableHead>
                      {isAdmin && <TableHead>Official</TableHead>}
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell colSpan={6 + (isAdmin ? 1 : 0)} className="h-24 text-center">
                        <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        )
      ) : (() => {
        console.log('[VESSELS PAGE RENDER] filteredVessels.length:', filteredVessels.length, 'filteredVessels:', filteredVessels);
        console.log('[VESSELS PAGE RENDER] isLoading:', isLoading, 'isLoadingVessels:', isLoadingVessels, 'isLoadingProfile:', isLoadingProfile);
        return filteredVessels.length > 0;
      })() ? (
        layout === 'card' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {vesselSummaries.map((vessel) => {
              const fullVessel = allVessels?.find((v) => v.id === vessel.id) ?? null;
              return (
                <VesselSummaryCard
                  key={vessel.id}
                  vesselSummary={vessel}
                  onResumeService={handleResumeVessel}
                  showResumeButton={!isAdmin && !vessel.isCurrent && canResumeVessel}
                  isResuming={resumingVesselId === vessel.id}
                  onDelete={(vesselId, vesselName) => setVesselToDelete({ id: vesselId, name: vesselName })}
                  showDeleteButton={true}
                  isSubscribed={subscribedVesselIds.has(vessel.id)}
                  onAdminEdit={
                    isAdmin && fullVessel
                      ? () => {
                          setAdminEditVessel(fullVessel);
                          setAdminEditVesselOpen(true);
                        }
                      : undefined
                  }
                  onViewActiveCrew={
                    (vesselCrewCounts.get(vessel.id) ?? 0) > 0
                      ? () =>
                          setPeopleDialog({
                            vesselId: vessel.id,
                            vesselName: vessel.name,
                            kind: 'active',
                          })
                      : undefined
                  }
                  onViewPastCrew={
                    (vesselPastPeopleCounts.get(vessel.id) ?? 0) > 0
                      ? () =>
                          setPeopleDialog({
                            vesselId: vessel.id,
                            vesselName: vessel.name,
                            kind: 'past',
                          })
                      : undefined
                  }
                  activeCrewCount={vesselCrewCounts.get(vessel.id) ?? 0}
                  pastCrewCount={vesselPastPeopleCounts.get(vessel.id) ?? 0}
                />
              );
            })}
          </div>
        ) : (
      <Card className="rounded-xl border dark:shadow-md transition-shadow dark:hover:shadow-lg">
        <CardContent className="p-0">
                <div className="overflow-x-auto">
                <Table>
                    <TableHeader>
                        <TableRow>
                                <TableHead className="w-[50px]"></TableHead>
                        <TableHead>Vessel Name</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Crew Count</TableHead>
                        <TableHead className="whitespace-nowrap">Past (people)</TableHead>
                        {isAdmin && <TableHead>Official</TableHead>}
                      <TableHead>Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                    {(() => {
                      console.log('[VESSELS TABLE RENDER] About to map filteredVessels. Length:', filteredVessels.length);
                      console.log('[VESSELS TABLE RENDER] filteredVessels:', filteredVessels);
                      return filteredVessels.map((vessel) => {
                        console.log('[VESSELS TABLE RENDER] Mapping vessel:', vessel.id, vessel.name);
                            const isCurrent = currentUserProfile?.activeVesselId === vessel.id;
                                const logs = vesselStateLogs.get(vessel.id) || [];
                                const totalDays = logs.length;
                                const isExpanded = expandedVesselId === vessel.id;
                                const vesselRaw = allVessels?.find(v => v.id === vessel.id);
                      const vesselData = vesselRaw as any;
                      
                      // Calculate days on board from assignment (for non-admin users)
                      // For admin users, get crew count instead
                      const assignment = vesselAssignments.get(vessel.id);
                      let daysOnBoard: number | null = null;
                      if (!isAdmin && assignment) {
                        const startDate = parse(assignment.startDate, 'yyyy-MM-dd', new Date());
                        const endDate = assignment.endDate 
                          ? parse(assignment.endDate, 'yyyy-MM-dd', new Date())
                          : new Date(); // Use today if no end date
                        const daysDiff = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
                        daysOnBoard = Math.max(0, daysDiff); // Ensure non-negative
                      }
                      // Use crew count from vessel_assignments for all users
                      const crewCount = vesselCrewCounts.get(vessel.id) ?? 0;
                      const pastPeopleCount = vesselPastPeopleCounts.get(vessel.id) ?? 0;
                      if (isAdmin && vessel.id === '5ae35be5-d0dc-4666-9114-bb08e5bdfb12') {
                        console.log('[VESSELS TABLE] Crew count for Flying Fox:', {
                          vesselId: vessel.id,
                          crewCount,
                          vesselCrewCountsSize: vesselCrewCounts.size,
                          vesselCrewCountsEntries: Array.from(vesselCrewCounts.entries()),
                          hasKey: vesselCrewCounts.has(vessel.id),
                          getValue: vesselCrewCounts.get(vessel.id),
                          allEntries: Array.from(vesselCrewCounts.entries()).map(([id, count]) => ({ id, count }))
                        });
                      }
                      
                      const request = captaincyRequests.get(vessel.id);
                      // Normalize status to lowercase for comparison (handle both string and null/undefined)
                      const requestStatus = request?.status ? String(request.status).toLowerCase().trim() : null;
                      const hasPendingRequest = requestStatus === 'pending';
                      const hasApprovedRequest = requestStatus === 'approved';
                      const hasRejectedRequest = requestStatus === 'rejected';

                      // Debug logging for captains - always log to help debug
                      if (isCaptain) {
                        console.log('[VESSEL ROW]', {
                          vesselName: vessel.name,
                          vesselId: vessel.id,
                          request: request,
                          requestStatus: requestStatus,
                          hasPendingRequest,
                          hasApprovedRequest,
                          hasRejectedRequest,
                          isCaptain: isCaptain,
                          allRequestsKeys: Array.from(captaincyRequests.keys()),
                          allRequestsEntries: Array.from(captaincyRequests.entries()),
                          requestForThisVessel: captaincyRequests.get(vessel.id)
                        });
                        
                        // Log specifically for the vessel with the approved request
                        if (vessel.id === '29b6fa31-08ed-41e1-81b9-999e59926a31') {
                          console.log('[VESSEL ROW DEBUG] Vessel with approved request:', {
                            vesselId: vessel.id,
                            vesselName: vessel.name,
                            requestFromMap: captaincyRequests.get(vessel.id),
                            requestStatus: requestStatus,
                            hasApprovedRequest,
                            willRenderBadge: isCaptain && hasApprovedRequest
                          });
                        }
                      }

                            return (
                                    <React.Fragment key={vessel.id}>
                                        <TableRow 
                                            className="hover:bg-muted/30 transition-colors cursor-pointer"
                                            onClick={() => setExpandedVesselId(isExpanded ? null : vessel.id)}
                                        >
                                            <TableCell className="w-[50px]">
                                                <ChevronDown 
                                                    className={cn(
                                                        "h-4 w-4 text-muted-foreground transition-transform duration-200",
                                                        isExpanded && "rotate-180"
                                                    )}
                                                />
                                            </TableCell>
                                    <TableCell className="font-medium">
                                                <div className="flex items-center gap-2">
                                                  {vessel.name}
                                                  {subscribedVesselIds.has(vessel.id) && (
                                                    <Badge
                                                      variant="default"
                                                      className="bg-emerald-600 hover:bg-emerald-700 text-white border-0 gap-1 px-1.5 h-5 text-[10px]"
                                                      title="Vessel manager has an active subscription"
                                                    >
                                                      <CreditCard className="h-3 w-3" />
                                                      Subscribed
                                                    </Badge>
                                                  )}
                                                </div>
                                    </TableCell>
                                    <TableCell>
                                                <Badge variant="outline" className="font-normal">
                                        {vesselTypes.find(t => t.value === vessel.type)?.label || vessel.type}
                                                </Badge>
                                    </TableCell>
                                            <TableCell
                                              className="text-muted-foreground"
                                              onClick={(e) => {
                                                if (crewCount <= 0) return;
                                                e.stopPropagation();
                                                setPeopleDialog({
                                                  vesselId: vessel.id,
                                                  vesselName: vessel.name,
                                                  kind: 'active',
                                                });
                                              }}
                                            >
                                              {crewCount > 0 ? (
                                                <button
                                                  type="button"
                                                  className="text-left font-medium text-foreground underline-offset-2 hover:underline hover:text-primary"
                                                >
                                                  {crewCount}{' '}
                                                  {crewCount === 1 ? 'crew member' : 'crew members'}
                                                </button>
                                              ) : (
                                                '—'
                                              )}
                                            </TableCell>
                                            <TableCell
                                              className="text-muted-foreground tabular-nums"
                                              onClick={(e) => {
                                                if (pastPeopleCount <= 0) return;
                                                e.stopPropagation();
                                                setPeopleDialog({
                                                  vesselId: vessel.id,
                                                  vesselName: vessel.name,
                                                  kind: 'past',
                                                });
                                              }}
                                            >
                                              {pastPeopleCount > 0 ? (
                                                <button
                                                  type="button"
                                                  className="text-left font-medium text-foreground underline-offset-2 hover:underline hover:text-primary"
                                                >
                                                  {pastPeopleCount}
                                                </button>
                                              ) : (
                                                '—'
                                              )}
                                            </TableCell>
                                            {isAdmin && (
                                              <TableCell>
                                                {(() => {
                                                  const isOfficial = (vesselData as any)?.is_official === true || (vesselData as any)?.is_official === 'true';
                                                  const hasManager = (vesselData as any)?.vessel_manager_id || (vesselData as any)?.vesselManagerId;
                                                  if (isOfficial && hasManager) {
                                                    return (
                                                      <Badge variant="default" className="bg-blue-600 hover:bg-blue-700 text-white border-0">
                                                        <ShieldCheck className="mr-1 h-3 w-3" />
                                                        Official
                                                      </Badge>
                                                    );
                                                  }
                                                  return <span className="text-muted-foreground">—</span>;
                                                })()}
                                              </TableCell>
                                            )}
                            <TableCell onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center gap-2 flex-wrap">
                                {isAdmin && vesselRaw ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="rounded-lg"
                                    onClick={() => {
                                      setAdminEditVessel(vesselRaw);
                                      setAdminEditVesselOpen(true);
                                    }}
                                  >
                                    <Edit className="mr-2 h-4 w-4" />
                                    Edit
                                  </Button>
                                ) : null}
                                {!isAdmin && !isCurrent && canResumeVessel && !request && (
                                  <Button
                                    onClick={() => handleResumeVessel(vessel.id)}
                                    disabled={resumingVesselId === vessel.id}
                                    variant="outline"
                                    size="sm"
                                    className="rounded-lg"
                                  >
                                    {resumingVesselId === vessel.id ? (
                                      <>
                                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                        Resuming...
                                      </>
                                    ) : (
                                      <>
                                        <PlayCircle className="mr-2 h-4 w-4" />
                                        Resume
                                      </>
                                    )}
                                  </Button>
                                )}
                                {!isAdmin && isCaptain && !hasPendingRequest && !hasApprovedRequest && !hasRejectedRequest && (
                                  <Button
                                    onClick={() => handleOpenCaptaincyDialog(vessel.id)}
                                    variant="outline"
                                    size="sm"
                                    className="rounded-lg"
                                    title="Request captaincy for this vessel"
                                  >
                                        <ShieldCheck className="mr-2 h-4 w-4" />
                                        Request Captaincy
                                  </Button>
                                )}
                                <Button
                                  onClick={() => setVesselToDelete({ id: vessel.id, name: vessel.name })}
                                  disabled={isDeleting}
                                  variant="destructive"
                                  size="sm"
                                  className="rounded-xl"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                                        </TableRow>
                                        {isExpanded && (
                                            <TableRow>
                              <TableCell colSpan={6 + (isAdmin ? 1 : 0)} className="bg-background/40 p-0">
                                                    <div className="px-6 py-6">
                                                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                                                            {/* Identification Section */}
                                                            <div className="space-y-4 pr-4 md:pr-6">
                                                                <h4 className="text-sm font-semibold text-foreground">Identification</h4>
                                                                <div className="space-y-3">
                                                                    <div className="flex justify-between items-center py-1">
                                                                        <span className="text-sm text-muted-foreground">IMO Number</span>
                                                                        <span className="text-sm font-medium">{vessel.officialNumber || vesselData?.imo || '—'}</span>
                                                                    </div>
                                                                    <div className="flex justify-between items-center py-1">
                                                                        <span className="text-sm text-muted-foreground">MMSI</span>
                                                                        <span className="text-sm font-medium">{vesselData?.mmsi || '—'}</span>
                                                                    </div>
                                                                    {vesselData?.call_sign && (
                                                                        <div className="flex justify-between items-center py-1">
                                                                            <span className="text-sm text-muted-foreground">Call Sign</span>
                                                                            <span className="text-sm font-medium">{vesselData.call_sign}</span>
                                                                        </div>
                                                                    )}
                                                                    {vesselData?.flag && (
                                                                        <div className="flex justify-between items-center py-1">
                                                                            <span className="text-sm text-muted-foreground">Flag</span>
                                                                            <span className="text-sm font-medium">{vesselData.flag}</span>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </div>

                                                            {/* Dimensions Section */}
                                                            <div className="space-y-4 pl-0 md:pl-4 md:border-l border-border/50 pr-4 md:pr-6 lg:pr-8">
                                                                <h4 className="text-sm font-semibold text-foreground">Dimensions</h4>
                                                                <div className="space-y-3">
                                                                    <div className="flex justify-between items-center py-1">
                                                                        <span className="text-sm text-muted-foreground">Length</span>
                                                                        <span className="text-sm font-medium">
                                                                            {vesselData?.length_m
                                                                                ? `${vesselData.length_m} m`
                                                                                : '—'}
                                                                        </span>
                                                                    </div>
                                                                    {vesselData?.beam && (
                                                                        <div className="flex justify-between items-center py-1">
                                                                            <span className="text-sm text-muted-foreground">Beam</span>
                                                                            <span className="text-sm font-medium">{vesselData.beam} m</span>
                                                                        </div>
                                                                    )}
                                                                    {vesselData?.draft && (
                                                                        <div className="flex justify-between items-center py-1">
                                                                            <span className="text-sm text-muted-foreground">Draft</span>
                                                                            <span className="text-sm font-medium">{vesselData.draft} m</span>
                                                                        </div>
                                                                    )}
                                                                    <div className="flex justify-between items-center py-1">
                                                                        <span className="text-sm text-muted-foreground">Gross Tonnage</span>
                                                                        <span className="text-sm font-medium">
                                                                            {vesselData?.gross_tonnage || vesselData?.grossTonnage 
                                                                                ? `${vesselData?.gross_tonnage || vesselData?.grossTonnage} GT`
                                                                                : '—'}
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                            </div>

                                                            {/* Vessel Information Section */}
                                                            <div className="space-y-4 pl-0 md:pl-4 md:border-l border-border/50">
                                                                <h4 className="text-sm font-semibold text-foreground">Information</h4>
                                                                <div className="space-y-3">
                                                                    <div className="flex justify-between items-center py-1">
                                                                        <span className="text-sm text-muted-foreground">Vessel Type</span>
                                                                        <span className="text-sm font-medium">
                                                                            {vesselTypes.find(t => t.value === vessel.type)?.label || vessel.type}
                                                                        </span>
                                                                    </div>
                                                                    <div className="flex justify-between items-center py-1">
                                                                        <span className="text-sm text-muted-foreground">Added to System</span>
                                                                        <span className="text-sm font-medium">
                                                                            {vesselData?.created_at 
                                                                                ? format(new Date(vesselData.created_at), 'MMM d, yyyy')
                                                                                : '—'}
                                                                        </span>
                                                                    </div>
                                                                    {(() => {
                                                                        const assignment = vesselAssignments.get(vessel.id);
                                                                        if (assignment) {
                                                                            return (
                                                                                <>
                                                                                    <div className="flex justify-between items-center py-1">
                                                                                        <span className="text-sm text-muted-foreground">Join Date</span>
                                                                                        <div className="flex items-center gap-2">
                                                                                            <span className="text-sm font-medium">
                                                                                                {format(parse(assignment.startDate, 'yyyy-MM-dd', new Date()), 'MMM d, yyyy')}
                                                                                            </span>
                                                                                            {(() => {
                                                                                                const fullAssignment = allVesselAssignments.find(
                                                                                                    a => a.vesselId === vessel.id && a.id === assignment.assignmentId
                                                                                                );
                                                                                                return fullAssignment ? (
                                                                                                    <Button
                                                                                                        variant="ghost"
                                                                                                        size="sm"
                                                                                                        className="h-5 w-5 p-0"
                                                                                                        onClick={() => {
                                                                                                            setEditingAssignment({ vesselId: vessel.id, assignment: fullAssignment });
                                                                                                            setIsEditStartDateDialogOpen(true);
                                                                                                        }}
                                                                                                        title="Edit join date"
                                                                                                    >
                                                                                                        <Edit className="h-3 w-3" />
                                                                                                    </Button>
                                                                                                ) : null;
                                                                                            })()}
                                                                                        </div>
                                                                </div>
                                                                                    {assignment.endDate && (
                                                                                        <div className="flex justify-between items-center py-1">
                                                                                            <span className="text-sm text-muted-foreground">Leave Date</span>
                                                                                            <span className="text-sm font-medium">
                                                                                                {format(parse(assignment.endDate, 'yyyy-MM-dd', new Date()), 'MMM d, yyyy')}
                                                                                            </span>
                                                                                        </div>
                                                                                    )}
                                                                                </>
                                                                            );
                                                                        }
                                                                        return null;
                                                                    })()}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </div>
                                    </TableCell>
                                </TableRow>
                                        )}
                                    </React.Fragment>
                      );
                    });
                    })()}
                    </TableBody>
                </Table>
                </div>
            </CardContent>
        </Card>
        )
      ) : (
        <Card className="rounded-xl border shadow-sm">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <div className="h-16 w-16 rounded-full bg-muted flex items-center justify-center mb-4">
              <Ship className="h-8 w-8 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-semibold mb-2">No Vessels Found</h3>
            <p className="text-sm text-muted-foreground max-w-md">
              {searchTerm 
                ? `No vessels match "${searchTerm}". Try adjusting your search.`
                : isAdmin
                  ? "No vessels found in the system."
                  : "You haven't logged any vessel time yet. Start by adding a vessel and logging your first service."}
            </p>
          </CardContent>
        </Card>
      )}
        </>
      )}

      {/* Add Past Vessel Dialog */}
      <Dialog open={isAddPastVesselDialogOpen} onOpenChange={(open) => {
        setIsAddPastVesselDialogOpen(open);
        if (!open) {
          setVesselSearchTerm('');
          setIsVesselSearchOpen(false);
        }
      }}>
        <DialogContent className="sm:max-w-[600px] rounded-xl">
          <DialogHeader>
            <DialogTitle>Add Vessel Service</DialogTitle>
            <DialogDescription>
              Add vessel service by selecting a vessel and dates. You can manually add state logs for specific dates later.
            </DialogDescription>
          </DialogHeader>
          <Form {...pastVesselForm}>
            <form onSubmit={pastVesselForm.handleSubmit(handleAddPastVessel)} className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="space-y-6">
                  <FormField
                    control={pastVesselForm.control}
                    name="vesselId"
                    render={({ field }) => {
                      const selectedVessel = allVessels?.find(v => v.id === field.value);
                      return (
                        <FormItem>
                          <FormLabel>Vessel</FormLabel>
                          <FormControl>
                            <Popover open={isVesselSearchOpen} onOpenChange={setIsVesselSearchOpen}>
                              <PopoverTrigger asChild>
                                <Button
                                  variant="outline"
                                  role="combobox"
                                  className={cn(
                                    "w-full justify-between rounded-lg",
                                    !field.value && "text-muted-foreground"
                                  )}
                                  disabled={isLoadingVessels}
                                >
                                  {field.value
                                    ? selectedVessel?.name || "Select vessel..."
                                    : "Search for a vessel..."}
                                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                </Button>
                              </PopoverTrigger>
                              <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                                <div className="p-2 border-b bg-muted/30">
                                  <Input
                                    placeholder="Search vessels..."
                                    value={vesselSearchTerm}
                                    onChange={(e) => {
                                      setVesselSearchTerm(e.target.value);
                                      setIsVesselSearchOpen(true);
                                    }}
                                    className="h-9 bg-background"
                                    autoFocus
                                  />
                                </div>
                                <div className="max-h-[300px] overflow-y-auto">
                                  {isSearchingVessels ? (
                                    <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                                      Searching...
                                    </div>
                                  ) : vesselSearchResults.length > 0 ? (
                                    vesselSearchResults.map((vessel) => (
                                      <button
                                        key={vessel.id}
                                        onClick={() => {
                                          field.onChange(vessel.id);
                                          setIsVesselSearchOpen(false);
                                          setVesselSearchTerm('');
                                        }}
                                        className="relative flex w-full cursor-pointer select-none items-center rounded-sm px-3 py-2 text-sm outline-none hover:bg-accent hover:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                                      >
                                        <Check
                                          className={cn(
                                            "mr-2 h-4 w-4",
                                            field.value === vessel.id ? "opacity-100" : "opacity-0"
                                          )}
                                        />
                                        <div className="flex-1">
                                          <div className="font-medium">{vessel.name}</div>
                                          {vessel.type && (
                                            <div className="text-xs text-muted-foreground">{vessel.type}</div>
                                          )}
                                        </div>
                                      </button>
                                    ))
                                  ) : vesselSearchTerm.length >= 2 ? (
                                    <div className="px-2 py-1">
                                      <button
                                        onClick={() => {
                                          // Pre-fill the add vessel dialog and open it
                                          addVesselForm.setValue('name', vesselSearchTerm);
                                          setIsVesselSearchOpen(false);
                                          setIsAddVesselDialogOpen(true);
                                        }}
                                        className="relative flex w-full cursor-pointer select-none items-center rounded-md px-3 py-2.5 text-sm outline-none hover:bg-primary/10 hover:text-primary focus:bg-primary/10 focus:text-primary border border-dashed border-primary/50 transition-colors"
                                      >
                                        <PlusCircle className="mr-2 h-4 w-4 text-primary" />
                                        <span className="font-medium">Create new vessel: <span className="text-primary">{vesselSearchTerm}</span></span>
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                                      Type at least 2 characters to search vessels
                                    </div>
                                  )}
                                </div>
                              </PopoverContent>
                            </Popover>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      );
                    }}
                  />
                  <FormField
                    control={pastVesselForm.control}
                    name="startDate"
                    render={({ field }) => (
                      <FormItem className="flex flex-col">
                        <FormLabel>Start Date</FormLabel>
                        <Popover>
                          <PopoverTrigger asChild>
                            <FormControl>
                              <Button
                                variant="outline"
                                className={cn(
                                  "w-full pl-3 text-left font-normal rounded-lg",
                                  !field.value && "text-muted-foreground"
                                )}
                              >
                                {field.value ? (
                                  format(field.value, "PPP")
                                ) : (
                                  <span>Pick a start date</span>
                                )}
                                <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                              </Button>
                            </FormControl>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0" align="start">
                            <Calendar
                              mode="single"
                              selected={field.value}
                              onSelect={field.onChange}
                              disabled={(date) => date > new Date()}
                              initialFocus
                            />
                          </PopoverContent>
                        </Popover>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={pastVesselForm.control}
                    name="endDate"
                    render={({ field }) => (
                      <FormItem className="flex flex-col">
                        <FormLabel>End Date</FormLabel>
                        <Popover>
                          <PopoverTrigger asChild>
                            <FormControl>
                              <Button
                                variant="outline"
                                className={cn(
                                  "w-full pl-3 text-left font-normal rounded-lg",
                                  !field.value && "text-muted-foreground"
                                )}
                              >
                                {field.value ? (
                                  format(field.value, "PPP")
                                ) : (
                                  <span>Pick an end date</span>
                                )}
                                <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                              </Button>
                            </FormControl>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0" align="start">
                            <Calendar
                              mode="single"
                              selected={field.value}
                              onSelect={field.onChange}
                              disabled={(date) => {
                                if (date > new Date()) return true;
                                const startDate = pastVesselForm.getValues('startDate');
                                return startDate ? date < startDate : false;
                              }}
                              initialFocus
                            />
                          </PopoverContent>
                        </Popover>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>
              <DialogFooter className="pt-4 gap-2">
                <DialogClose asChild>
                  <Button type="button" variant="ghost" className="rounded-xl">Cancel</Button>
                </DialogClose>
                <Button type="submit" disabled={isSavingPastVessel} className="rounded-lg">
                  {isSavingPastVessel && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Add Past Vessel
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Add Vessel Dialog (from search) */}
      <Dialog open={isAddVesselDialogOpen} onOpenChange={setIsAddVesselDialogOpen}>
        <DialogContent className="sm:max-w-[500px] rounded-xl">
          <DialogHeader>
            <DialogTitle>Create New Vessel</DialogTitle>
            <DialogDescription>
              Create a new vessel to add to your service history.
            </DialogDescription>
          </DialogHeader>
          <Form {...addVesselForm}>
            <form onSubmit={addVesselForm.handleSubmit(handleCreateVesselFromSearch)} className="space-y-4 py-4">
              <FormField
                control={addVesselForm.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Vessel Name</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g., M/Y Odyssey" {...field} className="rounded-lg" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={addVesselForm.control}
                name="type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Vessel Type</FormLabel>
                    <FormControl>
                      <SearchableSelect
                        options={vesselTypes}
                        value={field.value}
                        onValueChange={field.onChange}
                        placeholder="Select a vessel type"
                        searchPlaceholder="Search vessel types..."
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={addVesselForm.control}
                name="officialNumber"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Official Number (Optional)</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g., IMO 1234567" {...field} className="rounded-lg" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter className="pt-4 gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setIsAddVesselDialogOpen(false);
                    addVesselForm.reset();
                  }}
                  className="rounded-xl"
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isSavingVessel} className="rounded-xl">
                  {isSavingVessel && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Create Vessel
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Captaincy Request Dialog */}
      <Dialog open={isCaptaincyDialogOpen} onOpenChange={(open) => {
        setIsCaptaincyDialogOpen(open);
        if (!open) {
          setCaptaincyDocumentUrls(['']);
          setRequestingCaptaincyVesselId(null);
        }
      }}>
        <DialogContent className="sm:max-w-[600px] rounded-xl">
          <DialogHeader>
            <DialogTitle>Request Vessel Captaincy</DialogTitle>
            <DialogDescription>
              Provide supporting documents (URLs to certificates, licenses, contracts, or other relevant documents) to prove you are the captain of this vessel.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Supporting Documents (URLs)</Label>
              {captaincyDocumentUrls.map((url, index) => (
                <div key={index} className="flex gap-2">
                  <Input
                    type="url"
                    placeholder="https://example.com/document.pdf"
                    value={url}
                    onChange={(e) => handleCaptaincyDocumentUrlChange(index, e.target.value)}
                    className="rounded-lg"
                  />
                  {captaincyDocumentUrls.length > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => handleRemoveCaptaincyDocumentUrl(index)}
                      className="rounded-lg"
                    >
                      <XCircle className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddCaptaincyDocumentUrl}
                className="w-full rounded-lg"
              >
                <PlusCircle className="mr-2 h-4 w-4" />
                Add Another Document
              </Button>
              <p className="text-xs text-muted-foreground">
                Provide at least one document URL that proves you are the captain of this vessel (e.g., employment contract, captain's license, vessel registration).
              </p>
            </div>
            <DialogFooter className="pt-4 gap-2">
              <DialogClose asChild>
                <Button type="button" variant="ghost" className="rounded-xl">Cancel</Button>
              </DialogClose>
              <Button 
                type="button" 
                onClick={handleRequestCaptaincy} 
                disabled={isRequestingCaptaincy}
                className="rounded-lg"
              >
                {isRequestingCaptaincy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Submit Request
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!vesselToDelete} onOpenChange={(open) => !open && setVesselToDelete(null)}>
        <AlertDialogContent className="rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Vessel Data?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to permanently delete all data for <strong>{vesselToDelete?.name}</strong>? This action cannot be undone and will remove all logged days and states for this vessel.
              {vesselToDelete && currentUserProfile?.activeVesselId === vesselToDelete.id && (
                <span className="block mt-2 text-destructive font-medium">
                  Warning: This is your currently active vessel. Deleting it will also clear your active vessel status.
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting} className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => vesselToDelete && handleDeleteVessel(vesselToDelete.id, vesselToDelete.name)}
              disabled={isDeleting}
              className="rounded-lg bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete Permanently
                </>
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Active / past crew people list */}
      <Dialog
        open={!!peopleDialog}
        onOpenChange={(open) => {
          if (!open) setPeopleDialog(null);
        }}
      >
        <DialogContent className="sm:max-w-[520px] rounded-xl">
          <DialogHeader>
            <DialogTitle>
              {peopleDialog?.kind === 'active' ? 'Active crew' : 'Past crew'}
              {peopleDialog ? ` — ${peopleDialog.vesselName}` : ''}
            </DialogTitle>
            <DialogDescription>
              {peopleDialog?.kind === 'active'
                ? 'People currently assigned to this vessel.'
                : 'People with an ended assignment on this vessel.'}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto space-y-2 py-2">
            {(() => {
              if (!peopleDialog) return null;
              const list =
                peopleDialog.kind === 'active'
                  ? vesselActivePeople.get(peopleDialog.vesselId) ?? []
                  : vesselPastPeople.get(peopleDialog.vesselId) ?? [];
              if (list.length === 0) {
                return (
                  <p className="text-sm text-muted-foreground py-6 text-center">
                    No {peopleDialog.kind === 'active' ? 'active' : 'past'} crew found.
                  </p>
                );
              }
              return list.map((person) => (
                <div
                  key={person.userId}
                  className="flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    {isAdmin ? (
                      <Link
                        href={`/dashboard/users/${person.userId}`}
                        className="font-medium text-sm hover:underline text-foreground"
                        onClick={() => setPeopleDialog(null)}
                      >
                        {person.name}
                      </Link>
                    ) : (
                      <p className="font-medium text-sm">{person.name}</p>
                    )}
                    {person.email && (
                      <p className="text-xs text-muted-foreground truncate">{person.email}</p>
                    )}
                    {(person.position || person.role) && (
                      <p className="text-xs text-muted-foreground">
                        {[person.position, person.role].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                  <div className="text-right text-xs text-muted-foreground shrink-0 tabular-nums">
                    {person.startDate && (
                      <p>
                        {format(parse(person.startDate, 'yyyy-MM-dd', new Date()), 'MMM d, yyyy')}
                        {person.endDate
                          ? ` – ${format(parse(person.endDate, 'yyyy-MM-dd', new Date()), 'MMM d, yyyy')}`
                          : ' – present'}
                      </p>
                    )}
                  </div>
                </div>
              ));
            })()}
          </div>
          <DialogFooter>
            <Button variant="outline" className="rounded-xl" onClick={() => setPeopleDialog(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AdminVesselEditDialog
        open={adminEditVesselOpen}
        onOpenChange={(open) => {
          setAdminEditVesselOpen(open);
          if (!open) setAdminEditVessel(null);
        }}
        vessel={adminEditVessel}
        onSaved={() => setVesselsRefresh((n) => n + 1)}
      />

      {/* Edit Start Date Dialog */}
      <EditStartDateDialog
        isOpen={isEditStartDateDialogOpen}
        onOpenChange={setIsEditStartDateDialogOpen}
        assignment={editingAssignment?.assignment}
        vessel={allVessels?.find(v => v.id === editingAssignment?.vesselId)}
        onUpdate={handleUpdateStartDate}
        isUpdating={isUpdatingStartDate}
      />
    </div>
  );
}

// Edit Start Date Dialog Component
function EditStartDateDialog({
  isOpen,
  onOpenChange,
  assignment,
  vessel,
  onUpdate,
  isUpdating,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  assignment: VesselAssignment | undefined;
  vessel: Vessel | undefined;
  onUpdate: (date: Date) => void;
  isUpdating: boolean;
}) {
  const [editStartDate, setEditStartDate] = useState<Date | undefined>(undefined);

  useEffect(() => {
    if (assignment && isOpen) {
      setEditStartDate(parse(assignment.startDate, 'yyyy-MM-dd', new Date()));
    }
  }, [assignment, isOpen]);

  if (!assignment || !vessel) return null;

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Edit Join Date</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="start-date">Join Date</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    !editStartDate && "text-muted-foreground"
                  )}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {editStartDate ? format(editStartDate, 'PPP') : 'Pick a date'}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={editStartDate}
                  onSelect={(date) => date && setEditStartDate(date)}
                  disabled={(date) => isAfter(date, new Date())}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
            <p className="text-xs text-muted-foreground">
              Select the correct date you joined {vessel.name}
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isUpdating}
            >
              Cancel
            </Button>
            <Button
              onClick={() => editStartDate && onUpdate(editStartDate)}
              disabled={isUpdating || !editStartDate}
            >
              {isUpdating ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Updating...
                </>
              ) : (
                'Update Date'
              )}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
    