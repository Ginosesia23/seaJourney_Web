'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useUser, useSupabase } from '@/supabase';
import { useDoc } from '@/supabase/database';
import { useCollection } from '@/supabase/database';
import { format as formatDate, differenceInDays } from 'date-fns';
import { FileText, Loader2, Calendar, ChevronRight, Clock, Download, CheckCircle2, Send, ShieldCheck, Table2, LayoutTemplate, Sparkles, Eye, ExternalLink, UserRoundPen, AlertTriangle, RotateCcw, Navigation } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Calendar as CalendarComponent } from '@/components/ui/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  DocumentCrewPicker,
  type DocumentCrewOption,
} from '@/components/dashboard/document-crew-picker';
import { toast } from '@/hooks/use-toast';
import Link from 'next/link';
import type { UserProfile, Vessel, VesselGeneratedTestimonial, StateLog, Testimonial } from '@/lib/types';
import { getVesselStateLogs } from '@/supabase/database/queries';
import { useFeatureFlags } from '@/hooks/use-feature-flags';
import { VesselPremiumFeatureGate } from '@/components/dashboard/vessel-premium-feature-gate';
import { notifyCrewOfDocumentCreated } from '@/lib/notify-crew-document-created';
import {
  buildAndGenerateNavWatchApplication,
  navWatchApplicationDefaultValues,
  type NavWatchApplicationFormValues,
} from '@/lib/nav-watch-application';
import {
  getVesselCalculationCategory,
  isAllDaysExceptLeaveCountAsSea,
  VESSEL_CALCULATION_CATEGORY_LABELS,
} from '@/lib/vessel-calculation-categories';
import { computeSeaTimeInDateRange } from '@/lib/sea-time-in-range';
import {
  generateTestimonialPDF,
  generateMCADeckhandTestimonial,
  generateMCAOfficerTestimonial,
  generateProofOfServicePDF,
  generateSeaServiceBreakdownPDF,
  generateCustomDocumentPDF,
  type TestimonialPDFFormat,
  type TestimonialPDFOutput,
  type TestimonialPDFData,
} from '@/lib/pdf-generator';
import { generatePosVerificationCode } from '@/lib/proof-of-service/verification-code';
import {
  composeCustomDocumentFallback,
  customDocumentNeedsSeaTime,
  CUSTOM_DOCUMENT_PURPOSES,
  getCustomDocumentPreset,
  type CustomDocumentFacts,
  type CustomDocumentInclude,
  type CustomDocumentComposeResult,
} from '@/lib/custom-document';
import { requestCaptainSignoff, notifyLinkedCaptain } from '@/lib/testimonial-signoff';
import { cn } from '@/lib/utils';
import { vesselHasCrewDataAccess } from '@/lib/crew-join-approval';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CustomTemplatesTab } from '@/components/document-scanner/custom-templates-tab';
import {
  templateHasDateRangedCalculation,
  type VesselDocumentTemplate,
} from '@/lib/vessel-document-templates';
import {
  fillScannedDocument,
  downloadBlob,
  type FillableField,
} from '@/lib/fill-scanned-document';

type DocCrewDetails = {
  firstName: string;
  lastName: string;
  position: string;
  dateOfBirth: string;
  dischargeBookNumber: string;
  nationality: string;
  mobile: string;
};

const EMPTY_DOC_CREW_DETAILS: DocCrewDetails = {
  firstName: '',
  lastName: '',
  position: '',
  dateOfBirth: '',
  dischargeBookNumber: '',
  nationality: '',
  mobile: '',
};

type MissingDocFieldKey =
  | 'firstName'
  | 'lastName'
  | 'dateOfBirth'
  | 'dischargeBookNumber';

const MISSING_DOC_FIELD_LABELS: Record<MissingDocFieldKey, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  dateOfBirth: 'Date of birth',
  dischargeBookNumber: 'Discharge book number',
};

function detailsFromProfile(p: UserProfile | null | undefined): DocCrewDetails {
  if (!p) return { ...EMPTY_DOC_CREW_DETAILS };
  const raw = p as UserProfile & { date_of_birth?: string | null; discharge_book_number?: string | null };
  return {
    firstName: p.firstName || '',
    lastName: p.lastName || '',
    position: p.position || '',
    dateOfBirth: String(raw.dateOfBirth || raw.date_of_birth || '').slice(0, 10),
    dischargeBookNumber: p.dischargeBookNumber || raw.discharge_book_number || '',
    nationality: p.nationality || '',
    mobile: p.mobile || '',
  };
}

const DOCUMENT_TYPES = [
  {
    value: 'testimonial',
    label: 'Sea service testimonial',
    description: 'Official sea service for captain sign-off',
    icon: FileText,
  },
  {
    value: 'proof_of_service',
    label: 'Proof of service',
    description: 'Confirm employment and the period served',
    icon: ShieldCheck,
  },
  {
    value: 'nav_watch',
    label: 'Nav Watch application',
    description: 'MCA Watch Rating / Able Seafarer Deck (MSF 4371)',
    icon: Navigation,
  },
  {
    value: 'sea_service_breakdown',
    label: 'Sea service breakdown',
    description: 'Day counts to fill other forms',
    icon: Table2,
  },
  {
    value: 'custom',
    label: 'Custom document',
    description: 'Employment, visa, or reference letter from this vessel’s records',
    icon: Sparkles,
  },
] as const;

const INITIAL_CUSTOM_PRESET = getCustomDocumentPreset('employment');

