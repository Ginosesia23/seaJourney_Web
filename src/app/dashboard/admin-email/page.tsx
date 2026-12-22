'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Code2,
  Loader2,
  Mail,
  Paintbrush,
  Search,
  Send,
  Ship,
  Sparkles,
  UserRound,
  Users,
  X,
} from 'lucide-react';

import { AdminPlanChangeEmail } from '@/components/admin/admin-plan-change-email';
import { useAdminGate } from '@/components/admin/ais-monitor/hooks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import type { AdminEmailAudience } from '@/lib/email/admin-email-types';
import {
  ADMIN_EMAIL_BRAND,
  DEFAULT_ADMIN_EMAIL_DESIGN,
  designAdminEmail,
  ensureFullEmailDocument,
  type AdminEmailCtaStyle,
  type AdminEmailDesign,
} from '@/lib/email/admin-email-template';
import { cn } from '@/lib/utils';
import { useSupabase } from '@/supabase';

const AdminEmailHtmlEditor = dynamic(
  () =>
    import('@/components/admin/admin-email-html-editor').then(
      (m) => m.AdminEmailHtmlEditor,
    ),
  {
    ssr: false,
    loading: () => (
      <Skeleton className="h-[420px] w-full rounded-md" />
    ),
  },
);

type EditorMode = 'design' | 'code';

type AudienceOption = {
  id: AdminEmailAudience;
  label: string;
  hint: string;
  icon: typeof Users;
};

const AUDIENCES: AudienceOption[] = [
  { id: 'all', label: 'Everyone', hint: 'All roles with an email', icon: Users },
  { id: 'crew', label: 'All crew', hint: 'users.role = crew', icon: UserRound },
  { id: 'captain', label: 'All captains', hint: 'users.role = captain', icon: UserRound },
  { id: 'vessel', label: 'All vessels', hint: 'Vessel manager accounts', icon: Ship },
  { id: 'selected', label: 'Selected users', hint: 'Pick people by name or email', icon: Search },
];

const PRESETS: Array<{
  id: string;
  label: string;
  patch: Partial<AdminEmailDesign>;
}> = [
  {
    id: 'update',
    label: 'Product update',
    patch: {
      subject: 'What’s new in SeaJourney',
      headline: 'What’s new',
      preheader: 'Fresh improvements are ready in SeaJourney.',
      ctaLabel: 'See what’s new',
      bodyText:
        'We’ve shipped improvements to SeaJourney.\n\nOpen the app or dashboard to explore what is new. Reply to this email if something does not look right.',
    },
  },
  {
    id: 'maintenance',
    label: 'Maintenance',
    patch: {
      subject: 'Scheduled maintenance',
      headline: 'Scheduled maintenance',
      preheader: 'Brief maintenance is coming up — here’s what to expect.',
      ctaLabel: 'Open dashboard',
      bodyText:
        'We will perform brief maintenance on SeaJourney.\n\nYou may see short interruptions — we will restore service as quickly as possible. Thank you for your patience.',
    },
  },
  {
    id: 'reminder',
    label: 'Please update',
    patch: {
      subject: 'Please update SeaJourney',
      headline: 'Update available',
      preheader: 'Please refresh or update to get the latest SeaJourney.',
      ctaLabel: 'Update now',
      bodyText:
        'A new version of SeaJourney is available.\n\nPlease refresh your browser or update the app to get the latest improvements and fixes.',
    },
  },
];

const CTA_STYLES: Array<{ id: AdminEmailCtaStyle; label: string }> = [
  { id: 'solid', label: 'Solid' },
  { id: 'pill', label: 'Pill' },
  { id: 'outline', label: 'Outline' },
];

type PickedUser = {
  id: string;
  email: string;
  name: string;
  role: string | null;
};

type RecipientPreview = {
  id: string;
  email: string;
  name: string;
  role: string | null;
};

type PreviewStats = {
  totalMatched: number;
  willSend: number;
  skippedOptOut: number;
  skippedNoEmail: number;
  recipients?: RecipientPreview[];
};

type RecapTarget = {
  type: 'user' | 'vessel';
  id: string;
  label: string;
  subtitle?: string;
  role?: string | null;
};

function chipClass(active: boolean) {
  return cn(
    'relative flex h-8 items-center gap-1.5 rounded-[4px] px-2.5 text-[11px] font-semibold transition-colors',
    active
      ? 'bg-sky-500/10 text-sky-800 dark:text-sky-300'
      : 'border border-zinc-200/80 bg-zinc-50/80 text-zinc-600 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-zinc-300',
  );
}

export default function AdminEmailPage() {
  const { toast } = useToast();
  const { supabase } = useSupabase();
  const { isAdmin, isChecking } = useAdminGate();

  const [audience, setAudience] = useState<AdminEmailAudience>('crew');
  const [editorMode, setEditorMode] = useState<EditorMode>('design');
  const [design, setDesign] = useState<AdminEmailDesign>({
    ...DEFAULT_ADMIN_EMAIL_DESIGN,
    colors: { ...ADMIN_EMAIL_BRAND },
  });
  const [customHtml, setCustomHtml] = useState('');
  const [excludeTesting, setExcludeTesting] = useState(true);
  const [selected, setSelected] = useState<PickedUser[]>([]);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PickedUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [preview, setPreview] = useState<PreviewStats | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [recipientsOpen, setRecipientsOpen] = useState(false);
  const [recipientQuery, setRecipientQuery] = useState('');
  /** Manually removed from a bulk audience (Everyone / crew / etc.). */
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [recapMonth, setRecapMonth] = useState('');
  const [recapLimit, setRecapLimit] = useState('50');
  const [recapRunning, setRecapRunning] = useState(false);
  const [recapSummary, setRecapSummary] = useState<string | null>(null);
  const [recapPreviewHtml, setRecapPreviewHtml] = useState<string | null>(null);
  const [recapPreviewMeta, setRecapPreviewMeta] = useState<string | null>(null);
  const [recapPreviewLoading, setRecapPreviewLoading] = useState(false);
  const [recapTarget, setRecapTarget] = useState<RecapTarget | null>(null);
  const [recapSearch, setRecapSearch] = useState('');
  const [recapSearchResults, setRecapSearchResults] = useState<RecapTarget[]>([]);
  const [recapSearching, setRecapSearching] = useState(false);
  const [automationLoading, setAutomationLoading] = useState(true);
  const [automationSaving, setAutomationSaving] = useState(false);
  const [monthlyRecapAutoEnabled, setMonthlyRecapAutoEnabled] = useState(true);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);

  const getToken = useCallback(async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  }, [supabase]);

  const selectedIds = useMemo(() => selected.map((u) => u.id), [selected]);

  const activeRecipients = useMemo(() => {
    const list = preview?.recipients || [];
    if (excludedIds.size === 0) return list;
    return list.filter((r) => !excludedIds.has(r.id));
  }, [preview?.recipients, excludedIds]);

  const excludedRecipients = useMemo(() => {
    const list = preview?.recipients || [];
    if (excludedIds.size === 0) return [];
    return list.filter((r) => excludedIds.has(r.id));
  }, [preview?.recipients, excludedIds]);

  const willSendCount = activeRecipients.length;

  const siteUrl = useMemo(() => {
    if (typeof window !== 'undefined') return window.location.origin;
    return process.env.NEXT_PUBLIC_SITE_URL || 'https://www.seajourney.co.uk';
  }, []);

  const designedHtml = useMemo(
    () =>
      designAdminEmail(
        { ...design, siteUrl },
        { firstName: 'Alex' },
      ),
    [design, siteUrl],
  );

  const previewHtml = useMemo(() => {
    if (editorMode === 'code') {
      return ensureFullEmailDocument(
        customHtml || designedHtml,
        design.subject || 'SeaJourney',
      );
    }
    return designedHtml;
  }, [editorMode, customHtml, designedHtml, design.subject]);

  const patchDesign = useCallback((patch: Partial<AdminEmailDesign>) => {
    setDesign((prev) => ({
      ...prev,
      ...patch,
      colors: patch.colors ? { ...prev.colors, ...patch.colors } : prev.colors,
    }));
  }, []);

  const switchEditorMode = (next: EditorMode) => {
    if (next === editorMode) return;
    if (next === 'code') {
      setCustomHtml(designedHtml);
    }
    setEditorMode(next);
  };

  const refreshPreview = useCallback(async () => {
    if (!isAdmin) return;
    if (audience === 'selected' && selectedIds.length === 0) {
      setPreview({
        totalMatched: 0,
        willSend: 0,
        skippedOptOut: 0,
        skippedNoEmail: 0,
        recipients: [],
      });
      return;
    }

    setPreviewLoading(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Not signed in');

      const params = new URLSearchParams({
        audience,
        excludeTesting: excludeTesting ? '1' : '0',
        includeList: '1',
      });
      if (audience === 'selected') {
        params.set('userIds', selectedIds.join(','));
      }

      const res = await fetch(`/api/admin/email/recipients?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error || 'Preview failed');
      }
      setPreview((await res.json()) as PreviewStats);
    } catch (err) {
      console.error('[admin-email] preview', err);
      toast({
        title: 'Could not preview recipients',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
      setPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  }, [isAdmin, audience, selectedIds, excludeTesting, getToken, toast]);

  useEffect(() => {
    if (isChecking || !isAdmin) return;
    const t = setTimeout(() => {
      void refreshPreview();
    }, 250);
    return () => clearTimeout(t);
  }, [isChecking, isAdmin, refreshPreview]);

  useEffect(() => {
    setRecipientQuery('');
    setExcludedIds(new Set());
  }, [audience, excludeTesting, selectedIds]);

  const excludeRecipient = useCallback((id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const restoreRecipient = useCallback((id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const clearExclusions = useCallback(() => setExcludedIds(new Set()), []);

  useEffect(() => {
    if (audience !== 'selected') return;
    const q = query.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const token = await getToken();
        if (!token) return;
        const res = await fetch(
          `/api/admin/email/users?q=${encodeURIComponent(q)}`,
          { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
        );
        if (!res.ok) return;
        const data = (await res.json()) as { users: PickedUser[] };
        if (!cancelled) setSearchResults(data.users || []);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [audience, query, getToken]);

  const applyPreset = (id: string) => {
    const preset = PRESETS.find((p) => p.id === id);
    if (!preset) return;
    patchDesign(preset.patch);
    if (editorMode === 'code') {
      setCustomHtml(
        designAdminEmail(
          {
            ...design,
            ...preset.patch,
            colors: design.colors,
            siteUrl,
          },
          { firstName: 'Alex' },
        ),
      );
    }
  };

  const toggleUser = (user: PickedUser) => {
    setSelected((prev) => {
      if (prev.some((p) => p.id === user.id)) {
        return prev.filter((p) => p.id !== user.id);
      }
      return [...prev, user];
    });
    setRecapTarget({
      type: 'user',
      id: user.id,
      label: user.name,
      subtitle: user.email,
      role: user.role,
    });
  };

  const setRecapTargetFromRecipient = (r: RecipientPreview) => {
    setRecapTarget({
      type: 'user',
      id: r.id,
      label: r.name,
      subtitle: r.email,
      role: r.role,
    });
  };

  const send = async (dryRun: boolean) => {
    if (!isAdmin) return;
    if (!design.subject.trim()) {
      toast({ title: 'Subject is required', variant: 'destructive' });
      return;
    }
    if (editorMode === 'design' && !design.bodyText.trim()) {
      toast({ title: 'Body is required', variant: 'destructive' });
      return;
    }
    if (editorMode === 'code' && !customHtml.trim()) {
      toast({ title: 'HTML is required in code mode', variant: 'destructive' });
      return;
    }
    if (audience === 'selected' && selected.length === 0) {
      toast({ title: 'Select at least one user', variant: 'destructive' });
      return;
    }
    if (willSendCount === 0) {
      toast({
        title: 'No recipients left',
        description: 'Restore someone or change the audience before sending.',
        variant: 'destructive',
      });
      return;
    }

    setSending(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Not signed in');

      const res = await fetch('/api/admin/email/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          audience,
          userIds: audience === 'selected' ? selectedIds : undefined,
          excludeUserIds: [...excludedIds],
          subject: design.subject.trim(),
          body: design.bodyText,
          html: editorMode === 'code' ? customHtml : undefined,
          mode: editorMode,
          excludeTesting,
          dryRun,
          design:
            editorMode === 'design'
              ? {
                  headline: design.headline,
                  preheader: design.preheader,
                  tagline: design.tagline,
                  showLogo: design.showLogo,
                  showAccentBar: design.showAccentBar,
                  showCta: design.showCta,
                  ctaLabel: design.ctaLabel,
                  ctaHref: design.ctaHref,
                  ctaStyle: design.ctaStyle,
                  showGreeting: design.showGreeting,
                  showFooter: design.showFooter,
                  footerNote: design.footerNote,
                  colors: design.colors,
                }
              : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        willSend?: number;
        sent?: number;
        failed?: number;
        skippedOptOut?: number;
        skippedNoEmail?: number;
      };
      if (!res.ok) throw new Error(data.error || 'Send failed');

      toast({
        title: dryRun ? 'Dry run complete' : 'Email sent',
        description: dryRun
          ? `Would send to ${data.willSend ?? 0} · skipped ${data.skippedOptOut ?? 0} opted out · ${data.skippedNoEmail ?? 0} no email`
          : `Sent ${data.sent ?? 0} · failed ${data.failed ?? 0} · skipped ${data.skippedOptOut ?? 0} opted out`,
      });
      void refreshPreview();
    } catch (err) {
      toast({
        title: dryRun ? 'Dry run failed' : 'Send failed',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setSending(false);
    }
  };

  const runMonthlyRecap = async (dryRun: boolean) => {
    setRecapRunning(true);
    setRecapSummary(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Not signed in');
      const limit = Number(recapLimit);
      const res = await fetch('/api/admin/email/monthly-recap', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dryRun,
          month: recapMonth.trim() || undefined,
          limit: Number.isFinite(limit) && limit > 0 ? limit : 50,
          userIds:
            audience === 'selected' && selectedIds.length > 0
              ? selectedIds
              : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        monthLabel?: string;
        dryRunCount?: number;
        sent?: number;
        skippedNoActivity?: number;
        skippedOptOut?: number;
        skippedNoEmail?: number;
        skippedDuplicate?: number;
        skippedTesting?: number;
        failed?: number;
      };
      if (!res.ok) throw new Error(data.error || 'Monthly recap failed');

      const summary = [
        data.monthLabel || 'month',
        dryRun
          ? `${data.dryRunCount ?? 0} would send`
          : `${data.sent ?? 0} sent`,
        `${data.skippedNoActivity ?? 0} no activity`,
        `${data.skippedOptOut ?? 0} opted out`,
        `${data.skippedDuplicate ?? 0} already sent`,
        `${data.failed ?? 0} failed`,
      ].join(' · ');
      setRecapSummary(summary);
      toast({
        title: dryRun ? 'Monthly recap dry run' : 'Monthly recap sent',
        description: summary,
      });
    } catch (err) {
      toast({
        title: 'Monthly recap failed',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setRecapRunning(false);
    }
  };

  const loadRecapPreview = useCallback(
    async (targetOverride?: RecapTarget | null) => {
      setRecapPreviewLoading(true);
      try {
        const token = await getToken();
        if (!token) throw new Error('Not signed in');
        const target = targetOverride === undefined ? recapTarget : targetOverride;
        const res = await fetch('/api/admin/email/monthly-recap', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            preview: true,
            month: recapMonth.trim() || undefined,
            userId: target?.type === 'user' ? target.id : undefined,
            vesselId: target?.type === 'vessel' ? target.id : undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          html?: string;
          subject?: string;
          monthLabel?: string;
          source?: string;
          firstName?: string;
          label?: string | null;
          vesselName?: string | null;
          resolveNote?: string | null;
        };
        if (!res.ok) throw new Error(data.error || 'Preview failed');
        setRecapPreviewHtml(data.html || null);
        const who =
          data.source === 'sample'
            ? 'sample data'
            : [
                data.vesselName ? `vessel ${data.vesselName}` : null,
                data.label || data.firstName || 'user',
                data.resolveNote,
              ]
                .filter(Boolean)
                .join(' · ');
        setRecapPreviewMeta(
          [data.subject, data.monthLabel, who].filter(Boolean).join(' · '),
        );
      } catch (err) {
        toast({
          title: 'Could not load preview',
          description: err instanceof Error ? err.message : 'Unknown error',
          variant: 'destructive',
        });
      } finally {
        setRecapPreviewLoading(false);
      }
    },
    [getToken, recapMonth, recapTarget, toast],
  );

  const emailMeRecapPreview = async () => {
    setRecapPreviewLoading(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Not signed in');
      const res = await fetch('/api/admin/email/monthly-recap', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          emailMe: true,
          month: recapMonth.trim() || undefined,
          userId: recapTarget?.type === 'user' ? recapTarget.id : undefined,
          vesselId: recapTarget?.type === 'vessel' ? recapTarget.id : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        emailedTo?: string;
        subject?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to email preview');
      toast({
        title: 'Preview emailed',
        description: `Sent to ${data.emailedTo}${data.subject ? ` · ${data.subject}` : ''}`,
      });
    } catch (err) {
      toast({
        title: 'Could not email preview',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setRecapPreviewLoading(false);
    }
  };

  // Search users + vessels for recap preview targeting.
  useEffect(() => {
    if (!isAdmin) return;
    const q = recapSearch.trim();
    if (q.length < 2) {
      setRecapSearchResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setRecapSearching(true);
        try {
          const token = await getToken();
          if (!token || cancelled) return;
          const res = await fetch(
            `/api/admin/email/monthly-recap?q=${encodeURIComponent(q)}`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          const data = (await res.json().catch(() => ({}))) as {
            targets?: RecapTarget[];
          };
          if (!cancelled) setRecapSearchResults(data.targets || []);
        } catch {
          if (!cancelled) setRecapSearchResults([]);
        } finally {
          if (!cancelled) setRecapSearching(false);
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAdmin, recapSearch, getToken]);

  // Auto-refresh preview when target or month changes.
  useEffect(() => {
    if (!isAdmin || !recapTarget) return;
    const timer = window.setTimeout(() => {
      void loadRecapPreview(recapTarget);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [isAdmin, recapTarget, recapMonth, loadRecapPreview]);

  // Load automated-email kill switches.
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    void (async () => {
      setAutomationLoading(true);
      try {
        const token = await getToken();
        if (!token || cancelled) return;
        const res = await fetch('/api/admin/email/automation', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json().catch(() => ({}))) as {
          settings?: { monthlyCrewRecapEnabled?: boolean };
        };
        if (!cancelled && res.ok && data.settings) {
          setMonthlyRecapAutoEnabled(
            data.settings.monthlyCrewRecapEnabled !== false,
          );
        }
      } catch {
        // Keep defaults on.
      } finally {
        if (!cancelled) setAutomationLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin, getToken]);

  const generateWithAi = async () => {
    const prompt = aiPrompt.trim();
    if (!prompt) {
      toast({
        title: 'Describe the email',
        description: 'e.g. “Announce AIS map improvements and link to the dashboard.”',
        variant: 'destructive',
      });
      return;
    }
    setAiGenerating(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Not signed in');
      const res = await fetch('/api/admin/email/generate', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt,
          siteUrl,
          current: {
            subject: design.subject,
            preheader: design.preheader,
            headline: design.headline,
            bodyText: design.bodyText,
            showGreeting: design.showGreeting,
            showCta: design.showCta,
            ctaLabel: design.ctaLabel,
            ctaHref: design.ctaHref,
            ctaStyle: design.ctaStyle,
            footerNote: design.footerNote,
          },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        design?: Partial<AdminEmailDesign>;
        html?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Generate failed');
      if (!data.design) throw new Error('No draft returned');

      setDesign((prev) => ({
        ...prev,
        ...data.design,
        colors: {
          ...(prev.colors || ADMIN_EMAIL_BRAND),
          ...(data.design?.colors || {}),
        },
        siteUrl,
      }));

      if (editorMode === 'code' && data.html) {
        setCustomHtml(data.html);
      } else if (editorMode === 'code') {
        setCustomHtml(
          designAdminEmail(
            {
              ...design,
              ...data.design,
              colors: {
                ...(design.colors || ADMIN_EMAIL_BRAND),
                ...(data.design?.colors || {}),
              },
              siteUrl,
            },
            { firstName: 'Alex' },
          ),
        );
      }

      toast({
        title: 'Draft generated',
        description:
          editorMode === 'code'
            ? 'Filled Design fields and Code HTML — edit either, then preview.'
            : 'Filled the Design fields — tweak and preview on the right.',
      });
    } catch (err) {
      toast({
        title: 'Could not generate email',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setAiGenerating(false);
    }
  };

  const saveAutomationSetting = async (patch: {
    monthlyCrewRecapEnabled?: boolean;
  }) => {
    const prev = monthlyRecapAutoEnabled;
    if (typeof patch.monthlyCrewRecapEnabled === 'boolean') {
      setMonthlyRecapAutoEnabled(patch.monthlyCrewRecapEnabled);
    }
    setAutomationSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Not signed in');
      const res = await fetch('/api/admin/email/automation', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        settings?: { monthlyCrewRecapEnabled?: boolean };
      };
      if (!res.ok) throw new Error(data.error || 'Save failed');
      if (data.settings) {
        setMonthlyRecapAutoEnabled(
          data.settings.monthlyCrewRecapEnabled !== false,
        );
      }
      toast({
        title: 'Automation updated',
        description:
          typeof patch.monthlyCrewRecapEnabled === 'boolean'
            ? patch.monthlyCrewRecapEnabled
              ? 'Monthly recaps will send on the 1st.'
              : 'Monthly recap cron is paused.'
            : 'Saved.',
      });
    } catch (err) {
      setMonthlyRecapAutoEnabled(prev);
      toast({
        title: 'Could not save automation setting',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setAutomationSaving(false);
    }
  };

  if (isChecking) {
    return (
      <div className="space-y-4 p-1">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!isAdmin) return null;

  const colors = design.colors || ADMIN_EMAIL_BRAND;

  return (
    <div className="flex flex-col gap-5">
      <div className="space-y-1 border-b border-border pb-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Mail className="h-3.5 w-3.5" />
          <span>Admin</span>
          <span className="text-border">/</span>
          <span className="text-foreground">Email</span>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-medium tracking-tight">Email</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Design a branded SeaJourney email, or switch to Code for full HTML
              control. Preview updates live.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={sending}
              onClick={() => void send(true)}
            >
              Dry run
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={sending || willSendCount === 0}
              onClick={() => void send(false)}
            >
              {sending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-2 h-4 w-4" />
              )}
              Send to {willSendCount}
            </Button>
          </div>
        </div>
      </div>

      <AdminPlanChangeEmail />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,420px)]">
        <div className="min-w-0 space-y-5">
          <section className="rounded-md border border-border bg-background">
            <div className="border-b border-border bg-muted/40 px-4 py-2.5">
              <h2 className="text-xs font-medium">Audience</h2>
            </div>
            <div className="space-y-4 px-4 py-4">
              <div className="flex flex-wrap gap-1.5">
                {AUDIENCES.map(({ id, label, hint, icon: Icon }) => {
                  const active = audience === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      title={hint}
                      onClick={() => setAudience(id)}
                      className={chipClass(active)}
                      style={
                        active
                          ? { boxShadow: 'inset 0 0 0 1.5px hsl(199 89% 48%)' }
                          : undefined
                      }
                    >
                      <Icon className="h-3 w-3" />
                      {label}
                    </button>
                  );
                })}
              </div>

              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={excludeTesting}
                  onChange={(e) => setExcludeTesting(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-border"
                />
                Exclude testing accounts
              </label>

              {audience === 'selected' ? (
                <div className="space-y-3 rounded-md border border-border/70 p-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search by name or email…"
                      className="h-8 pl-8 text-sm"
                    />
                  </div>
                  {searching ? (
                    <p className="text-xs text-muted-foreground">Searching…</p>
                  ) : null}
                  {searchResults.length > 0 ? (
                    <ul className="max-h-40 space-y-1 overflow-y-auto">
                      {searchResults.map((u) => {
                        const checked = selected.some((s) => s.id === u.id);
                        return (
                          <li key={u.id}>
                            <button
                              type="button"
                              onClick={() => toggleUser(u)}
                              className={cn(
                                'flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                                checked
                                  ? 'bg-sky-500/10 text-sky-900 dark:text-sky-200'
                                  : 'hover:bg-muted',
                              )}
                            >
                              <span className="min-w-0 truncate">
                                <span className="font-medium">{u.name}</span>
                                <span className="text-muted-foreground">
                                  {' '}
                                  · {u.email}
                                </span>
                              </span>
                              <span className="ml-2 shrink-0 text-[10px] uppercase text-muted-foreground">
                                {u.role || '—'}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                  {selected.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {selected.map((u) => (
                        <span
                          key={u.id}
                          className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 text-[11px]"
                        >
                          {u.name}
                          <button
                            type="button"
                            aria-label={`Remove ${u.name}`}
                            onClick={() =>
                              setSelected((prev) =>
                                prev.filter((p) => p.id !== u.id),
                              )
                            }
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No users selected yet.
                    </p>
                  )}
                </div>
              ) : null}

              <div className="space-y-2 rounded-md border border-dashed border-border/70 bg-muted/20 px-3 py-2">
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  {previewLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : preview ? (
                    <>
                      <span>
                        <span className="font-semibold text-foreground">
                          {willSendCount}
                        </span>{' '}
                        will receive
                      </span>
                      {excludedIds.size > 0 ? (
                        <>
                          <span>·</span>
                          <span>{excludedIds.size} removed</span>
                        </>
                      ) : null}
                      <span>·</span>
                      <span>{preview.skippedOptOut} opted out</span>
                      <span>·</span>
                      <span>{preview.skippedNoEmail} no email</span>
                    </>
                  ) : (
                    <span>Recipient preview unavailable</span>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-7"
                    onClick={() => void refreshPreview()}
                  >
                    Refresh
                  </Button>
                </div>

                {preview && (preview.recipients?.length || 0) > 0 ? (
                  <div className="border-t border-border/50 pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setRecipientsOpen((v) => !v)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-foreground"
                        aria-expanded={recipientsOpen}
                      >
                        {recipientsOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        )}
                        Recipients ({willSendCount}
                        {excludedIds.size > 0
                          ? ` · ${excludedIds.size} removed`
                          : ''}
                        )
                      </button>
                      {excludedIds.size > 0 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 shrink-0 text-[11px]"
                          onClick={clearExclusions}
                        >
                          Restore all
                        </Button>
                      ) : null}
                    </div>

                    {recipientsOpen ? (
                      <div className="mt-2 space-y-2">
                        {(preview.recipients?.length || 0) > 8 ? (
                          <div className="relative">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                            <Input
                              value={recipientQuery}
                              onChange={(e) => setRecipientQuery(e.target.value)}
                              placeholder="Filter recipients…"
                              className="h-8 pl-8 text-sm"
                            />
                          </div>
                        ) : null}
                        <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-md border border-border/60 bg-background p-1">
                          {activeRecipients
                            .filter((r) => {
                              const q = recipientQuery.trim().toLowerCase();
                              if (!q) return true;
                              return (
                                r.name.toLowerCase().includes(q) ||
                                r.email.toLowerCase().includes(q) ||
                                (r.role || '').toLowerCase().includes(q)
                              );
                            })
                            .map((r) => (
                              <li
                                key={r.id}
                                className={cn(
                                  'flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted/50',
                                  recapTarget?.type === 'user' &&
                                    recapTarget.id === r.id &&
                                    'bg-sky-500/10',
                                )}
                              >
                                <button
                                  type="button"
                                  title="Preview monthly recap for this person"
                                  onClick={() => setRecapTargetFromRecipient(r)}
                                  className="min-w-0 flex-1 truncate text-left"
                                >
                                  <span className="font-medium text-foreground">
                                    {r.name}
                                  </span>
                                  <span className="text-muted-foreground">
                                    {' '}
                                    · {r.email}
                                  </span>
                                </button>
                                <span className="flex shrink-0 items-center gap-1.5">
                                  <span className="text-[10px] uppercase text-muted-foreground">
                                    {r.role || '—'}
                                  </span>
                                  <button
                                    type="button"
                                    title={`Remove ${r.name}`}
                                    aria-label={`Remove ${r.name}`}
                                    onClick={() => excludeRecipient(r.id)}
                                    className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </span>
                              </li>
                            ))}
                          {activeRecipients.length === 0 ? (
                            <li className="px-2 py-3 text-center text-xs text-muted-foreground">
                              Everyone in this audience was removed.
                            </li>
                          ) : null}
                        </ul>

                        {excludedRecipients.length > 0 ? (
                          <div className="space-y-1">
                            <p className="text-[11px] font-medium text-muted-foreground">
                              Removed ({excludedRecipients.length})
                            </p>
                            <ul className="max-h-32 space-y-0.5 overflow-y-auto rounded-md border border-border/50 bg-muted/30 p-1">
                              {excludedRecipients.map((r) => (
                                <li
                                  key={r.id}
                                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground"
                                >
                                  <span className="min-w-0 truncate line-through">
                                    {r.name}
                                    <span className="no-underline">
                                      {' '}
                                      · {r.email}
                                    </span>
                                  </span>
                                  <button
                                    type="button"
                                    className="shrink-0 text-[11px] font-medium text-sky-700 hover:underline dark:text-sky-300"
                                    onClick={() => restoreRecipient(r.id)}
                                  >
                                    Restore
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          <section className="rounded-md border border-border bg-background">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
              <div>
                <h2 className="text-xs font-medium">Composer</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Design mode builds the branded template · Code mode is full HTML
                </p>
              </div>
              <div className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => switchEditorMode('design')}
                  className={chipClass(editorMode === 'design')}
                  style={
                    editorMode === 'design'
                      ? { boxShadow: 'inset 0 0 0 1.5px hsl(199 89% 48%)' }
                      : undefined
                  }
                >
                  <Paintbrush className="h-3 w-3" />
                  Design
                </button>
                <button
                  type="button"
                  onClick={() => switchEditorMode('code')}
                  className={chipClass(editorMode === 'code')}
                  style={
                    editorMode === 'code'
                      ? { boxShadow: 'inset 0 0 0 1.5px hsl(199 89% 48%)' }
                      : undefined
                  }
                >
                  <Code2 className="h-3 w-3" />
                  Code
                </button>
              </div>
            </div>

            <div className="space-y-4 px-4 py-4">
              <div className="space-y-2 rounded-md border border-border/70 bg-muted/20 p-3">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  <Label htmlFor="admin-email-ai-prompt" className="text-xs">
                    AI draft
                  </Label>
                </div>
                <Textarea
                  id="admin-email-ai-prompt"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  rows={3}
                  maxLength={4000}
                  placeholder="Describe the email… e.g. Tell crew about the new monthly sea-time recap, keep it short, CTA to Settings."
                  className="resize-y text-sm"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={aiGenerating || !aiPrompt.trim()}
                    onClick={() => void generateWithAi()}
                  >
                    {aiGenerating ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="mr-2 h-4 w-4" />
                    )}
                    {aiGenerating ? 'Generating…' : 'Generate email'}
                  </Button>
                  <p className="text-[11px] text-muted-foreground">
                    Uses the current draft as context when refining. Fills Design
                    fields{editorMode === 'code' ? ' and Code HTML' : ''}.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id)}
                    className="rounded-[4px] border border-zinc-200/80 bg-zinc-50/80 px-2.5 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-zinc-300"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="admin-email-subject">Subject</Label>
                <Input
                  id="admin-email-subject"
                  value={design.subject}
                  onChange={(e) => patchDesign({ subject: e.target.value })}
                  maxLength={200}
                  placeholder="Subject line"
                />
              </div>

              {editorMode === 'code' ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="admin-email-html">HTML</Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-[11px]"
                      onClick={() => setCustomHtml(designedHtml)}
                    >
                      Reset from design
                    </Button>
                  </div>
                  <AdminEmailHtmlEditor
                    value={customHtml}
                    onChange={setCustomHtml}
                    minHeight={420}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Syntax-highlighted HTML editor. Full documents are sent as-is;
                    fragments are wrapped. Use{' '}
                    <code className="rounded bg-muted px-1">{'{firstName}'}</code>{' '}
                    only in Design mode for personalisation.
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-email-headline">Header headline</Label>
                      <Input
                        id="admin-email-headline"
                        value={design.headline || ''}
                        onChange={(e) => patchDesign({ headline: e.target.value })}
                        placeholder="Optional title in the header"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-email-preheader">Preheader</Label>
                      <Input
                        id="admin-email-preheader"
                        value={design.preheader || ''}
                        onChange={(e) => patchDesign({ preheader: e.target.value })}
                        placeholder="Inbox preview text"
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="admin-email-tagline">Tagline</Label>
                      <Input
                        id="admin-email-tagline"
                        value={design.tagline || ''}
                        onChange={(e) => patchDesign({ tagline: e.target.value })}
                        placeholder="Under the logo"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="admin-email-body">Body</Label>
                    <Textarea
                      id="admin-email-body"
                      value={design.bodyText}
                      onChange={(e) => patchDesign({ bodyText: e.target.value })}
                      rows={8}
                      placeholder="Write your announcement…"
                      className="min-h-[160px] resize-y"
                    />
                  </div>

                  <div className="space-y-3 rounded-md border border-border/70 bg-muted/20 p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      Layout
                    </p>
                    {(
                      [
                        ['showLogo', 'SeaJourney logo', design.showLogo !== false],
                        ['showAccentBar', 'Accent bar', design.showAccentBar !== false],
                        ['showGreeting', 'Personal greeting', design.showGreeting !== false],
                        ['showCta', 'Call-to-action button', design.showCta !== false],
                        ['showFooter', 'Footer note', design.showFooter !== false],
                      ] as const
                    ).map(([key, label, checked]) => (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-3"
                      >
                        <p className="text-sm font-medium">{label}</p>
                        <Switch
                          checked={checked}
                          onCheckedChange={(v) => patchDesign({ [key]: v })}
                          aria-label={label}
                        />
                      </div>
                    ))}

                    {design.showCta !== false ? (
                      <div className="grid gap-3 border-t border-border/60 pt-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="admin-email-cta-label">Button label</Label>
                          <Input
                            id="admin-email-cta-label"
                            value={design.ctaLabel || ''}
                            onChange={(e) =>
                              patchDesign({ ctaLabel: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="admin-email-cta-href">Button link</Label>
                          <Input
                            id="admin-email-cta-href"
                            value={design.ctaHref || ''}
                            onChange={(e) =>
                              patchDesign({ ctaHref: e.target.value })
                            }
                            placeholder="/dashboard"
                          />
                        </div>
                        <div className="space-y-1.5 sm:col-span-2">
                          <Label>Button style</Label>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {CTA_STYLES.map((s) => {
                              const active = (design.ctaStyle || 'solid') === s.id;
                              return (
                                <button
                                  key={s.id}
                                  type="button"
                                  onClick={() => patchDesign({ ctaStyle: s.id })}
                                  className={chipClass(active)}
                                  style={
                                    active
                                      ? {
                                          boxShadow:
                                            'inset 0 0 0 1.5px hsl(199 89% 48%)',
                                        }
                                      : undefined
                                  }
                                >
                                  {s.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {design.showFooter !== false ? (
                      <div className="space-y-1.5 border-t border-border/60 pt-3">
                        <Label htmlFor="admin-email-footer">Footer note</Label>
                        <Textarea
                          id="admin-email-footer"
                          value={design.footerNote || ''}
                          onChange={(e) =>
                            patchDesign({ footerNote: e.target.value })
                          }
                          rows={3}
                        />
                      </div>
                    ) : null}
                  </div>

                  <div className="space-y-3 rounded-md border border-border/70 bg-muted/20 p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      Brand colours
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {(
                        [
                          ['primary', 'Primary'],
                          ['primaryDeep', 'Header deep'],
                          ['accent', 'Accent'],
                          ['background', 'Page background'],
                          ['card', 'Card'],
                          ['text', 'Body text'],
                        ] as const
                      ).map(([key, label]) => (
                        <div key={key} className="space-y-1.5">
                          <Label htmlFor={`color-${key}`}>{label}</Label>
                          <div className="flex items-center gap-2">
                            <input
                              id={`color-${key}`}
                              type="color"
                              value={colors[key] || '#172b42'}
                              onChange={(e) =>
                                patchDesign({
                                  colors: { ...colors, [key]: e.target.value },
                                })
                              }
                              className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent p-0.5"
                            />
                            <Input
                              value={colors[key] || ''}
                              onChange={(e) =>
                                patchDesign({
                                  colors: { ...colors, [key]: e.target.value },
                                })
                              }
                              className="h-8 font-mono text-xs"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8"
                      onClick={() =>
                        patchDesign({ colors: { ...ADMIN_EMAIL_BRAND } })
                      }
                    >
                      Reset SeaJourney colours
                    </Button>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>

        <aside className="min-w-0 xl:sticky xl:top-4 xl:self-start">
          <div className="overflow-hidden rounded-md border border-border bg-background shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
              <div>
                <h2 className="text-xs font-medium">Live preview</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {editorMode === 'design'
                    ? 'From designAdminEmail()'
                    : 'From custom HTML'}
                </p>
              </div>
              <span className="truncate text-[11px] text-muted-foreground">
                {design.subject.trim() || 'No subject'}
              </span>
            </div>
            <div className="border-b border-border bg-[#eef2f7] px-3 py-2 text-[11px] text-zinc-600">
              <p>
                <span className="font-medium text-zinc-800">From</span> SeaJourney
                &lt;team@seajourney.co.uk&gt;
              </p>
              <p className="mt-0.5 truncate">
                <span className="font-medium text-zinc-800">Subject</span>{' '}
                {design.subject.trim() || '—'}
              </p>
            </div>
            <div className="bg-[#dfe7f1] p-3 sm:p-4">
              <iframe
                title="Email preview"
                srcDoc={previewHtml}
                className="h-[min(72vh,760px)] w-full rounded-md border border-black/5 bg-white shadow-sm"
                sandbox=""
              />
            </div>
          </div>
        </aside>
      </div>

      <section className="rounded-md border border-border bg-background">
        <div className="border-b border-border bg-muted/40 px-4 py-2.5">
          <h2 className="text-xs font-medium">Automated emails</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Turn whole campaigns on or off. When off, the scheduled cron skips
            sending. Preview and limited test sends still work. Crew can also
            opt out of each type in their Settings.
          </p>
        </div>
        <div className="divide-y divide-border">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                Monthly sea-time recap
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                1st of each month · 09:00 UTC · crew &amp; captains who have the
                preference on
              </p>
            </div>
            <Switch
              checked={monthlyRecapAutoEnabled}
              disabled={automationLoading || automationSaving}
              onCheckedChange={(v) =>
                void saveAutomationSetting({ monthlyCrewRecapEnabled: v })
              }
              aria-label="Enable monthly sea-time recap automation"
            />
          </div>
        </div>
      </section>

      <section className="rounded-md border border-border bg-background">
        <div className="border-b border-border bg-muted/40 px-4 py-2.5">
          <h2 className="text-xs font-medium">Monthly sea-time recap</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Search a crew member or vessel below — preview updates with their real
            month data. Vessel picks the most-active crew on board. Or click a
            name in the Audience recipient list.
          </p>
        </div>
        <div className="space-y-3 border-b border-border px-4 py-4">
          <div className="relative max-w-lg">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={recapSearch}
              onChange={(e) => setRecapSearch(e.target.value)}
              placeholder="Search user or vessel for preview…"
              className="h-8 pl-8 text-sm"
            />
          </div>
          {recapSearching ? (
            <p className="text-xs text-muted-foreground">Searching…</p>
          ) : null}
          {recapSearchResults.length > 0 ? (
            <ul className="max-h-44 max-w-lg space-y-1 overflow-y-auto rounded-md border border-border/70 p-1">
              {recapSearchResults.map((t) => {
                const active =
                  recapTarget?.type === t.type && recapTarget.id === t.id;
                return (
                  <li key={`${t.type}-${t.id}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setRecapTarget(t);
                        setRecapSearch('');
                        setRecapSearchResults([]);
                      }}
                      className={cn(
                        'flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                        active
                          ? 'bg-sky-500/10 text-sky-900 dark:text-sky-200'
                          : 'hover:bg-muted',
                      )}
                    >
                      <span className="min-w-0 truncate">
                        <span className="font-medium">{t.label}</span>
                        <span className="text-muted-foreground">
                          {' '}
                          · {t.subtitle}
                        </span>
                      </span>
                      <span className="ml-2 shrink-0 text-[10px] uppercase text-muted-foreground">
                        {t.type === 'vessel' ? 'vessel' : t.role || 'user'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {recapTarget ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">Previewing</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 text-[11px] font-medium">
                {recapTarget.type === 'vessel' ? (
                  <Ship className="h-3 w-3" />
                ) : (
                  <UserRound className="h-3 w-3" />
                )}
                {recapTarget.label}
                <button
                  type="button"
                  aria-label="Clear preview target"
                  onClick={() => {
                    setRecapTarget(null);
                    setRecapPreviewHtml(null);
                    setRecapPreviewMeta(null);
                  }}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              No target selected — Preview uses sample stats.
            </p>
          )}
        </div>
        <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="recap-month" className="text-xs">
              Month (YYYY-MM)
            </Label>
            <Input
              id="recap-month"
              placeholder="Previous month"
              value={recapMonth}
              onChange={(e) => setRecapMonth(e.target.value)}
              className="h-8 w-40 text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="recap-limit" className="text-xs">
              Limit
            </Label>
            <Input
              id="recap-limit"
              type="number"
              min={1}
              max={500}
              value={recapLimit}
              onChange={(e) => setRecapLimit(e.target.value)}
              className="h-8 w-24 text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={recapPreviewLoading}
              onClick={() => void loadRecapPreview()}
            >
              {recapPreviewLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Preview
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={recapPreviewLoading}
              onClick={() => void emailMeRecapPreview()}
            >
              Email me
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={recapRunning}
              onClick={() => void runMonthlyRecap(true)}
            >
              {recapRunning ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Dry run
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={
                recapRunning ||
                (audience === 'selected' && selectedIds.length === 0)
              }
              onClick={() => void runMonthlyRecap(false)}
            >
              Send limited
            </Button>
          </div>
        </div>
        {recapSummary ? (
          <p className="border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground">
            {recapSummary}
          </p>
        ) : null}
        {recapPreviewHtml ? (
          <div className="border-t border-border">
            <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-2">
              <p className="truncate text-[11px] text-muted-foreground">
                {recapPreviewMeta || 'Recap preview'}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  setRecapPreviewHtml(null);
                  setRecapPreviewMeta(null);
                }}
              >
                Close
              </Button>
            </div>
            <div className="bg-[#dfe7f1] p-3 sm:p-4">
              <iframe
                title="Monthly recap preview"
                srcDoc={recapPreviewHtml}
                className="h-[min(70vh,720px)] w-full rounded-md border border-black/5 bg-white shadow-sm"
                sandbox=""
              />
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