export default function DocumentsGeneratorPage() {
  const { user } = useUser();
  const { supabase, session } = useSupabase();
  const { data: currentUserProfileRaw, isLoading: isLoadingProfile } = useDoc<UserProfile>('users', user?.id);
  const currentUserProfile = useMemo(() => {
    if (!currentUserProfileRaw) return null;
    const p = currentUserProfileRaw as any;
    return {
      ...currentUserProfileRaw,
      activeVesselId: p.active_vessel_id ?? p.activeVesselId,
      role: p.role ?? 'crew',
    } as UserProfile;
  }, [currentUserProfileRaw]);

  const { isEnabled: isFeatureEnabled } = useFeatureFlags();
  const hasPremiumPlusTier = isFeatureEnabled('vessel_document_generator');

  const { data: vesselsCollection } = useCollection<Vessel>('vessels_public_identity');
  const activeVesselId = currentUserProfile?.role === 'vessel' ? (currentUserProfile as any).active_vessel_id ?? (currentUserProfile as any).activeVesselId : null;
  const vessel = useMemo(() => 
    vesselsCollection?.find((v: any) => v.id === activeVesselId),
    [vesselsCollection, activeVesselId]
  );

  const [crewList, setCrewList] = useState<DocumentCrewOption[]>([]);
  const [loadingCrew, setLoadingCrew] = useState(true);
  const [documentType, setDocumentType] = useState<string>('testimonial');
  const [selectedCrewId, setSelectedCrewId] = useState<string>('');
  const [navWatchCertificateType, setNavWatchCertificateType] = useState<
    NavWatchApplicationFormValues['certificate_type']
  >(navWatchApplicationDefaultValues.certificate_type);
  const [navWatchPaymentRegion, setNavWatchPaymentRegion] = useState<
    NonNullable<NavWatchApplicationFormValues['paymentRegion']> | ''
  >(navWatchApplicationDefaultValues.paymentRegion ?? '');
  const [isSavingNavWatch, setIsSavingNavWatch] = useState(false);
  const [documentStartDate, setDocumentStartDate] = useState<Date | undefined>(undefined);
  const [documentEndDate, setDocumentEndDate] = useState<Date | undefined>(undefined);
  const [isCalculating, setIsCalculating] = useState(false);
  const [calculatedSeaTime, setCalculatedSeaTime] = useState<{
    totalDays: number;
    atSeaDays: number;
    standbyDays: number;
    yardDays: number;
    leaveDays: number;
    underwayDays: number;
    atAnchorDays: number;
    inPortDays: number;
    otherDays?: number;
    isOfficer: boolean;
    standbyPeriodsForPdf?: Array<{ passageStartDate: string; passageEndDate: string; standbyDays: number }>;
    /** Data source used for this calculation: 'crew' | 'vessel' */
    dataSource: 'crew' | 'vessel';
  } | null>(null);
  const [selectedDataSource, setSelectedDataSource] = useState<'crew' | 'vessel' | null>(null);
  const [accessRequestStatus, setAccessRequestStatus] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [activeCaptain, setActiveCaptain] = useState<{ id: string; name: string } | null>(null);
  const [selectedNewDocFormat, setSelectedNewDocFormat] = useState<TestimonialPDFFormat>('mca');
  const [sendTestimonialByEmailOpen, setSendTestimonialByEmailOpen] = useState(false);
  const [sendTestimonialByEmailValue, setSendTestimonialByEmailValue] = useState('');
  const [isSendingToCaptain, setIsSendingToCaptain] = useState(false);
  const [isSendingTestimonialByEmail, setIsSendingTestimonialByEmail] = useState(false);
  const [generatingPDF, setGeneratingPDF] = useState<string | null>(null);
  const [isSavingProofOfService, setIsSavingProofOfService] = useState(false);
  const [generatingProofOfServicePDF, setGeneratingProofOfServicePDF] = useState(false);
  const [generatingBreakdownPDF, setGeneratingBreakdownPDF] = useState(false);
  const [generatingCustomPDF, setGeneratingCustomPDF] = useState(false);
  const [documentPreviewUrl, setDocumentPreviewUrl] = useState<string | null>(null);
  const [documentPreviewLoading, setDocumentPreviewLoading] = useState(false);
  const [documentPreviewError, setDocumentPreviewError] = useState<string | null>(null);
  const documentPreviewUrlRef = useRef<string | null>(null);
  const documentPreviewGenRef = useRef(0);
  const [customTitle, setCustomTitle] = useState(INITIAL_CUSTOM_PRESET.title);
  const [customPurpose, setCustomPurpose] = useState<string>(INITIAL_CUSTOM_PRESET.value);
  const [customInstructions, setCustomInstructions] = useState('');
  const [customInclude, setCustomInclude] = useState<CustomDocumentInclude>(
    INITIAL_CUSTOM_PRESET.include,
  );
  const [customLetterTitle, setCustomLetterTitle] = useState(INITIAL_CUSTOM_PRESET.title);
  const [customLetterRecipient, setCustomLetterRecipient] = useState(
    INITIAL_CUSTOM_PRESET.recipientLine ?? 'To whom it may concern',
  );
  const [customLetterIntro, setCustomLetterIntro] = useState('');
  const [customLetterClosing, setCustomLetterClosing] = useState('');
  const [customLetterDirty, setCustomLetterDirty] = useState(false);
  const [rewritingCustomLetter, setRewritingCustomLetter] = useState(false);
  const [leavePeriods, setLeavePeriods] = useState<Array<{ startDate: string; endDate: string }>>([]);
  const [leavePeriodsFromLogs, setLeavePeriodsFromLogs] = useState<Array<{ startDate: string; endDate: string; notes?: string }>>([]);
  const [docCrewDetails, setDocCrewDetails] = useState<DocCrewDetails>(EMPTY_DOC_CREW_DETAILS);
  const [savingCrewDetails, setSavingCrewDetails] = useState(false);

  // Top-level page tab. Only two tabs now — the AI Scanner has been
  // folded into the Form Builder tab (scanning is triggered inline when
  // the user starts a new form).
  const [pageTab, setPageTab] = useState<'generator' | 'custom-templates'>('generator');

  // Form-builder templates available on this vessel. We list them alongside
  // the built-in document types in the Document type dropdown so vessel
  // managers can generate a custom form straight from the Generator tab.
  const [formTemplates, setFormTemplates] = useState<VesselDocumentTemplate[]>([]);
  const [isGeneratingTemplate, setIsGeneratingTemplate] = useState(false);

  const selectedCrew = useMemo(
    () => crewList.find((c) => c.profile.id === selectedCrewId) ?? null,
    [crewList, selectedCrewId]
  );

  useEffect(() => {
    if (!selectedCrew) {
      setDocCrewDetails({ ...EMPTY_DOC_CREW_DETAILS });
      return;
    }
    const fromProfile = detailsFromProfile(selectedCrew.profile);
    setDocCrewDetails({
      ...fromProfile,
      position:
        selectedCrew.assignment.position ||
        selectedCrew.positionLabel ||
        fromProfile.position ||
        '',
    });
  }, [selectedCrew?.profile.id, selectedCrew?.assignment.id]);

  /** Required-for-document fields that are still empty on the saved profile. */
  const missingDocFieldKeys = useMemo((): MissingDocFieldKey[] => {
    if (!selectedCrew) return [];
    const saved = detailsFromProfile(selectedCrew.profile);
    const missing: MissingDocFieldKey[] = [];
    if (!saved.firstName.trim()) missing.push('firstName');
    if (!saved.lastName.trim()) missing.push('lastName');
    if (!saved.dateOfBirth) missing.push('dateOfBirth');
    if (!saved.dischargeBookNumber.trim()) missing.push('dischargeBookNumber');
    return missing;
  }, [selectedCrew]);

  const resolvedCrewName = useMemo(() => {
    const fromDetails = [docCrewDetails.firstName, docCrewDetails.lastName].filter(Boolean).join(' ').trim();
    return fromDetails || selectedCrew?.profile.username || 'Crew member';
  }, [docCrewDetails.firstName, docCrewDetails.lastName, selectedCrew?.profile.username]);

  useEffect(() => {
    if (currentUserProfile?.role !== 'vessel' && currentUserProfile?.role !== 'admin') return;
    const vesselId = currentUserProfile.role === 'vessel' ? activeVesselId : null;
    if (!vesselId && currentUserProfile.role === 'vessel') {
      setCrewList([]);
      setLoadingCrew(false);
      return;
    }
    if (currentUserProfile.role === 'admin') {
      setCrewList([]);
      setLoadingCrew(false);
      return;
    }
    if (!session?.access_token) {
      setCrewList([]);
      setLoadingCrew(false);
      return;
    }
    let cancelled = false;
    setLoadingCrew(true);
    (async () => {
      try {
        // Service-role API so past members are included. Client RLS on users
        // historically only exposed profiles with end_date IS NULL.
        const res = await fetch(
          `/api/vessel-crew/list?vesselId=${encodeURIComponent(vesselId!)}`,
          { headers: { Authorization: `Bearer ${session.access_token}` } },
        );
        if (!res.ok) {
          if (!cancelled) setCrewList([]);
          return;
        }
        const data = (await res.json()) as { crew?: DocumentCrewOption[] };
        if (!cancelled) setCrewList(Array.isArray(data.crew) ? data.crew : []);
      } catch {
        if (!cancelled) setCrewList([]);
      } finally {
        if (!cancelled) setLoadingCrew(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.access_token, currentUserProfile?.role, activeVesselId]);

  // Deep-link from Manage Crew: /dashboard/documents?type=nav_watch&crewId=…
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const type = params.get('type');
    const crewId = params.get('crewId');
    if (type && DOCUMENT_TYPES.some((t) => t.value === type)) {
      setDocumentType(type);
    }
    if (crewId && crewList.some((c) => c.profile.id === crewId)) {
      setSelectedCrewId(crewId);
    }
  }, [crewList]);

  // Pull the list of form-builder templates for this vessel so we can offer
  // them in the "Document type" dropdown. Premium+ only.
  useEffect(() => {
    if (!hasPremiumPlusTier || !activeVesselId || !session?.access_token) {
      setFormTemplates([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/document-templates?vesselId=${encodeURIComponent(activeVesselId)}`,
          { headers: { Authorization: `Bearer ${session.access_token}` } },
        );
        if (!res.ok) {
          if (!cancelled) setFormTemplates([]);
          return;
        }
        const data = await res.json();
        if (!cancelled) setFormTemplates(data.templates ?? []);
      } catch {
        if (!cancelled) setFormTemplates([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hasPremiumPlusTier, activeVesselId, session?.access_token]);

  useEffect(() => {
    if (hasPremiumPlusTier) return;
    if (documentType.startsWith('template:')) {
      setDocumentType('testimonial');
      setCalculatedSeaTime(null);
    }
    if (pageTab === 'custom-templates') {
      setPageTab('generator');
    }
  }, [hasPremiumPlusTier, documentType, pageTab]);

  const activeFormTemplate = useMemo(() => {
    if (!documentType.startsWith('template:')) return null;
    const id = documentType.slice('template:'.length);
    return formTemplates.find((t) => t.id === id) ?? null;
  }, [documentType, formTemplates]);

  // A template needs a date range (and therefore sea-time calculation)
  // whenever ANY of:
  //   - one of its fields is bound to a service-period / day-count
  //     profile key, OR
  //   - any calculated field references a date-range-scoped site value
  //     (totalDays, atSeaDays, etc.) — added with the new "site values"
  //     calculation source.
  // Mirrors the logic in the Form Builder tab's Use dialog.
  const templateNeedsSeaTime = useMemo(() => {
    if (!activeFormTemplate) return false;
    const seaTimeKeys = new Set([
      'servicePeriodStart',
      'servicePeriodEnd',
      'totalDays',
      'atSeaDays',
      'standbyDays',
      'yardDays',
      'leaveDays',
    ]);
    if (
      activeFormTemplate.fields.some(
        (f) => f.profileKey && seaTimeKeys.has(f.profileKey),
      )
    ) {
      return true;
    }
    return templateHasDateRangedCalculation(activeFormTemplate.fields);
  }, [activeFormTemplate]);

  const customNeedsSeaTime =
    documentType === 'custom' && customDocumentNeedsSeaTime(customInclude);

  const applyCustomPurpose = (purpose: string) => {
    const preset = getCustomDocumentPreset(purpose);
    setCustomPurpose(preset.value);
    setCustomTitle(preset.title);
    setCustomInclude(preset.include);
    setCustomLetterDirty(false);
  };

  useEffect(() => {
    setCustomLetterDirty(false);
  }, [selectedCrewId]);

  const previousDocumentTypeRef = useRef(documentType);
  useEffect(() => {
    const prev = previousDocumentTypeRef.current;
    previousDocumentTypeRef.current = documentType;
    if (prev !== 'custom' && documentType === 'custom' && documentPreviewUrlRef.current) {
      URL.revokeObjectURL(documentPreviewUrlRef.current);
      documentPreviewUrlRef.current = null;
      setDocumentPreviewUrl(null);
    }
  }, [documentType]);

  useEffect(() => {
    if (!selectedCrewId || !currentUserProfile?.activeVesselId || !user?.id) {
      setAccessRequestStatus(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const assignmentActive = !selectedCrew?.assignment?.endDate;
      let joinApproved = false;
      if (assignmentActive && currentUserProfile.role === 'vessel') {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (token) {
          const seatsRes = await fetch(
            `/api/vessel-seats?vesselId=${encodeURIComponent(activeVesselId)}`,
            { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
          );
          const seatsBody = await seatsRes.json().catch(() => ({}));
          if (seatsRes.ok && Array.isArray(seatsBody.seats)) {
            joinApproved = seatsBody.seats.some(
              (seat: { userId?: string; billable?: boolean }) =>
                seat.userId === selectedCrewId && seat.billable,
            );
          }
        }
      }
      const { data } = await supabase
        .from('vessel_sea_time_access_requests')
        .select('status')
        .eq('vessel_user_id', currentUserProfile.id)
        .eq('crew_user_id', selectedCrewId)
        .eq('vessel_id', activeVesselId)
        .eq('status', 'approved')
        .maybeSingle();
      const allowed = vesselHasCrewDataAccess({
        assignmentActive,
        joinApproved,
        accessRequestApproved: data?.status === 'approved',
      });
      if (!cancelled) setAccessRequestStatus(allowed ? 'approved' : data?.status ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, selectedCrewId, selectedCrew?.assignment?.endDate, currentUserProfile?.id, currentUserProfile?.role, activeVesselId, user?.id]);

  // Fetch manual leave periods for selected crew
  useEffect(() => {
    if (!selectedCrewId || !activeVesselId) {
      setLeavePeriods([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/crew-leave-periods?crewUserId=${encodeURIComponent(selectedCrewId)}&vesselId=${encodeURIComponent(activeVesselId)}`
        );
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data.leavePeriods?.length) {
          setLeavePeriods(data.leavePeriods.map((p: { startDate: string; endDate: string }) => ({ startDate: p.startDate, endDate: p.endDate })));
        } else if (!cancelled) {
          setLeavePeriods([]);
        }
      } catch {
        if (!cancelled) setLeavePeriods([]);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedCrewId, activeVesselId]);

  // Fetch leave periods from logs when crew has approved access (so we can show presets from their data)
  useEffect(() => {
    if (
      accessRequestStatus !== 'approved' ||
      !selectedCrewId ||
      !user?.id ||
      currentUserProfile?.role !== 'vessel' ||
      !activeVesselId ||
      !selectedCrew?.assignment?.startDate
    ) {
      setLeavePeriodsFromLogs([]);
      return;
    }
    const rangeStart = selectedCrew.assignment.startDate;
    const rangeEnd =
      selectedCrew.assignment.endDate ?? formatDate(new Date(), 'yyyy-MM-dd');
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({
          crewUserId: selectedCrewId,
          vesselUserId: user.id,
          rangeStart,
          rangeEnd,
          vesselId: activeVesselId,
        });
        const res = await fetch(`/api/vessel-sea-time-access/sea-time-data?${params.toString()}`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data.leavePeriodsFromLogs?.length) {
          setLeavePeriodsFromLogs(data.leavePeriodsFromLogs);
        } else if (!cancelled) {
          setLeavePeriodsFromLogs([]);
        }
      } catch {
        if (!cancelled) setLeavePeriodsFromLogs([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    accessRequestStatus,
    selectedCrewId,
    selectedCrew?.assignment?.startDate,
    selectedCrew?.assignment?.endDate,
    user?.id,
    currentUserProfile?.role,
    activeVesselId,
  ]);

  const hasApprovedAccess = accessRequestStatus === 'approved';
  const effectiveDataSource = selectedDataSource ?? 'vessel';

  const getVesselDetails = (vesselId: string) =>
    vesselsCollection?.find((v: any) => v.id === vesselId) ?? null;

  // Preset date ranges: periods between leave (from manual leave + leave from logs when available)
  const availablePeriodsBetweenLeave = useMemo(() => {
    if (!selectedCrew?.assignment) return [];

    const allLeavePeriods: Array<{ startDate: string; endDate: string }> = [];
    leavePeriods.forEach((p) => allLeavePeriods.push({ startDate: p.startDate, endDate: p.endDate }));
    leavePeriodsFromLogs.forEach((p) => allLeavePeriods.push({ startDate: p.startDate, endDate: p.endDate }));
    if (allLeavePeriods.length === 0) return [];

    const sorted = [...allLeavePeriods].sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
    const normalize = (dateStr: string | null | undefined): Date => {
      if (!dateStr) return new Date(new Date().setHours(0, 0, 0, 0));
      const d = dateStr.includes('T') ? new Date(dateStr) : new Date(dateStr + 'T00:00:00');
      d.setHours(0, 0, 0, 0);
      return d;
    };
    const assignmentStart = normalize(selectedCrew.assignment.startDate);
    const assignmentEnd = normalize(selectedCrew.assignment.endDate ?? undefined);
    const today = new Date(new Date().setHours(0, 0, 0, 0));
    const effectiveEnd = assignmentEnd > today ? today : assignmentEnd;
    const periods: Array<{ startDate: Date; endDate: Date; label: string }> = [];

    const firstStart = normalize(sorted[0].startDate);
    if (assignmentStart < firstStart) {
      const periodEnd = new Date(firstStart);
      periodEnd.setDate(periodEnd.getDate() - 1);
      periodEnd.setHours(0, 0, 0, 0);
      if (periodEnd >= assignmentStart) {
        periods.push({
          startDate: assignmentStart,
          endDate: periodEnd,
          label: `Before first leave (${formatDate(assignmentStart, 'MMM dd')} - ${formatDate(periodEnd, 'MMM dd, yyyy')})`,
        });
      }
    }
    for (let i = 0; i < sorted.length - 1; i++) {
      const currentEnd = normalize(sorted[i].endDate);
      const nextStart = normalize(sorted[i + 1].startDate);
      const periodStart = new Date(currentEnd);
      periodStart.setDate(periodStart.getDate() + 1);
      periodStart.setHours(0, 0, 0, 0);
      const periodEnd = new Date(nextStart);
      periodEnd.setDate(periodEnd.getDate() - 1);
      periodEnd.setHours(0, 0, 0, 0);
      if (periodStart <= periodEnd) {
        periods.push({
          startDate: periodStart,
          endDate: periodEnd,
          label: `Between leave (${formatDate(periodStart, 'MMM dd')} - ${formatDate(periodEnd, 'MMM dd, yyyy')})`,
        });
      }
    }
    const lastEnd = normalize(sorted[sorted.length - 1].endDate);
    const afterStart = new Date(lastEnd);
    afterStart.setDate(afterStart.getDate() + 1);
    afterStart.setHours(0, 0, 0, 0);
    if (afterStart <= effectiveEnd) {
      periods.push({
        startDate: afterStart,
        endDate: effectiveEnd,
        label: `After last leave (${formatDate(afterStart, 'MMM dd')} - ${formatDate(effectiveEnd, 'MMM dd, yyyy')})`,
      });
    }
    return periods;
  }, [selectedCrew?.assignment, leavePeriods, leavePeriodsFromLogs]);

  // Proof of Service quick range: start on vessel → today (or end date if crew has left)
  const proofOfServiceFullRange = useMemo(() => {
    if (!selectedCrew?.assignment?.startDate) return null;
    const start = (() => {
      const s = selectedCrew.assignment.startDate;
      if (!s) return null;
      const d = s.includes('T') ? new Date(s) : new Date(s + 'T00:00:00');
      d.setHours(0, 0, 0, 0);
      return d;
    })();
    if (!start) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const endDateStr = selectedCrew.assignment.endDate;
    const end = endDateStr
      ? (() => {
          const d = endDateStr.includes('T') ? new Date(endDateStr) : new Date(endDateStr + 'T00:00:00');
          d.setHours(0, 0, 0, 0);
          return d > today ? today : d;
        })()
      : today;
    if (start > end) return null;
    return { startDate: start, endDate: end };
  }, [selectedCrew?.assignment?.startDate, selectedCrew?.assignment?.endDate]);

  useEffect(() => {
    const loadActiveCaptain = async () => {
      if (currentUserProfile?.role !== 'vessel' || !activeVesselId || !supabase) {
        setActiveCaptain(null);
        return;
      }
      try {
        const { data: signingAuthorities, error } = await supabase
          .from('vessel_signing_authorities')
          .select('captain_user_id, is_primary')
          .eq('vessel_id', activeVesselId)
          .is('end_date', null)
          .order('is_primary', { ascending: false })
          .limit(1);
        if (error || !signingAuthorities?.length) {
          // Fallback: vessel-linked captain (Vessel Roles) without waiting
          // for a separate claim — mirrors Crew page resolution.
          const { data: linkedRow } = await supabase
            .from('users')
            .select('id')
            .eq('managed_by_vessel_id', activeVesselId)
            .eq('role', 'captain')
            .limit(1)
            .maybeSingle();
          const linkedId = (linkedRow as { id?: string } | null)?.id || null;
          if (!linkedId) {
            setActiveCaptain(null);
            return;
          }
          const { data: captainUser } = await supabase
            .from('users')
            .select('first_name, last_name')
            .eq('id', linkedId)
            .maybeSingle();
          const name = captainUser
            ? [captainUser.first_name, captainUser.last_name].filter(Boolean).join(' ').trim() || 'Captain'
            : 'Captain';
          setActiveCaptain({ id: linkedId, name });
          return;
        }
        const captainId = signingAuthorities[0].captain_user_id;
        if (!captainId) {
          setActiveCaptain(null);
          return;
        }
        const { data: captainUser } = await supabase
          .from('users')
          .select('first_name, last_name')
          .eq('id', captainId)
          .maybeSingle();
        const name = captainUser
          ? [captainUser.first_name, captainUser.last_name].filter(Boolean).join(' ').trim() || 'Captain'
          : 'Captain';
        setActiveCaptain({ id: captainId, name });
      } catch {
        setActiveCaptain(null);
      }
    };
    loadActiveCaptain();
  }, [currentUserProfile?.role, activeVesselId, supabase]);

  const handleCalculateSeaTime = async () => {
    if (!selectedCrew || !activeVesselId || !documentStartDate || !documentEndDate) {
      toast({ title: 'Error', description: 'Please select a crew member and date range.', variant: 'destructive' });
      return;
    }
    if (documentStartDate > documentEndDate) {
      toast({ title: 'Error', description: 'Start date must be before end date.', variant: 'destructive' });
      return;
    }
    setIsCalculating(true);
    setCalculatedSeaTime(null);
    try {
      const startDateStr = formatDate(documentStartDate, 'yyyy-MM-dd');
      const endDateStr = formatDate(documentEndDate, 'yyyy-MM-dd');
      const assignmentStart = selectedCrew.assignment.startDate.slice(0, 10);
      const today = formatDate(new Date(), 'yyyy-MM-dd');
      const recordedAssignmentEnd = (
        selectedCrew.assignment.endDate ?? formatDate(new Date(), 'yyyy-MM-dd')
      ).slice(0, 10);
      const assignmentEnd =
        recordedAssignmentEnd < today ? recordedAssignmentEnd : today;
      if (startDateStr < assignmentStart || endDateStr > assignmentEnd) {
        toast({
          title: 'Date range outside service period',
          description: `Choose dates between ${assignmentStart} and ${assignmentEnd}, when this crew member was assigned to the vessel.`,
          variant: 'destructive',
        });
        return;
      }
      // Use crew or vessel logs according to selected data source (crew only when access approved)
      const useCrewLogs = hasApprovedAccess && effectiveDataSource === 'crew';
      const targetUserId = useCrewLogs ? selectedCrew.profile.id : (vessel as any)?.vessel_manager_id || currentUserProfile?.id;
      const logs = await getVesselStateLogs(supabase, activeVesselId, targetUserId);
      const filteredLogs = logs.filter((log) => log.date >= startDateStr && log.date <= endDateStr);
      if (filteredLogs.length === 0) {
        toast({
          title: 'No Data',
          description: 'No state logs found for the selected date range.',
          variant: 'destructive',
        });
        return;
      }
      let watchDates = new Set<string>();
      const position = (selectedCrew.profile.position ?? '').toLowerCase();
      const role = (selectedCrew.profile.role ?? '').toLowerCase();
      const officerPositions = [
        'captain', 'master', 'chief officer', 'first officer', 'first mate',
        'second officer', 'third officer', 'officer of the watch', 'oow', 'deck officer',
        'chief engineer', 'first engineer', 'second engineer', 'third engineer', 'fourth engineer',
      ];
      const isOfficer = role === 'captain' || role === 'admin' || officerPositions.some((op) => position.includes(op));
      if (isOfficer && selectedCrew.profile.id) {
        const { data: watchLogs } = await supabase
          .from('nav_watch_logs')
          .select('start_time')
          .eq('user_id', selectedCrew.profile.id)
          .eq('vessel_id', activeVesselId)
          .gte('start_time', `${startDateStr}T00:00:00`)
          .lte('start_time', `${endDateStr}T23:59:59`);
        watchLogs?.forEach((log: any) => watchDates.add(formatDate(new Date(log.start_time), 'yyyy-MM-dd')));
      }
      const category = getVesselCalculationCategory(vessel?.type ?? null);
      const result = computeSeaTimeInDateRange({
        filteredLogs,
        rangeStart: startDateStr,
        rangeEnd: endDateStr,
        useCrewLogs,
        vesselType: vessel?.type ?? null,
        watchDates,
        position: selectedCrew.profile.position ?? null,
        role: selectedCrew.profile.role ?? null,
      });
      setCalculatedSeaTime({
        totalDays: result.totalDays,
        atSeaDays: result.atSeaDays,
        standbyDays: result.standbyDays,
        yardDays: result.yardDays,
        leaveDays: result.leaveDays,
        underwayDays: result.underwayDays,
        atAnchorDays: result.atAnchorDays,
        inPortDays: result.inPortDays,
        otherDays: result.otherDays,
        isOfficer,
        standbyPeriodsForPdf: result.standbyPeriodsForPdf,
        dataSource: result.dataSource,
      });
      toast({
        title: 'Calculated',
        description: isAllDaysExceptLeaveCountAsSea(category)
          ? 'Sea time calculated for the selected range (commercial rules: all days onboard count except leave).'
          : 'Sea time calculated for the selected range.',
      });
    } catch (e) {
      console.error(e);
      toast({ title: 'Error', description: 'Failed to calculate sea time.', variant: 'destructive' });
    } finally {
      setIsCalculating(false);
    }
  };

  const saveTestimonialPayload = () => {
    if (!selectedCrew || !activeVesselId || !documentStartDate || !documentEndDate || !calculatedSeaTime) return null;
    const startDateStr = formatDate(documentStartDate, 'yyyy-MM-dd');
    const endDateStr = formatDate(documentEndDate, 'yyyy-MM-dd');
    const totalDays = calculatedSeaTime.totalDays;
    const standbyDaysToSave = Math.min(calculatedSeaTime.standbyDays, totalDays, calculatedSeaTime.atSeaDays);
    return {
      startDateStr,
      endDateStr,
      totalDays,
      standbyDaysToSave,
      testimonialToSave: {
        crew_user_id: selectedCrew.profile.id,
        vessel_id: activeVesselId,
        vessel_user_id: currentUserProfile!.id,
        start_date: startDateStr,
        end_date: endDateStr,
        total_days: totalDays,
        at_sea_days: calculatedSeaTime.atSeaDays,
        standby_days: standbyDaysToSave,
        yard_days: calculatedSeaTime.yardDays,
        leave_days: calculatedSeaTime.leaveDays,
        generated_by_name:
          currentUserProfile!.firstName && currentUserProfile!.lastName
            ? `${currentUserProfile!.firstName} ${currentUserProfile!.lastName}`
            : currentUserProfile!.email || 'Vessel Manager',
        generated_by_email: currentUserProfile!.email ?? null,
        data_source: (hasApprovedAccess ? (calculatedSeaTime?.dataSource ?? effectiveDataSource) : 'vessel') as 'crew' | 'vessel',
        notes: null,
        pdf_format: selectedNewDocFormat,
      },
    };
  };

  const buildUnsavedTestimonialPdfData = useCallback((): TestimonialPDFData | null => {
    if (!selectedCrew || !vessel || !documentStartDate || !documentEndDate || !calculatedSeaTime) {
      return null;
    }
    const startDateStr = formatDate(documentStartDate, 'yyyy-MM-dd');
    const endDateStr = formatDate(documentEndDate, 'yyyy-MM-dd');
    const totalDays = calculatedSeaTime.totalDays;
    const standbyDays = Math.min(
      calculatedSeaTime.standbyDays,
      totalDays,
      calculatedSeaTime.atSeaDays,
    );
    const nowIso = new Date().toISOString();
    const generatedByName =
      currentUserProfile?.firstName && currentUserProfile?.lastName
        ? `${currentUserProfile.firstName} ${currentUserProfile.lastName}`
        : currentUserProfile?.email || 'Vessel Manager';
    return {
      testimonial: {
        id: 'preview',
        start_date: startDateStr,
        end_date: endDateStr,
        total_days: totalDays,
        at_sea_days: calculatedSeaTime.atSeaDays,
        standby_days: standbyDays,
        yard_days: calculatedSeaTime.yardDays,
        leave_days: calculatedSeaTime.leaveDays,
        captain_name: generatedByName,
        captain_email: currentUserProfile?.email ?? null,
        captain_position: null,
        captain_signature: null,
        captain_comment_conduct: null,
        captain_comment_ability: null,
        captain_comment_general: null,
        official_body: null,
        official_reference: null,
        notes: null,
        testimonial_code: null,
        status: 'approved',
        signoff_used_at: null,
        approved_at: nowIso,
        created_at: nowIso,
        updated_at: nowIso,
      },
      userProfile: {
        firstName: docCrewDetails.firstName || selectedCrew.profile.firstName,
        lastName: docCrewDetails.lastName || selectedCrew.profile.lastName,
        username: selectedCrew.profile.username,
        email: selectedCrew.profile.email ?? '',
        dateOfBirth: docCrewDetails.dateOfBirth || null,
        position: docCrewDetails.position || selectedCrew.profile.position || null,
        dischargeBookNumber: docCrewDetails.dischargeBookNumber || null,
        mobile: docCrewDetails.mobile || (selectedCrew.profile as any).mobile || null,
        telephone: (selectedCrew.profile as any).telephone ?? null,
      },
      vessel: {
        name: vessel.name,
        type: vessel.type ?? null,
        officialNumber: (vessel as any).officialNumber ?? (vessel as any).imo ?? null,
        flag_state: (vessel as any).flag_state ?? (vessel as any).flag ?? null,
        length_m: (vessel as any).length_m ?? null,
        gross_tonnage: (vessel as any).gross_tonnage ?? null,
        call_sign: (vessel as any).call_sign ?? null,
        company_contact: (vessel as any).company_contact ?? null,
        stamp: (vessel as any).stamp ?? null,
      },
      captainProfile: null,
      companyDetails: {
        name: (vessel as any).management_company ?? null,
        address: (vessel as any).company_address ?? null,
        contactDetails: (vessel as any).company_contact ?? null,
      },
      standbyPeriods: calculatedSeaTime.standbyPeriodsForPdf?.length
        ? calculatedSeaTime.standbyPeriodsForPdf
        : undefined,
    };
  }, [
    selectedCrew,
    vessel,
    documentStartDate,
    documentEndDate,
    calculatedSeaTime,
    currentUserProfile,
    docCrewDetails,
  ]);

  useEffect(() => {
    const revoke = () => {
      if (documentPreviewUrlRef.current) {
        URL.revokeObjectURL(documentPreviewUrlRef.current);
        documentPreviewUrlRef.current = null;
      }
    };

    if (
      documentType !== 'testimonial' ||
      !calculatedSeaTime ||
      !selectedCrew ||
      !vessel ||
      !documentStartDate ||
      !documentEndDate
    ) {
      if (documentType === 'custom') {
        return;
      }
      documentPreviewGenRef.current += 1;
      revoke();
      setDocumentPreviewUrl(null);
      setDocumentPreviewLoading(false);
      setDocumentPreviewError(null);
      return;
    }

    const gen = ++documentPreviewGenRef.current;
    setDocumentPreviewLoading(true);
    setDocumentPreviewError(null);

    void (async () => {
      try {
        const data = buildUnsavedTestimonialPdfData();
        if (!data) throw new Error('Missing crew or vessel details');
        const format = selectedNewDocFormat;
        let blob: Blob | void;
        if (format === 'mca') {
          blob = calculatedSeaTime.isOfficer
            ? await generateMCAOfficerTestimonial(data, 'blob')
            : await generateMCADeckhandTestimonial(data, 'blob');
        } else {
          blob = await generateTestimonialPDF(data, format, 'blob');
        }
        if (gen !== documentPreviewGenRef.current) return;
        if (!(blob instanceof Blob)) throw new Error('Preview could not be built');
        const url = URL.createObjectURL(blob);
        revoke();
        documentPreviewUrlRef.current = url;
        setDocumentPreviewUrl(url);
      } catch (err) {
        if (gen !== documentPreviewGenRef.current) return;
        revoke();
        setDocumentPreviewUrl(null);
        setDocumentPreviewError(
          err instanceof Error ? err.message : 'Could not build document preview',
        );
      } finally {
        if (gen === documentPreviewGenRef.current) {
          setDocumentPreviewLoading(false);
        }
      }
    })();

    return () => {
      documentPreviewGenRef.current += 1;
    };
  }, [
    documentType,
    calculatedSeaTime,
    selectedCrew,
    vessel,
    documentStartDate,
    documentEndDate,
    selectedNewDocFormat,
    buildUnsavedTestimonialPdfData,
  ]);

  useEffect(() => {
    return () => {
      if (documentPreviewUrlRef.current) {
        URL.revokeObjectURL(documentPreviewUrlRef.current);
        documentPreviewUrlRef.current = null;
      }
    };
  }, []);

  const handleSaveCrewDocumentDetails = async () => {
    if (!selectedCrew || !session?.access_token) {
      toast({ title: 'Not signed in', description: 'Refresh and try again.', variant: 'destructive' });
      return;
    }
    setSavingCrewDetails(true);
    try {
      const res = await fetch('/api/crew-mca-details', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          crewUserId: selectedCrew.profile.id,
          firstName: docCrewDetails.firstName.trim() || null,
          lastName: docCrewDetails.lastName.trim() || null,
          position: docCrewDetails.position.trim() || null,
          dateOfBirth: docCrewDetails.dateOfBirth || null,
          dischargeBookNumber: docCrewDetails.dischargeBookNumber.trim() || null,
          nationality: docCrewDetails.nationality.trim() || null,
          mobile: docCrewDetails.mobile.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || json.details || 'Failed to save');
      const updated = json.profile || {};
      setCrewList((prev) =>
        prev.map((c) =>
          c.profile.id === selectedCrew.profile.id
            ? {
                ...c,
                profile: {
                  ...c.profile,
                  ...updated,
                  firstName: updated.first_name ?? docCrewDetails.firstName,
                  lastName: updated.last_name ?? docCrewDetails.lastName,
                  position: updated.position ?? docCrewDetails.position,
                  dateOfBirth: updated.date_of_birth ?? docCrewDetails.dateOfBirth,
                  dischargeBookNumber:
                    updated.discharge_book_number ?? docCrewDetails.dischargeBookNumber,
                  nationality: updated.nationality ?? docCrewDetails.nationality,
                  mobile: updated.mobile ?? docCrewDetails.mobile,
                },
              }
            : c,
        ),
      );
      toast({
        title: 'Crew details saved',
        description: 'These values are stored on the crew profile and used in generated documents.',
      });
    } catch (err: any) {
      toast({
        title: 'Could not save details',
        description: err?.message || 'Try again',
        variant: 'destructive',
      });
    } finally {
      setSavingCrewDetails(false);
    }
  };

  const handleSaveDocument = async () => {
    const payload = saveTestimonialPayload();
    if (!payload) {
      toast({ title: 'Error', description: 'Please select crew, dates, and calculate sea time first.', variant: 'destructive' });
      return;
    }
    setIsSaving(true);
    try {
      const { error: saveError } = await supabase
        .from('vessel_generated_testimonials')
        .insert(payload.testimonialToSave)
        .select()
        .single();
      if (saveError) throw saveError;
      toast({
        title: 'Success',
        description:
          'Document saved as verified documented sea service. It now counts toward this crew member\'s career sea time.',
      });
      setCalculatedSeaTime(null);
      setDocumentStartDate(undefined);
      setDocumentEndDate(undefined);
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message ?? 'Failed to save document.', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadPDF = async () => {
    const payload = saveTestimonialPayload();
    if (!payload || !vessel || !calculatedSeaTime) {
      toast({ title: 'Error', description: 'Please select crew, dates, and calculate sea time first.', variant: 'destructive' });
      return;
    }
    setGeneratingPDF('date-range');
    try {
      const { data: savedTestimonial, error: saveError } = await supabase
        .from('vessel_generated_testimonials')
        .insert(payload.testimonialToSave)
        .select()
        .single();
      if (saveError) throw saveError;
      const testimonial = savedTestimonial as VesselGeneratedTestimonial;
      const testimonialData = {
        testimonial: {
          id: testimonial.id,
          start_date: testimonial.start_date,
          end_date: testimonial.end_date,
          total_days: testimonial.total_days,
          at_sea_days: testimonial.at_sea_days,
          standby_days: testimonial.standby_days,
          yard_days: testimonial.yard_days,
          leave_days: testimonial.leave_days,
          captain_name: testimonial.generated_by_name,
          captain_email: testimonial.generated_by_email,
          captain_position: null,
          captain_signature: null,
          captain_comment_conduct: null,
          captain_comment_ability: null,
          captain_comment_general: null,
          official_body: null,
          official_reference: null,
          notes: null,
          testimonial_code: null,
          status: 'approved' as const,
          signoff_used_at: null,
          approved_at: testimonial.created_at,
          created_at: testimonial.created_at,
          updated_at: testimonial.updated_at,
        },
        userProfile: {
          firstName: docCrewDetails.firstName || selectedCrew!.profile.firstName,
          lastName: docCrewDetails.lastName || selectedCrew!.profile.lastName,
          username: selectedCrew!.profile.username,
          email: selectedCrew!.profile.email ?? '',
          dateOfBirth: docCrewDetails.dateOfBirth || null,
          position: docCrewDetails.position || selectedCrew!.profile.position || null,
          dischargeBookNumber: docCrewDetails.dischargeBookNumber || null,
          mobile: docCrewDetails.mobile || (selectedCrew!.profile as any).mobile || null,
          telephone: (selectedCrew!.profile as any).telephone ?? null,
        },
        vessel: {
          name: vessel.name,
          type: vessel.type ?? null,
          officialNumber: (vessel as any).officialNumber ?? (vessel as any).imo ?? null,
          flag_state: (vessel as any).flag_state ?? (vessel as any).flag ?? null,
          length_m: (vessel as any).length_m ?? null,
          gross_tonnage: (vessel as any).gross_tonnage ?? null,
          call_sign: (vessel as any).call_sign ?? null,
          company_contact: (vessel as any).company_contact ?? null,
        },
        captainProfile: null,
        companyDetails: {
          name: (vessel as any).management_company ?? null,
          address: (vessel as any).company_address ?? null,
          contactDetails: (vessel as any).company_contact ?? null,
        },
        standbyPeriods: calculatedSeaTime.standbyPeriodsForPdf?.length ? calculatedSeaTime.standbyPeriodsForPdf : undefined,
      };
      const format = selectedNewDocFormat;
      if (format === 'mca') {
        const receiptData = {
          documentId: testimonial.id,
          sjCode: null,
          documentType: 'testimonial' as const,
          generatedAt: new Date().toISOString(),
          generatedBy: {
            userId: currentUserProfile?.id,
            email: currentUserProfile?.email || undefined,
            name: testimonial.generated_by_name,
          },
        };
        if (calculatedSeaTime.isOfficer) {
          await generateMCAOfficerTestimonial({ ...testimonialData, receiptData }, 'download' as TestimonialPDFOutput);
        } else {
          await generateMCADeckhandTestimonial({ ...testimonialData, receiptData }, 'download' as TestimonialPDFOutput);
        }
      } else {
        const payload =
          format === 'amsa'
            ? {
                ...testimonialData,
                receiptData: {
                  documentId: testimonial.id,
                  sjCode: null,
                  documentType: 'testimonial' as const,
                  generatedAt: new Date().toISOString(),
                  generatedBy: {
                    userId: currentUserProfile?.id,
                    email: currentUserProfile?.email || undefined,
                    name: testimonial.generated_by_name,
                  },
                },
              }
            : testimonialData;

        await generateTestimonialPDF(payload, format, 'download');
      }
      toast({ title: 'Success', description: 'PDF generated and saved to the crew member\'s page.' });
      setCalculatedSeaTime(null);
      setDocumentStartDate(undefined);
      setDocumentEndDate(undefined);
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message ?? 'Failed to generate PDF.', variant: 'destructive' });
    } finally {
      setGeneratingPDF(null);
    }
  };

  const handleSaveProofOfService = async () => {
    if (!selectedCrew || !activeVesselId || !documentStartDate || !documentEndDate || !calculatedSeaTime || !vessel || !currentUserProfile) {
      toast({ title: 'Error', description: 'Please select crew, dates, and calculate sea time first.', variant: 'destructive' });
      return;
    }
    setIsSavingProofOfService(true);
    try {
      const startDateStr = formatDate(documentStartDate, 'yyyy-MM-dd');
      const endDateStr = formatDate(documentEndDate, 'yyyy-MM-dd');
      const totalDays = calculatedSeaTime.totalDays;
      const standbyCap = Math.min(calculatedSeaTime.standbyDays, totalDays, calculatedSeaTime.atSeaDays);
      const crewName = resolvedCrewName;
      const generatedByName = currentUserProfile.firstName && currentUserProfile.lastName
        ? `${currentUserProfile.firstName} ${currentUserProfile.lastName}`
        : currentUserProfile.email || 'Vessel Manager';
      const dataSource = (hasApprovedAccess ? (calculatedSeaTime?.dataSource ?? effectiveDataSource) : 'vessel') as 'crew' | 'vessel';

      const { data: inserted, error } = await supabase.from('proof_of_service').insert({
        crew_user_id: selectedCrew.profile.id,
        vessel_id: activeVesselId,
        vessel_user_id: currentUserProfile.id,
        start_date: startDateStr,
        end_date: endDateStr,
        total_days: totalDays,
        at_sea_days: calculatedSeaTime.atSeaDays,
        standby_days: standbyCap,
        yard_days: calculatedSeaTime.yardDays,
        leave_days: calculatedSeaTime.leaveDays,
        vessel_name: vessel.name,
        vessel_type: vessel.type ?? null,
        vessel_imo: (vessel as any).imo ?? (vessel as any).officialNumber ?? null,
        crew_name: crewName,
        crew_position: docCrewDetails.position || selectedCrew.profile.position || null,
        generated_by_name: generatedByName,
        generated_by_email: currentUserProfile.email ?? null,
        data_source: dataSource,
        notes: null,
        verification_code: generatePosVerificationCode(),
      }).select('id, verification_code').single();
      if (error) throw error;

      let pdfArchived = false;
      if (inserted?.id) {
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (session?.access_token) {
            const persistRes = await fetch(`/api/proof-of-service/${inserted.id}/file`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${session.access_token}` },
            });
            if (persistRes.ok) {
              pdfArchived = true;
            } else {
              const body = await persistRes.json().catch(() => null);
              console.warn('[documents] Proof of Service PDF persist failed:', body || persistRes.status);
            }
          }
        } catch (persistErr) {
          console.warn('[documents] Proof of Service PDF persist skipped:', persistErr);
        }
      }

      toast({
        title: 'Saved',
        description: pdfArchived
          ? 'Proof of Service saved and PDF archived for the crew member.'
          : 'Proof of Service saved to the crew profile. The PDF will be archived on first download.',
      });
      void notifyCrewOfDocumentCreated(supabase, {
        crewUserId: selectedCrew.profile.id,
        documentKind: 'proof_of_service',
        documentLabel: 'Proof of Service',
        vesselId: activeVesselId,
      });
      setCalculatedSeaTime(null);
      setDocumentStartDate(undefined);
      setDocumentEndDate(undefined);
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message ?? 'Failed to save Proof of Service.', variant: 'destructive' });
    } finally {
      setIsSavingProofOfService(false);
    }
  };

  const handleGenerateNavWatch = async () => {
    if (!selectedCrew || !supabase || !vesselsCollection) {
      toast({
        title: 'Error',
        description: 'Select a crew member first.',
        variant: 'destructive',
      });
      return;
    }
    setIsSavingNavWatch(true);
    try {
      const formData: NavWatchApplicationFormValues = {
        ...navWatchApplicationDefaultValues,
        certificate_type: navWatchCertificateType,
        paymentRegion: navWatchPaymentRegion || undefined,
      };
      await buildAndGenerateNavWatchApplication(supabase, {
        userId: selectedCrew.profile.id,
        userProfile: {
          ...selectedCrew.profile,
          firstName: docCrewDetails.firstName || selectedCrew.profile.firstName,
          lastName: docCrewDetails.lastName || selectedCrew.profile.lastName,
          position: docCrewDetails.position || selectedCrew.profile.position,
          dischargeBookNumber:
            docCrewDetails.dischargeBookNumber ||
            selectedCrew.profile.dischargeBookNumber,
          nationality: docCrewDetails.nationality || selectedCrew.profile.nationality,
          mobile: docCrewDetails.mobile || selectedCrew.profile.mobile,
          dateOfBirth:
            docCrewDetails.dateOfBirth ||
            (selectedCrew.profile as { dateOfBirth?: string | null }).dateOfBirth ||
            null,
        },
        formData,
        allVessels: vesselsCollection,
        vesselId: activeVesselId ?? undefined,
        vesselUserId: user?.id ?? undefined,
      });
      toast({
        title: 'Success',
        description:
          'Nav Watch document saved and downloaded. It also appears on the crew member’s Documents tab.',
      });
      void notifyCrewOfDocumentCreated(supabase, {
        crewUserId: selectedCrew.profile.id,
        documentKind: 'nav_watch',
        documentLabel: 'Nav Watch / Able Seafarer Deck application (MSF 4371)',
        vesselId: activeVesselId,
      });
    } catch (error: unknown) {
      console.error('[documents] Nav Watch generate error:', error);
      toast({
        title: 'Error',
        description:
          error instanceof Error ? error.message : 'Failed to generate PDF. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsSavingNavWatch(false);
    }
  };

  const handleDownloadProofOfServicePDF = async () => {
    if (!selectedCrew || !documentStartDate || !documentEndDate || !calculatedSeaTime || !vessel || !currentUserProfile) {
      toast({ title: 'Error', description: 'Please select crew, dates, and calculate sea time first.', variant: 'destructive' });
      return;
    }
    setGeneratingProofOfServicePDF(true);
    try {
      const startDateStr = formatDate(documentStartDate, 'yyyy-MM-dd');
      const endDateStr = formatDate(documentEndDate, 'yyyy-MM-dd');
      const totalDays = calculatedSeaTime.totalDays;
      const standbyCap = Math.min(calculatedSeaTime.standbyDays, totalDays, calculatedSeaTime.atSeaDays);
      const crewName = resolvedCrewName;
      const generatedByName = currentUserProfile.firstName && currentUserProfile.lastName
        ? `${currentUserProfile.firstName} ${currentUserProfile.lastName}`
        : currentUserProfile.email || 'Vessel Manager';

      await generateProofOfServicePDF({
        vesselName: vessel.name,
        vesselType: vessel.type ?? null,
        vesselImo: (vessel as any).imo ?? (vessel as any).officialNumber ?? null,
        crewName,
        crewPosition: selectedCrew.profile.position ?? null,
        startDate: startDateStr,
        endDate: endDateStr,
        totalDays,
        atSeaDays: calculatedSeaTime.atSeaDays,
        standbyDays: standbyCap,
        yardDays: calculatedSeaTime.yardDays,
        leaveDays: calculatedSeaTime.leaveDays,
        generatedByName,
        generatedByEmail: currentUserProfile.email ?? null,
        notes: null,
      }, 'download');
      toast({ title: 'Downloaded', description: 'Proof of Service PDF generated.' });
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message ?? 'Failed to generate PDF.', variant: 'destructive' });
    } finally {
      setGeneratingProofOfServicePDF(false);
    }
  };

  const handleDownloadSeaServiceBreakdownPDF = async () => {
    if (!selectedCrew || !documentStartDate || !documentEndDate || !calculatedSeaTime || !vessel || !currentUserProfile) {
      toast({ title: 'Error', description: 'Please select crew, dates, and calculate sea time first.', variant: 'destructive' });
      return;
    }
    setGeneratingBreakdownPDF(true);
    try {
      const startDateStr = formatDate(documentStartDate, 'yyyy-MM-dd');
      const endDateStr = formatDate(documentEndDate, 'yyyy-MM-dd');
      const totalDays = calculatedSeaTime.totalDays;
      const standbyCap = Math.min(calculatedSeaTime.standbyDays, totalDays, calculatedSeaTime.atSeaDays);
      const crewName = resolvedCrewName;
      const generatedByName =
        currentUserProfile.firstName && currentUserProfile.lastName
          ? `${currentUserProfile.firstName} ${currentUserProfile.lastName}`
          : currentUserProfile.email || 'Vessel Manager';
      const dataSourceLabel =
        calculatedSeaTime.dataSource === 'crew' ? "Crew member's logs" : 'Vessel logs';
      const category = getVesselCalculationCategory(vessel.type ?? null);
      const usesAllOnboardDaysRule = isAllDaysExceptLeaveCountAsSea(category);
      const seaServiceDays = usesAllOnboardDaysRule
        ? calculatedSeaTime.atSeaDays
        : calculatedSeaTime.underwayDays + standbyCap;
      const calculationNote = usesAllOnboardDaysRule
        ? 'Commercial-style counting in SeaJourney: every day in the selected range except days marked on leave counts as sea service. Standby is not calculated separately for this vessel category.'
        : 'SeaJourney crew-service calculation: logged underway days are at-sea service. Eligible in-port or at-anchor days immediately following a voyage are qualifying standby, capped by the preceding voyage and total underway days. Yard and leave are shown separately.';

      await generateSeaServiceBreakdownPDF(
        {
          vesselName: vessel.name,
          vesselType: vessel.type ?? null,
          vesselImo: (vessel as any).imo ?? (vessel as any).officialNumber ?? null,
          crewName,
          crewPosition: docCrewDetails.position || selectedCrew.profile.position || null,
          startDate: startDateStr,
          endDate: endDateStr,
          totalDays,
          underwayDays: calculatedSeaTime.underwayDays,
          atAnchorDays: calculatedSeaTime.atAnchorDays,
          inPortDays: calculatedSeaTime.inPortDays,
          standbyDays: standbyCap,
          yardDays: calculatedSeaTime.yardDays,
          seaServiceDays,
          seaServiceMethod: usesAllOnboardDaysRule
            ? 'all_non_leave'
            : 'underway_standby',
          dataSourceLabel,
          calculationNote,
          generatedByName,
          generatedByEmail: currentUserProfile.email ?? null,
          standbyPeriods: calculatedSeaTime.standbyPeriodsForPdf,
        },
        'download',
      );
      toast({
        title: 'Downloaded',
        description: 'Reference breakdown PDF generated. It is not saved to the crew profile.',
      });
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message ?? 'Failed to generate PDF.', variant: 'destructive' });
    } finally {
      setGeneratingBreakdownPDF(false);
    }
  };

  const buildCustomDocumentFacts = (): CustomDocumentFacts | null => {
    if (!selectedCrew || !vessel || !currentUserProfile) return null;
    const crewName =
      [docCrewDetails.firstName, docCrewDetails.lastName].filter(Boolean).join(' ').trim() ||
      selectedCrew.profile.username ||
      'Crew member';
    const generatedByName =
      currentUserProfile.firstName && currentUserProfile.lastName
        ? `${currentUserProfile.firstName} ${currentUserProfile.lastName}`
        : currentUserProfile.email || 'Vessel manager';
    const v = vessel as any;
    const category = getVesselCalculationCategory(vessel.type ?? null);
    const usesAllOnboardDaysRule = isAllDaysExceptLeaveCountAsSea(category);
    let seaTime: CustomDocumentFacts['seaTime'] = null;
    let period: CustomDocumentFacts['period'] = null;
    if (calculatedSeaTime && documentStartDate && documentEndDate) {
      const standbyCap = Math.min(
        calculatedSeaTime.standbyDays,
        calculatedSeaTime.totalDays,
        calculatedSeaTime.atSeaDays,
      );
      const seaServiceDays = usesAllOnboardDaysRule
        ? calculatedSeaTime.atSeaDays
        : calculatedSeaTime.underwayDays + standbyCap;
      period = {
        startDate: formatDate(documentStartDate, 'd MMM yyyy'),
        endDate: formatDate(documentEndDate, 'd MMM yyyy'),
      };
      seaTime = {
        totalDays: calculatedSeaTime.totalDays,
        atSeaDays: calculatedSeaTime.atSeaDays,
        underwayDays: calculatedSeaTime.underwayDays,
        standbyDays: standbyCap,
        yardDays: calculatedSeaTime.yardDays,
        leaveDays: calculatedSeaTime.leaveDays,
        atAnchorDays: calculatedSeaTime.atAnchorDays,
        inPortDays: calculatedSeaTime.inPortDays,
        seaServiceDays,
        dataSourceLabel:
          calculatedSeaTime.dataSource === 'crew' ? "Crew member's logs" : 'Vessel logs',
        standbyPeriods: calculatedSeaTime.standbyPeriodsForPdf,
      };
    }
    const formatAssign = (iso: string | null | undefined) => {
      if (!iso) return null;
      try {
        return formatDate(new Date(iso.includes('T') ? iso : `${iso}T00:00:00`), 'd MMM yyyy');
      } catch {
        return iso;
      }
    };
    return {
      crew: {
        name: crewName,
        position: docCrewDetails.position || selectedCrew.profile.position || null,
        email: selectedCrew.profile.email ?? null,
        nationality: docCrewDetails.nationality || selectedCrew.profile.nationality || null,
        dischargeBookNumber: docCrewDetails.dischargeBookNumber || null,
        dateOfBirth: docCrewDetails.dateOfBirth || null,
      },
      vessel: {
        name: vessel.name,
        type: vessel.type ?? null,
        imo: v.imo ?? null,
        officialNumber: v.officialNumber ?? v.official_number ?? null,
        flag: v.flag ?? v.flag_state ?? null,
        grossTonnage: v.gross_tonnage != null ? String(v.gross_tonnage) : v.grossTonnage != null ? String(v.grossTonnage) : null,
        lengthM: v.length_m != null ? String(v.length_m) : null,
        callSign: v.call_sign ?? v.callSign ?? null,
        managementCompany: v.management_company ?? v.managementCompany ?? null,
      },
      assignment: {
        startDate: formatAssign(selectedCrew.assignment.startDate),
        endDate: formatAssign(selectedCrew.assignment.endDate),
      },
      period,
      seaTime,
      generatedBy: {
        name: generatedByName,
        email: currentUserProfile.email ?? null,
        vesselRoleLabel: 'Vessel manager',
      },
    };
  };

  const applyComposedLetter = (composed: CustomDocumentComposeResult) => {
    setCustomLetterTitle(composed.title);
    setCustomLetterRecipient(composed.recipientLine ?? '');
    setCustomLetterIntro(composed.intro);
    setCustomLetterClosing(composed.closing ?? '');
  };

  const customComposedDocument = useMemo((): CustomDocumentComposeResult => {
    const preset = getCustomDocumentPreset(customPurpose);
    return {
      title: customLetterTitle.trim() || preset.title,
      subtitle: preset.label,
      recipientLine: customLetterRecipient.trim() || null,
      intro: customLetterIntro,
      sections: [],
      closing: customLetterClosing.trim() || null,
      purpose: customPurpose,
    };
  }, [
    customPurpose,
    customLetterTitle,
    customLetterRecipient,
    customLetterIntro,
    customLetterClosing,
  ]);

  useEffect(() => {
    if (documentType !== 'custom' || customLetterDirty) return;
    const facts = buildCustomDocumentFacts();
    if (!facts) return;
    applyComposedLetter(
      composeCustomDocumentFallback(
        {
          title: customTitle.trim(),
          purpose: customPurpose,
          instructions: customInstructions.trim(),
          include: customInclude,
        },
        facts,
      ),
    );
  }, [
    documentType,
    customLetterDirty,
    customTitle,
    customPurpose,
    customInstructions,
    customInclude,
    selectedCrew,
    vessel,
    currentUserProfile,
    docCrewDetails,
    calculatedSeaTime,
    documentStartDate,
    documentEndDate,
  ]);

  useEffect(() => {
    if (documentType !== 'custom') return;

    const revoke = () => {
      if (documentPreviewUrlRef.current) {
        URL.revokeObjectURL(documentPreviewUrlRef.current);
        documentPreviewUrlRef.current = null;
      }
    };

    if (!selectedCrew || !vessel || !currentUserProfile || !customLetterIntro.trim()) {
      documentPreviewGenRef.current += 1;
      revoke();
      setDocumentPreviewUrl(null);
      setDocumentPreviewLoading(false);
      setDocumentPreviewError(null);
      return;
    }

    const facts = buildCustomDocumentFacts();
    if (!facts) {
      documentPreviewGenRef.current += 1;
      revoke();
      setDocumentPreviewUrl(null);
      setDocumentPreviewLoading(false);
      setDocumentPreviewError(null);
      return;
    }

    const gen = ++documentPreviewGenRef.current;
    if (!documentPreviewUrlRef.current) {
      setDocumentPreviewLoading(true);
    }
    setDocumentPreviewError(null);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const blob = await generateCustomDocumentPDF(
            {
              document: customComposedDocument,
              purpose: customPurpose,
              facts,
              include: customInclude,
              vesselName: vessel.name,
              generatedByName: facts.generatedBy.name,
              generatedByEmail: facts.generatedBy.email,
            },
            'blob',
          );
          if (gen !== documentPreviewGenRef.current) return;
          if (!(blob instanceof Blob)) throw new Error('Preview could not be built');
          const url = URL.createObjectURL(blob);
          revoke();
          documentPreviewUrlRef.current = url;
          setDocumentPreviewUrl(url);
        } catch (err) {
          if (gen !== documentPreviewGenRef.current) return;
          revoke();
          setDocumentPreviewUrl(null);
          setDocumentPreviewError(
            err instanceof Error ? err.message : 'Could not build document preview',
          );
        } finally {
          if (gen === documentPreviewGenRef.current) {
            setDocumentPreviewLoading(false);
          }
        }
      })();
    }, 400);

    return () => {
      window.clearTimeout(timer);
      documentPreviewGenRef.current += 1;
    };
  }, [
    documentType,
    selectedCrew,
    vessel,
    currentUserProfile,
    customLetterIntro,
    customComposedDocument,
    customPurpose,
    customInclude,
    docCrewDetails,
    calculatedSeaTime,
    documentStartDate,
    documentEndDate,
  ]);

  const handleRewriteCustomLetter = async () => {
    const facts = buildCustomDocumentFacts();
    if (!facts) {
      toast({ title: 'Select a crew member', description: 'Pick who this document is about first.' });
      return;
    }
    if (!session?.access_token) {
      toast({ title: 'Not signed in', description: 'Refresh and try again.', variant: 'destructive' });
      return;
    }
    setRewritingCustomLetter(true);
    try {
      const res = await fetch('/api/custom-document/compose', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          request: {
            title: customTitle.trim(),
            purpose: customPurpose,
            instructions: customInstructions.trim(),
            include: customInclude,
          },
          facts,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.document?.intro) {
        throw new Error(data.error || 'Could not rewrite the letter');
      }
      applyComposedLetter(data.document as CustomDocumentComposeResult);
      setCustomLetterDirty(true);
    } catch (err: any) {
      toast({
        title: 'Could not rewrite',
        description: err?.message || 'Try again, or edit the text yourself.',
        variant: 'destructive',
      });
    } finally {
      setRewritingCustomLetter(false);
    }
  };

  const handleDownloadCustomDocument = async () => {
    if (!selectedCrew || !vessel || !currentUserProfile) {
      toast({ title: 'Select a crew member', description: 'Pick who this document is about first.' });
      return;
    }
    if (customNeedsSeaTime && !calculatedSeaTime) {
      toast({
        title: 'Calculate sea time',
        description: 'This document includes sea-time figures. Pick dates and calculate first.',
      });
      return;
    }
    const facts = buildCustomDocumentFacts();
    if (!facts) return;
    if (!customLetterIntro.trim()) {
      toast({ title: 'Letter is empty', description: 'Add some letter text before downloading.' });
      return;
    }
    setGeneratingCustomPDF(true);
    try {
      await generateCustomDocumentPDF(
        {
          document: customComposedDocument,
          purpose: customPurpose,
          facts,
          include: customInclude,
          vesselName: vessel.name,
          generatedByName: facts.generatedBy.name,
          generatedByEmail: facts.generatedBy.email,
        },
        'download',
      );
      toast({ title: 'Downloaded', description: 'Document uses the letter text you see in the preview.' });
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message ?? 'Failed to generate document.', variant: 'destructive' });
    } finally {
      setGeneratingCustomPDF(false);
    }
  };

  const handleSendToCaptain = async () => {
    if (!selectedCrew || !activeVesselId || !documentStartDate || !documentEndDate || !calculatedSeaTime || !activeCaptain) {
      toast({ title: 'Error', description: 'Please select dates, calculate sea time, and ensure a captain is available.', variant: 'destructive' });
      return;
    }
    const v = getVesselDetails(activeVesselId);
    if (!v) {
      toast({ title: 'Error', description: 'Vessel details not found.', variant: 'destructive' });
      return;
    }
    setIsSendingToCaptain(true);
    try {
      const startDateStr = formatDate(documentStartDate, 'yyyy-MM-dd');
      const endDateStr = formatDate(documentEndDate, 'yyyy-MM-dd');
      const calendarDays = differenceInDays(documentEndDate, documentStartDate) + 1;
      const standbyCap = Math.min(calculatedSeaTime.standbyDays, calendarDays, calculatedSeaTime.atSeaDays);
      const atSea = calculatedSeaTime.atSeaDays;
      const yard = calculatedSeaTime.yardDays;
      const leave = calculatedSeaTime.leaveDays;
      const totalDays = atSea + standbyCap + yard + leave;
      const testimonialData = {
        user_id: selectedCrew.profile.id,
        vessel_id: activeVesselId,
        start_date: startDateStr,
        end_date: endDateStr,
        total_days: totalDays,
        at_sea_days: atSea,
        standby_days: standbyCap,
        yard_days: yard,
        leave_days: leave,
        status: 'pending_captain' as const,
        captain_user_id: activeCaptain.id,
        captain_email: null,
        captain_name: null,
        captain_position: null,
        captain_signature: null,
        captain_comment_conduct: null,
        captain_comment_ability: null,
        captain_comment_general: null,
        official_body: null,
        official_reference: null,
        notes: `Generated by vessel manager on ${formatDate(new Date(), 'dd MMMM yyyy')}. Awaiting captain approval.`,
        testimonial_code: null,
        generated_by_user_id: user?.id ?? null,
      };
      const { data: createdTestimonial, error: createError } = await supabase.from('testimonials').insert(testimonialData).select().single();
      if (createError) throw createError;
      if (createdTestimonial?.id) {
        notifyLinkedCaptain(supabase, createdTestimonial.id);
      }
      toast({
        title: 'Sent to Captain',
        description: `Testimonial request has been sent to ${activeCaptain.name}'s inbox. They will be notified by email. Once approved, it will receive a verification code (SJ-XXX).`,
      });
      void notifyCrewOfDocumentCreated(supabase, {
        crewUserId: selectedCrew.profile.id,
        documentKind: 'testimonial',
        documentLabel: 'Sea service testimonial (pending captain sign-off)',
        vesselId: activeVesselId,
      });
      setCalculatedSeaTime(null);
      setDocumentStartDate(undefined);
      setDocumentEndDate(undefined);
    } catch (error: any) {
      toast({ title: 'Error', description: error?.message || 'Failed to send testimonial to captain.', variant: 'destructive' });
    } finally {
      setIsSendingToCaptain(false);
    }
  };

  const handleSendTestimonialToCaptainByEmail = async () => {
    const captainEmail = sendTestimonialByEmailValue?.trim();
    if (!captainEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(captainEmail)) {
      toast({ title: 'Invalid email', description: 'Please enter a valid captain email address.', variant: 'destructive' });
      return;
    }
    if (!selectedCrew || !activeVesselId || !documentStartDate || !documentEndDate || !calculatedSeaTime) {
      toast({ title: 'Error', description: 'Please select dates and calculate sea time first.', variant: 'destructive' });
      return;
    }
    const v = getVesselDetails(activeVesselId);
    if (!v) {
      toast({ title: 'Error', description: 'Vessel details not found.', variant: 'destructive' });
      return;
    }
    if (!session?.access_token) {
      toast({ title: 'Error', description: 'Your session has expired. Please refresh and try again.', variant: 'destructive' });
      return;
    }
    setIsSendingTestimonialByEmail(true);
    try {
      const startDateStr = formatDate(documentStartDate, 'yyyy-MM-dd');
      const endDateStr = formatDate(documentEndDate, 'yyyy-MM-dd');
      const calendarDays = differenceInDays(documentEndDate, documentStartDate) + 1;
      const standbyCap = Math.min(calculatedSeaTime.standbyDays, calendarDays, calculatedSeaTime.atSeaDays);
      const atSea = calculatedSeaTime.atSeaDays;
      const yard = calculatedSeaTime.yardDays;
      const leave = calculatedSeaTime.leaveDays;
      const totalDays = atSea + standbyCap + yard + leave;
      const testimonialData = {
        user_id: selectedCrew.profile.id,
        vessel_id: activeVesselId,
        start_date: startDateStr,
        end_date: endDateStr,
        total_days: totalDays,
        at_sea_days: atSea,
        standby_days: standbyCap,
        yard_days: yard,
        leave_days: leave,
        status: 'pending_captain' as const,
        captain_user_id: null,
        captain_email: captainEmail,
        captain_name: null,
        captain_position: null,
        captain_signature: null,
        captain_comment_conduct: null,
        captain_comment_ability: null,
        captain_comment_general: null,
        official_body: null,
        official_reference: null,
        notes: `Generated by vessel manager on ${formatDate(new Date(), 'dd MMMM yyyy')}. Awaiting captain approval.`,
        testimonial_code: null,
        generated_by_user_id: user?.id ?? null,
      };
      const { data: createdTestimonial, error: createError } = await supabase.from('testimonials').insert(testimonialData).select().single();
      if (createError) throw createError;
      const tokenRes = await fetch('/api/testimonials/create-signoff-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ testimonialId: createdTestimonial.id, captainEmail }),
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.token) throw new Error(tokenData.error || 'Failed to create sign-off link');
      await requestCaptainSignoff(supabase, { ...(createdTestimonial as Testimonial), vessel_name: v.name, signoffToken: tokenData.token }, toast);
      toast({ title: 'Sent', description: 'Captain will receive an email with a secure link to approve the testimonial.' });
      void notifyCrewOfDocumentCreated(supabase, {
        crewUserId: selectedCrew.profile.id,
        documentKind: 'testimonial',
        documentLabel: 'Sea service testimonial (pending captain sign-off)',
        vesselId: activeVesselId,
      });
      setSendTestimonialByEmailOpen(false);
      setSendTestimonialByEmailValue('');
      setCalculatedSeaTime(null);
      setDocumentStartDate(undefined);
      setDocumentEndDate(undefined);
    } catch (error: any) {
      toast({ title: 'Error', description: error?.message || 'Failed to send.', variant: 'destructive' });
    } finally {
      setIsSendingTestimonialByEmail(false);
    }
  };


  /**
   * Resolve values for a form-builder template against the currently
   * selected crew member (+ optional sea-time), fetch the original PDF,
   * stamp the values onto it, and trigger a download. Mirrors the Use
   * dialog inside the Form Builder tab so selecting a template from the
   * Generator dropdown yields the same filled PDF.
   */
  const handleDownloadFormTemplate = async () => {
    if (!activeFormTemplate) return;
    if (!selectedCrew || !activeVesselId) {
      toast({ title: 'Missing info', description: 'Select a crew member first.', variant: 'destructive' });
      return;
    }
    if (!session?.access_token) {
      toast({ title: 'Not signed in', description: 'Refresh and try again.', variant: 'destructive' });
      return;
    }
    if (templateNeedsSeaTime && !calculatedSeaTime) {
      toast({
        title: 'Calculate sea time',
        description: 'This form needs a date range. Pick dates and run calculate first.',
        variant: 'destructive',
      });
      return;
    }
    setIsGeneratingTemplate(true);
    try {
      const body: Record<string, unknown> = {
        crewUserId: selectedCrew.profile.id,
      };
      if (templateNeedsSeaTime && calculatedSeaTime && documentStartDate && documentEndDate) {
        const standbyCap = Math.min(
          calculatedSeaTime.standbyDays,
          calculatedSeaTime.totalDays,
          calculatedSeaTime.atSeaDays,
        );
        body.startDate = formatDate(documentStartDate, 'yyyy-MM-dd');
        body.endDate = formatDate(documentEndDate, 'yyyy-MM-dd');
        body.seaTime = {
          totalDays: calculatedSeaTime.totalDays,
          atSeaDays: calculatedSeaTime.atSeaDays,
          standbyDays: standbyCap,
          yardDays: calculatedSeaTime.yardDays,
          leaveDays: calculatedSeaTime.leaveDays,
          underwayDays: calculatedSeaTime.underwayDays,
          atAnchorDays: calculatedSeaTime.atAnchorDays,
          inPortDays: calculatedSeaTime.inPortDays,
        };
      }
      const resolveRes = await fetch(
        `/api/document-templates/${activeFormTemplate.id}/resolve`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(body),
        },
      );
      const resolveData = await resolveRes.json();
      if (!resolveRes.ok) throw new Error(resolveData.error || 'Failed to resolve field values');
      const values = (resolveData.values ?? {}) as Record<string, string | null>;

      const fileRes = await fetch(
        `/api/document-templates/${activeFormTemplate.id}/file`,
        { headers: { Authorization: `Bearer ${session.access_token}` } },
      );
      if (!fileRes.ok) {
        const errJson = await fileRes.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to load template file');
      }
      const fileBlob = await fileRes.blob();
      const fileType =
        activeFormTemplate.fileType || fileBlob.type || 'application/pdf';
      const file = new File(
        [fileBlob],
        activeFormTemplate.originalFilename || `${activeFormTemplate.name}.pdf`,
        { type: fileType },
      );

      const fillable: FillableField[] = activeFormTemplate.fields
        .filter((f) => values[f.id] != null && values[f.id] !== '')
        .map((f) => ({
          id: f.id,
          label: f.label,
          value: String(values[f.id] ?? ''),
          page: f.page,
          bbox: f.bbox,
          type: f.type === 'signature' ? 'signature' : 'text',
        }));

      if (!fillable.length) {
        toast({
          title: 'No values to stamp',
          description:
            'No fields could be resolved with values. Edit the template to bind fields to data.',
          variant: 'destructive',
        });
        return;
      }

      const { blob: filled, filledCount } = await fillScannedDocument(
        file,
        fillable,
      );
      const baseName = activeFormTemplate.name.replace(/\s+/g, '_').toLowerCase();
      const safeCrew =
        [selectedCrew.profile.firstName, selectedCrew.profile.lastName]
          .filter(Boolean)
          .join('_')
          .toLowerCase() ||
        (selectedCrew.profile.username ?? 'crew').toLowerCase();
      downloadBlob(filled, `${baseName}-${safeCrew}.pdf`);
      toast({
        title: 'Generated',
        description: `Filled ${filledCount} field${filledCount === 1 ? '' : 's'} and downloaded the PDF.`,
      });
    } catch (err: any) {
      console.error('[documents] template generate failed', err);
      toast({
        title: 'Generate failed',
        description: err?.message ?? 'Unexpected error',
        variant: 'destructive',
      });
    } finally {
      setIsGeneratingTemplate(false);
    }
  };

  const isVessel = currentUserProfile?.role === 'vessel';
  const noVessel = isVessel && !activeVesselId;

  if (isLoadingProfile) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (currentUserProfile?.role !== 'vessel' && currentUserProfile?.role !== 'admin') {
    return (
      <Card>
        <CardContent className="pt-6">
          <p className="text-muted-foreground">You don’t have access to the document generator.</p>
        </CardContent>
      </Card>
    );
  }

  if (noVessel) {
    return (
      <Card>
        <CardContent className="pt-6">
          <p className="text-muted-foreground">No active vessel selected. Select a vessel in your profile to generate documents.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Documents</h1>
        <p className="text-sm text-muted-foreground">
          Generate testimonials, proof of service, or a custom letter from this vessel’s crew and sea-time records.
        </p>
      </div>

      {/* Top-level tabs */}
      <Tabs
        value={pageTab}
        onValueChange={(v) => {
          if (v === 'custom-templates' && !hasPremiumPlusTier) return;
          setPageTab(v as 'generator' | 'custom-templates');
        }}
      >
        <TabsList className="h-10 rounded-xl p-1">
          <TabsTrigger value="generator" className="rounded-lg px-4 h-8 text-sm gap-2">
            <FileText className="h-4 w-4" />
            Generator
          </TabsTrigger>
          <TabsTrigger
            value="custom-templates"
            disabled={!hasPremiumPlusTier}
            className="rounded-lg px-4 h-8 text-sm gap-2 disabled:opacity-50"
          >
            <LayoutTemplate className="h-4 w-4" />
            Form Builder
            <Badge variant="outline" className="ml-1 h-5 rounded-md text-[10px] font-semibold border-amber-500/40 text-amber-600 dark:text-amber-400 bg-amber-500/10">
              {hasPremiumPlusTier ? 'BETA' : 'Premium+'}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/*
          forceMount keeps both panels' component trees alive across
          switches. Without this, Radix unmounts the inactive panel and
          all local state inside the Generator / Form Builder is wiped —
          so users have to re-pick crew, re-calculate, re-upload, etc.
          every time they toggle tabs. We hide the inactive one with
          data-attrs.
        */}
        <TabsContent
          value="custom-templates"
          forceMount
          className="mt-6 data-[state=inactive]:hidden"
        >
          {hasPremiumPlusTier ? (
            <CustomTemplatesTab
              supabase={supabase}
              session={session}
              activeVesselId={activeVesselId}
              vessel={vessel as any}
              currentUserProfile={currentUserProfile}
              crewList={crewList}
              loadingCrew={loadingCrew}
            />
          ) : (
            <VesselPremiumFeatureGate
              title="Available on SeaJourney Standard and Plus"
              featureLabel="Form Builder"
              description="Scan MCA and company forms, auto-detect fields, and save reusable templates for your vessel."
            />
          )}
        </TabsContent>

        <TabsContent
          value="generator"
          forceMount
          className="mt-6 space-y-5 data-[state=inactive]:hidden"
        >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
        {DOCUMENT_TYPES.map((opt) => {
          const selected = documentType === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                setDocumentType(opt.value);
                setCalculatedSeaTime(null);
                if (opt.value === 'custom') {
                  applyCustomPurpose(customPurpose);
                }
              }}
              className={cn(
                'rounded-xl border px-4 py-3 text-left transition-colors',
                selected
                  ? 'border-foreground bg-muted/60'
                  : 'border-border hover:bg-muted/40',
              )}
            >
              <div className="flex items-center gap-2">
                <opt.icon className="h-4 w-4 shrink-0" />
                <span className="text-sm font-medium">{opt.label}</span>
              </div>
              <p className="mt-1.5 text-xs leading-snug text-muted-foreground">{opt.description}</p>
            </button>
          );
        })}
      </div>

      {hasPremiumPlusTier && formTemplates.length > 0 && (
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
          <span className="text-xs font-medium text-muted-foreground">Saved form</span>
          <Select
            value={documentType.startsWith('template:') ? documentType : 'none'}
            onValueChange={(v) => {
              if (v === 'none') {
                setDocumentType('testimonial');
              } else {
                setDocumentType(v);
              }
              setCalculatedSeaTime(null);
            }}
          >
            <SelectTrigger className="h-8 w-full rounded-lg text-xs sm:w-[280px]">
              <SelectValue placeholder="Use a Form Builder template" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None — use a built-in type</SelectItem>
              {formTemplates.map((t) => (
                <SelectItem key={t.id} value={`template:${t.id}`}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="sm:max-w-lg">
        <DocumentCrewPicker
          crewList={crewList}
          value={selectedCrewId}
          loading={loadingCrew}
          onValueChange={(v) => {
            setSelectedCrewId(v);
            setCalculatedSeaTime(null);
            setLeavePeriods([]);
            setLeavePeriodsFromLogs([]);
          }}
        />
      </div>

      {selectedCrew && missingDocFieldKeys.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <UserRoundPen className="h-4 w-4" />
                  Missing details
                </CardTitle>
                <CardDescription>
                  {missingDocFieldKeys.length === 1
                    ? `${MISSING_DOC_FIELD_LABELS[missingDocFieldKeys[0]]} is not on this crew profile yet. Add it so it appears on generated documents.`
                    : 'These fields are not on the crew profile yet. Fill them so they appear on generated documents.'}
                </CardDescription>
              </div>
              <Badge variant="secondary" className="gap-1 font-normal">
                <AlertTriangle className="h-3 w-3" />
                {missingDocFieldKeys.map((k) => MISSING_DOC_FIELD_LABELS[k]).join(', ')}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {missingDocFieldKeys.includes('firstName') && (
                <div className="space-y-1.5">
                  <Label htmlFor="doc-first-name" className="text-xs">First name</Label>
                  <Input
                    id="doc-first-name"
                    value={docCrewDetails.firstName}
                    onChange={(e) =>
                      setDocCrewDetails((d) => ({ ...d, firstName: e.target.value }))
                    }
                    className="rounded-xl h-9 border-amber-400/70"
                  />
                </div>
              )}
              {missingDocFieldKeys.includes('lastName') && (
                <div className="space-y-1.5">
                  <Label htmlFor="doc-last-name" className="text-xs">Last name</Label>
                  <Input
                    id="doc-last-name"
                    value={docCrewDetails.lastName}
                    onChange={(e) =>
                      setDocCrewDetails((d) => ({ ...d, lastName: e.target.value }))
                    }
                    className="rounded-xl h-9 border-amber-400/70"
                  />
                </div>
              )}
              {missingDocFieldKeys.includes('dateOfBirth') && (
                <div className="space-y-1.5">
                  <Label htmlFor="doc-dob" className="text-xs">Date of birth</Label>
                  <Input
                    id="doc-dob"
                    type="date"
                    value={docCrewDetails.dateOfBirth}
                    onChange={(e) =>
                      setDocCrewDetails((d) => ({ ...d, dateOfBirth: e.target.value }))
                    }
                    className="rounded-xl h-9 border-amber-400/70"
                  />
                </div>
              )}
              {missingDocFieldKeys.includes('dischargeBookNumber') && (
                <div className="space-y-1.5">
                  <Label htmlFor="doc-discharge" className="text-xs">Discharge book number</Label>
                  <Input
                    id="doc-discharge"
                    value={docCrewDetails.dischargeBookNumber}
                    onChange={(e) =>
                      setDocCrewDetails((d) => ({ ...d, dischargeBookNumber: e.target.value }))
                    }
                    placeholder="e.g. R123456"
                    className="rounded-xl h-9 border-amber-400/70"
                  />
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                className="rounded-xl"
                onClick={() => void handleSaveCrewDocumentDetails()}
                disabled={savingCrewDetails}
              >
                {savingCrewDetails ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Saving…
                  </>
                ) : (
                  'Save to crew profile'
                )}
              </Button>
              <p className="text-xs text-muted-foreground">
                Saving writes this to the crew profile for later documents.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {selectedCrew && documentType === 'testimonial' && (
        <div className="space-y-1.5">
          <Label className="text-xs">PDF format</Label>
          <div className="flex flex-wrap gap-1.5">
            {([
              ['seajourney', 'SeaJourney'],
              ['mca', 'MCA'],
              ['amsa', 'AMSA 771'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSelectedNewDocFormat(id)}
                className={cn(
                  'rounded-lg border px-3 py-1.5 text-xs transition-colors',
                  selectedNewDocFormat === id
                    ? 'border-foreground bg-muted font-medium'
                    : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {selectedCrew && documentType === 'custom' && (
        <>
        <div className="flex flex-col gap-1.5 sm:max-w-md">
          <Label className="text-xs">Letter type</Label>
          <Select
            value={customPurpose}
            onValueChange={(value) => applyCustomPurpose(value)}
          >
            <SelectTrigger className="h-9 w-full rounded-lg text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CUSTOM_DOCUMENT_PURPOSES.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                  {customDocumentNeedsSeaTime(p.include) ? ' (needs dates)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {getCustomDocumentPreset(customPurpose).description}
          </p>
        </div>

        <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base">Letter text</CardTitle>
                  <CardDescription>
                    Edit the wording only. Crew/vessel boxes, dates, sea-time figures, logo, and footer are not editable.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 rounded-lg text-xs"
                    onClick={() => void handleRewriteCustomLetter()}
                    disabled={rewritingCustomLetter}
                  >
                    {rewritingCustomLetter ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Rewrite with AI
                  </Button>
                  {customLetterDirty && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 rounded-lg text-xs"
                      onClick={() => setCustomLetterDirty(false)}
                    >
                      <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                      Reset text
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="custom-letter-title" className="text-xs">Title</Label>
                <Input
                  id="custom-letter-title"
                  value={customLetterTitle}
                  onChange={(e) => {
                    setCustomLetterDirty(true);
                    setCustomLetterTitle(e.target.value);
                  }}
                  className="rounded-xl h-9"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="custom-letter-recipient" className="text-xs">Recipient line</Label>
                <Input
                  id="custom-letter-recipient"
                  value={customLetterRecipient}
                  onChange={(e) => {
                    setCustomLetterDirty(true);
                    setCustomLetterRecipient(e.target.value);
                  }}
                  placeholder="To whom it may concern"
                  className="rounded-xl h-9"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="custom-letter-note" className="text-xs">Note (optional)</Label>
                <Input
                  id="custom-letter-note"
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="Addressee or extra line — added until you edit the body"
                  className="rounded-xl h-9"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="custom-letter-intro" className="text-xs">Letter body</Label>
                <Textarea
                  id="custom-letter-intro"
                  value={customLetterIntro}
                  onChange={(e) => {
                    setCustomLetterDirty(true);
                    setCustomLetterIntro(e.target.value);
                  }}
                  className="min-h-[220px] rounded-xl text-sm leading-relaxed"
                />
              </div>
            </CardContent>
          </Card>

          <Card className="xl:sticky xl:top-20">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Eye className="h-4 w-4 text-muted-foreground" />
                    Live preview
                  </CardTitle>
                  <CardDescription>
                    Updates as you edit. Download uses this version.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {documentPreviewUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 rounded-lg text-xs"
                      onClick={() =>
                        window.open(documentPreviewUrl, '_blank', 'noopener,noreferrer')
                      }
                    >
                      <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                      Open
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 rounded-lg text-xs"
                    onClick={() => void handleDownloadCustomDocument()}
                    disabled={
                      generatingCustomPDF ||
                      !customLetterIntro.trim() ||
                      (customNeedsSeaTime && !calculatedSeaTime)
                    }
                  >
                    {generatingCustomPDF ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Download
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {customNeedsSeaTime && !calculatedSeaTime && (
                <p className="text-xs text-muted-foreground">
                  Calculate sea time below to stamp day counts onto the letter, then download.
                </p>
              )}
              <div className="relative overflow-hidden rounded-lg border bg-muted/30">
                {documentPreviewLoading && !documentPreviewUrl && (
                  <div className="flex h-[min(70vh,720px)] items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Building preview…
                  </div>
                )}
                {!documentPreviewLoading && documentPreviewError && (
                  <div className="flex h-[min(40vh,280px)] items-center justify-center px-4 text-center text-sm text-muted-foreground">
                    {documentPreviewError}
                  </div>
                )}
                {documentPreviewUrl && (
                  <iframe
                    title="Custom document preview"
                    src={documentPreviewUrl}
                    className="h-[min(70vh,720px)] w-full bg-white"
                  />
                )}
                {!documentPreviewLoading && !documentPreviewError && !documentPreviewUrl && (
                  <div className="flex h-[min(40vh,280px)] items-center justify-center px-4 text-center text-sm text-muted-foreground">
                    Choose a letter type to see the preview.
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
        </>
      )}

      {selectedCrew && documentType === 'nav_watch' && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Navigation className="h-5 w-5" />
              Nav Watch application
            </CardTitle>
            <CardDescription>
              Generate an MCA Watch Rating (MSF 4371) PDF for{' '}
              {resolvedCrewName}. Sea service is taken from their approved
              testimonials and vessel assignments — no date range needed.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Certificate type</Label>
                <Select
                  value={navWatchCertificateType}
                  onValueChange={(v) =>
                    setNavWatchCertificateType(
                      v as NavWatchApplicationFormValues['certificate_type'],
                    )
                  }
                >
                  <SelectTrigger className="rounded-xl">
                    <SelectValue placeholder="Select certificate type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="navigational_ii4">
                      Navigational Watch Rating Certificate II/4
                    </SelectItem>
                    <SelectItem value="navigational_iii4">
                      Engine Room Watch Rating Certificate III/4
                    </SelectItem>
                    <SelectItem value="electro_technical">
                      Electro-technical Rating III/7
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Payment region (optional)</Label>
                <Select
                  value={navWatchPaymentRegion || 'none'}
                  onValueChange={(v) =>
                    setNavWatchPaymentRegion(
                      v === 'none'
                        ? ''
                        : (v as NonNullable<
                            NavWatchApplicationFormValues['paymentRegion']
                          >),
                    )
                  }
                >
                  <SelectTrigger className="rounded-xl">
                    <SelectValue placeholder="Select region" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not specified</SelectItem>
                    <SelectItem value="uk">UK</SelectItem>
                    <SelectItem value="eu">EU</SelectItem>
                    <SelectItem value="row">Rest of World</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                onClick={() => void handleGenerateNavWatch()}
                disabled={isSavingNavWatch}
                className="rounded-xl"
              >
                {isSavingNavWatch ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Navigation className="mr-2 h-4 w-4" />
                )}
                Generate &amp; download PDF
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {selectedCrew &&
        (documentType === 'testimonial' ||
          documentType === 'proof_of_service' ||
          documentType === 'sea_service_breakdown' ||
          customNeedsSeaTime ||
          (activeFormTemplate && templateNeedsSeaTime)) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5" />
              Date range & generate
            </CardTitle>
            <CardDescription>
              {activeFormTemplate
                ? `This form includes service-period or day-count fields — pick a date range and calculate so we can stamp those values onto "${activeFormTemplate.name}".`
                : documentType === 'proof_of_service'
                ? 'Set the date range and calculate sea time, then save to the crew member’s profile or download.'
                : documentType === 'sea_service_breakdown'
                  ? 'Pick the period you need for an external form, calculate, then download a one-page PDF with day counts. Nothing is saved to the crew profile.'
                  : documentType === 'custom'
                    ? 'Calculate sea time for the period this letter should cover, then generate the document.'
                    : 'Set the date range, choose data source if the crew member has given access, then calculate sea time and save or generate.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {(documentType === 'proof_of_service' ||
              documentType === 'sea_service_breakdown' ||
              documentType === 'custom') &&
              proofOfServiceFullRange && (
              <div className="space-y-2">
                <Label className="text-sm font-medium">Quick select</Label>
                <p className="text-xs text-muted-foreground">
                  From start on vessel to today{selectedCrew?.assignment?.endDate ? ' (or their end date if set)' : ''}.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setDocumentStartDate(proofOfServiceFullRange.startDate);
                      setDocumentEndDate(proofOfServiceFullRange.endDate);
                    }}
                    className="rounded-xl text-xs h-auto py-2 px-3 whitespace-normal hover:bg-primary hover:text-primary-foreground"
                  >
                    {formatDate(proofOfServiceFullRange.startDate, 'dd MMM yyyy')} → {formatDate(proofOfServiceFullRange.endDate, 'dd MMM yyyy')}
                  </Button>
                </div>
              </div>
            )}
            {(documentType === 'testimonial' ||
              documentType === 'sea_service_breakdown' ||
              documentType === 'custom') &&
              availablePeriodsBetweenLeave.length > 0 && (
              <div className="space-y-2">
                <Label className="text-sm font-medium">Quick select: periods between leave</Label>
                <p className="text-xs text-muted-foreground">
                  Presets use this crew member&apos;s leave data (manual and, when this stay is approved, from their logs).
                </p>
                <div className="flex flex-wrap gap-2">
                  {availablePeriodsBetweenLeave.map((period, index) => (
                    <Button
                      key={index}
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDocumentStartDate(period.startDate);
                        setDocumentEndDate(period.endDate);
                      }}
                      className="rounded-xl text-xs h-auto py-2 px-3 whitespace-normal hover:bg-primary hover:text-primary-foreground"
                    >
                      {period.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Start date</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      className={cn('w-full justify-start text-left font-normal', !documentStartDate && 'text-muted-foreground')}
                    >
                      {documentStartDate ? formatDate(documentStartDate, 'PPP') : 'Pick start date'}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <CalendarComponent
                      mode="single"
                      selected={documentStartDate}
                      onSelect={setDocumentStartDate}
                      disabled={(date) => date > new Date()}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              </div>
              <div className="space-y-2">
                <Label>End date</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      className={cn('w-full justify-start text-left font-normal', !documentEndDate && 'text-muted-foreground')}
                    >
                      {documentEndDate ? formatDate(documentEndDate, 'PPP') : 'Pick end date'}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <CalendarComponent
                      mode="single"
                      selected={documentEndDate}
                      onSelect={setDocumentEndDate}
                      disabled={(date) => date > new Date()}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            {hasApprovedAccess && (
              <div className="space-y-2">
                <Label className="text-sm font-medium">Data Source</Label>
                <Select
                  value={selectedDataSource ?? 'vessel'}
                  onValueChange={(value) => {
                    setSelectedDataSource(value as 'crew' | 'vessel');
                    setCalculatedSeaTime(null);
                  }}
                >
                  <SelectTrigger className="w-full rounded-xl h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="crew">Crew Member&apos;s Logs</SelectItem>
                    <SelectItem value="vessel">Vessel Logs</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Crew member&apos;s logs include watch days for officers. Vessel logs use the vessel&apos;s general state logs.
                </p>
              </div>
            )}

            <Button
              onClick={handleCalculateSeaTime}
              disabled={isCalculating || !documentStartDate || !documentEndDate || documentStartDate > documentEndDate}
              className="w-full rounded-xl h-11"
              size="lg"
            >
              {isCalculating ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Calculating…
                </>
              ) : documentType === 'proof_of_service' ? (
                <>
                  <Clock className="mr-2 h-4 w-4" />
                  Calculate
                </>
              ) : documentType === 'sea_service_breakdown' ? (
                <>
                  <Clock className="mr-2 h-4 w-4" />
                  Calculate breakdown
                </>
              ) : documentType === 'custom' ? (
                <>
                  <Clock className="mr-2 h-4 w-4" />
                  Calculate sea time
                </>
              ) : (
                <>
                  <Clock className="mr-2 h-4 w-4" />
                  Calculate Sea Time
                </>
              )}
            </Button>

            {calculatedSeaTime && (() => {
              const category = getVesselCalculationCategory(vessel?.type ?? null);
              const categoryDetails =
                VESSEL_CALCULATION_CATEGORY_LABELS[category];
              const usesAllOnboardDaysRule =
                isAllDaysExceptLeaveCountAsSea(category);
              const standbyCappedForExport = Math.min(
                calculatedSeaTime.standbyDays,
                calculatedSeaTime.totalDays,
                calculatedSeaTime.atSeaDays,
              );
              const seaServiceDays = usesAllOnboardDaysRule
                ? calculatedSeaTime.atSeaDays
                : calculatedSeaTime.underwayDays + standbyCappedForExport;
              return (
              <Card className="bg-muted/50 border-2">
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base">Calculated Sea Time</CardTitle>
                    <Badge variant="secondary">{categoryDetails.label}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {calculatedSeaTime.dataSource === 'crew' ? "Crew member's logs" : 'Vessel logs'}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div
                    className={cn(
                      'grid gap-4 items-start',
                      documentType === 'testimonial' &&
                        'lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)]',
                    )}
                  >
                  <div className="space-y-3 min-w-0">
                  <div className="rounded-lg border border-primary/30 bg-primary/5 dark:bg-primary/10 px-3 py-2.5">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      Sea service
                    </div>
                    <div className="text-xl font-bold tabular-nums text-primary leading-tight">
                      {seaServiceDays}
                      <span className="ml-1 text-xs font-medium text-muted-foreground">days</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-1 leading-snug">
                      {usesAllOnboardDaysRule
                        ? 'All onboard days except leave'
                        : 'Underway + qualifying standby'}
                    </p>
                  </div>
                  <dl className="rounded-lg border divide-y text-sm">
                    {[
                      { label: 'Total', value: calculatedSeaTime.totalDays, className: '' },
                      {
                        label: usesAllOnboardDaysRule ? 'Sea service' : 'At sea',
                        value: calculatedSeaTime.atSeaDays,
                        className: 'text-blue-600 dark:text-blue-400',
                      },
                      {
                        label: 'Standby',
                        value: calculatedSeaTime.standbyDays,
                        className: 'text-[#7629BB] dark:text-purple-400',
                      },
                      { label: 'Yard', value: calculatedSeaTime.yardDays, className: '' },
                      { label: 'Leave', value: calculatedSeaTime.leaveDays, className: '' },
                      ...((calculatedSeaTime.otherDays ?? 0) > 0
                        ? [{ label: 'Other', value: calculatedSeaTime.otherDays as number, className: '' }]
                        : []),
                    ].map((row) => (
                      <div key={row.label} className="flex items-baseline justify-between gap-3 px-3 py-1.5">
                        <dt className="text-xs text-muted-foreground">{row.label}</dt>
                        <dd className={cn('tabular-nums font-semibold', row.className)}>
                          {row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <dl className="rounded-lg border divide-y text-sm">
                    {[
                      { label: 'Underway', value: calculatedSeaTime.underwayDays },
                      { label: 'At anchor', value: calculatedSeaTime.atAnchorDays },
                      { label: 'Moored', value: calculatedSeaTime.inPortDays },
                    ].map((row) => (
                      <div key={row.label} className="flex items-baseline justify-between gap-3 px-3 py-1.5">
                        <dt className="text-[11px] text-muted-foreground">{row.label}</dt>
                        <dd className="tabular-nums text-sm font-medium">{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                  {documentType === 'testimonial' && (
                    <div className="flex flex-col gap-2">
                    <Button
                      onClick={handleSaveDocument}
                      disabled={isSaving || generatingPDF === 'date-range' || generatingBreakdownPDF}
                      variant="outline"
                      className="rounded-xl w-full justify-start"
                    >
                      {isSaving ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Saving…
                        </>
                      ) : (
                        <>
                          <FileText className="mr-2 h-4 w-4" />
                          Save Document
                        </>
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleDownloadPDF}
                      disabled={generatingPDF === 'date-range' || isSaving || generatingBreakdownPDF}
                      className="rounded-xl w-full justify-start"
                    >
                      {generatingPDF === 'date-range' ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Generating…
                        </>
                      ) : (
                        <>
                          <Download className="mr-2 h-4 w-4" />
                          Download
                        </>
                      )}
                    </Button>
                    {activeCaptain && (
                      <Button
                        onClick={handleSendToCaptain}
                        disabled={isSendingToCaptain || generatingBreakdownPDF}
                        className="rounded-xl w-full justify-start"
                      >
                        {isSendingToCaptain ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            Sending…
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="mr-2 h-4 w-4" />
                            Send to Captain
                          </>
                        )}
                      </Button>
                    )}
                    {!activeCaptain && (
                      <Button
                        onClick={() => setSendTestimonialByEmailOpen(true)}
                        disabled={isSendingTestimonialByEmail || generatingBreakdownPDF}
                        variant="outline"
                        className="rounded-xl w-full justify-start"
                      >
                        {isSendingTestimonialByEmail ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            Sending…
                          </>
                        ) : (
                          <>
                            <Send className="mr-2 h-4 w-4" />
                            Email captain
                          </>
                        )}
                      </Button>
                    )}
                    </div>
                  )}
                  </div>

                  {documentType === 'testimonial' && (
                    <div className="min-w-0 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <Eye className="h-4 w-4 text-muted-foreground" />
                          Document preview
                        </div>
                        {documentPreviewUrl && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 rounded-lg text-xs"
                            onClick={() =>
                              window.open(documentPreviewUrl, '_blank', 'noopener,noreferrer')
                            }
                          >
                            <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                            Open
                          </Button>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Preview only — not saved until you Save or Download.
                      </p>
                      <div className="relative overflow-hidden rounded-lg border bg-muted/30">
                        {documentPreviewLoading && (
                          <div className="flex h-[min(80vh,860px)] items-center justify-center gap-2 text-sm text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Filling document…
                          </div>
                        )}
                        {!documentPreviewLoading && documentPreviewError && (
                          <div className="flex h-[min(40vh,320px)] items-center justify-center px-4 text-center text-sm text-muted-foreground">
                            {documentPreviewError}
                          </div>
                        )}
                        {!documentPreviewLoading && documentPreviewUrl && (
                          <iframe
                            title="Filled testimonial preview"
                            src={documentPreviewUrl}
                            className="h-[min(80vh,860px)] w-full bg-white"
                          />
                        )}
                      </div>
                    </div>
                  )}
                  </div>

                  {documentType !== 'testimonial' && documentType !== 'custom' && (
                  <>
                  <Separator />
                  <div className="flex flex-wrap gap-2">
                    {documentType === 'sea_service_breakdown' && (
                      <div className="flex flex-col gap-2 w-full sm:w-auto">
                        <Button
                          variant="default"
                          onClick={handleDownloadSeaServiceBreakdownPDF}
                          disabled={
                            generatingBreakdownPDF ||
                            generatingPDF === 'date-range' ||
                            isSaving ||
                            generatingProofOfServicePDF ||
                            isSavingProofOfService
                          }
                          className="rounded-xl w-full sm:w-auto"
                        >
                          {generatingBreakdownPDF ? (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              Generating…
                            </>
                          ) : (
                            <>
                              <Download className="mr-2 h-4 w-4" />
                              Download breakdown PDF
                            </>
                          )}
                        </Button>
                        <p className="text-xs text-muted-foreground max-w-md">
                          Reference only — not stored on the crew profile. Use the figures to fill other forms manually.
                        </p>
                      </div>
                    )}
                    {documentType === 'proof_of_service' && (
                      <>
                    <Button
                      variant="outline"
                      onClick={handleSaveProofOfService}
                      disabled={isSavingProofOfService || generatingProofOfServicePDF || generatingBreakdownPDF}
                      className="rounded-xl"
                    >
                      {isSavingProofOfService ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Saving…
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="mr-2 h-4 w-4" />
                          Save as Proof of Service
                        </>
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleDownloadProofOfServicePDF}
                      disabled={isSavingProofOfService || generatingProofOfServicePDF || generatingBreakdownPDF}
                      className="rounded-xl"
                    >
                      {generatingProofOfServicePDF ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Generating…
                        </>
                      ) : (
                        <>
                          <Download className="mr-2 h-4 w-4" />
                          Proof of Service
                        </>
                      )}
                    </Button>
                      </>
                    )}
                    {activeFormTemplate && (
                      <Button
                        onClick={handleDownloadFormTemplate}
                        disabled={isGeneratingTemplate}
                        className="rounded-xl"
                      >
                        {isGeneratingTemplate ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            Generating…
                          </>
                        ) : (
                          <>
                            <Download className="mr-2 h-4 w-4" />
                            Download filled form
                          </>
                        )}
                      </Button>
                    )}
                  </div>
                  </>
                  )}
                </CardContent>
              </Card>
              );
            })()}
          </CardContent>
        </Card>
      )}

      {selectedCrew && activeFormTemplate && !templateNeedsSeaTime && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <LayoutTemplate className="h-5 w-5" />
              Generate form
            </CardTitle>
            <CardDescription>
              We&apos;ll resolve the fields in &quot;{activeFormTemplate.name}&quot; from the
              selected crew member&apos;s profile and download a filled PDF. This
              form doesn&apos;t need a date range.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              onClick={handleDownloadFormTemplate}
              disabled={isGeneratingTemplate}
              className="rounded-xl"
              size="lg"
            >
              {isGeneratingTemplate ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Generating…
                </>
              ) : (
                <>
                  <Download className="mr-2 h-4 w-4" />
                  Download filled form
                </>
              )}
            </Button>
          </CardContent>
        </Card>
      )}

      <Dialog open={sendTestimonialByEmailOpen} onOpenChange={(open) => { setSendTestimonialByEmailOpen(open); if (!open) setSendTestimonialByEmailValue(''); }}>
        <DialogContent className="rounded-xl max-w-md">
          <DialogHeader>
            <DialogTitle>Send testimonial to captain</DialogTitle>
            <DialogDescription>
              No active captain is assigned to this vessel. Enter the captain&apos;s email to send this testimonial for approval. They will receive a secure link to view, add comments, and approve or reject—same as the crew-to-captain flow.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="doc-captain-email">Captain email</Label>
              <Input
                id="doc-captain-email"
                type="email"
                placeholder="captain@example.com"
                value={sendTestimonialByEmailValue}
                onChange={(e) => setSendTestimonialByEmailValue(e.target.value)}
                className="rounded-xl"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSendTestimonialByEmailOpen(false)} disabled={isSendingTestimonialByEmail}>
                Cancel
              </Button>
              <Button onClick={handleSendTestimonialToCaptainByEmail} disabled={isSendingTestimonialByEmail}>
                {isSendingTestimonialByEmail ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <Send className="h-4 w-4 mr-2" />
                    Send for approval
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {crewList.length === 0 && !loadingCrew && (
        <Card>
          <CardContent className="pt-6">
            <p className="text-muted-foreground">No past or present crew members on your vessel. Add crew from the Crew page first.</p>
            <Button asChild variant="outline" className="mt-4">
              <Link href="/dashboard/crew">
                Go to Crew
                <ChevronRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
