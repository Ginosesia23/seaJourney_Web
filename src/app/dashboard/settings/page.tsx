'use client';

import Link from 'next/link';
import { useTheme } from 'next-themes';
import {
  ChevronRight,
  Monitor,
  Moon,
  PenTool,
  Shield,
  Sun,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useActivityRail } from '@/components/activity-rail/activity-rail-provider';
import { CalendarColorSettings } from '@/components/dashboard/calendar-color-settings';
import {
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
} from '@/components/dashboard/settings-page-ui';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useSidebar } from '@/components/ui/sidebar';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useDoc } from '@/supabase/database';
import { useSupabase, useUser } from '@/supabase';
import type { UserProfile } from '@/lib/types';

const THEMES = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
] as const;

export default function SettingsPage() {
  const { user } = useUser();
  const { supabase } = useSupabase();
  const { toast } = useToast();
  const { data: userProfile } = useDoc<UserProfile>('users', user?.id);
  const { theme, setTheme, resolvedTheme } = useTheme();
  const { open: sidebarOpen, setOpen: setSidebarOpen } = useSidebar();
  const { open: railOpen, setOpen: setRailOpen } = useActivityRail();

  const [emailProductUpdates, setEmailProductUpdates] = useState(true);
  const [emailMonthlyRecap, setEmailMonthlyRecap] = useState(true);
  const [emailPrefLoading, setEmailPrefLoading] = useState(true);
  const [emailPrefSaving, setEmailPrefSaving] = useState(false);

  const role = (userProfile?.role || '').toString().toLowerCase();
  const isCaptain = role === 'captain';
  const isVessel = role === 'vessel';
  const showMonthlyRecapPref = role === 'crew' || role === 'captain';
  const activeTheme = theme || 'system';

  useEffect(() => {
    if (!user?.id) {
      setEmailPrefLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setEmailPrefLoading(true);
      const { data, error } = await supabase
        .from('app_user_notification_preferences')
        .select('email_product_updates, email_monthly_recap')
        .eq('user_id', user.id)
        .maybeSingle();
      if (cancelled) return;
      if (error && (error.message?.includes('email_product_updates') || error.code === '42703')) {
        // Migration not applied yet — keep defaults on.
        setEmailProductUpdates(true);
        setEmailMonthlyRecap(true);
      } else if (!error && data) {
        setEmailProductUpdates(
          typeof data.email_product_updates === 'boolean'
            ? data.email_product_updates
            : true,
        );
        setEmailMonthlyRecap(
          typeof data.email_monthly_recap === 'boolean'
            ? data.email_monthly_recap
            : true,
        );
      } else {
        setEmailProductUpdates(true);
        setEmailMonthlyRecap(true);
      }
      setEmailPrefLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, user?.id]);

  const saveEmailPrefs = useCallback(
    async (patch: {
      email_product_updates?: boolean;
      email_monthly_recap?: boolean;
    }) => {
      if (!user?.id) return;
      const prevProduct = emailProductUpdates;
      const prevRecap = emailMonthlyRecap;
      if (typeof patch.email_product_updates === 'boolean') {
        setEmailProductUpdates(patch.email_product_updates);
      }
      if (typeof patch.email_monthly_recap === 'boolean') {
        setEmailMonthlyRecap(patch.email_monthly_recap);
      }
      setEmailPrefSaving(true);
      try {
        const { error } = await supabase
          .from('app_user_notification_preferences')
          .upsert(
            {
              user_id: user.id,
              ...patch,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'user_id' },
          );
        if (error) throw error;
      } catch (err) {
        setEmailProductUpdates(prevProduct);
        setEmailMonthlyRecap(prevRecap);
        toast({
          title: 'Could not save email preference',
          description: err instanceof Error ? err.message : 'Unknown error',
          variant: 'destructive',
        });
      } finally {
        setEmailPrefSaving(false);
      }
    },
    [supabase, user?.id, toast, emailProductUpdates, emailMonthlyRecap],
  );

  const accountLinks = useMemo(() => {
    const links = [
      {
        href: '/dashboard/profile',
        label: isVessel ? 'Vessel profile' : 'Profile',
        hint: isVessel ? 'Vessel details and account' : 'Name, position, and official details',
        icon: User,
      },
      {
        href: '/dashboard/privacy',
        label: 'Data & privacy',
        hint: 'How we store and use your data',
        icon: Shield,
      },
    ];
    if (isCaptain) {
      links.splice(1, 0, {
        href: '/dashboard/settings/signature',
        label: 'Signature',
        hint: 'Saved captain signature for documents',
        icon: PenTool,
      });
    }
    return links;
  }, [isCaptain, isVessel]);

  return (
    <div className="flex flex-col gap-6">
      <SettingsPageHeader
        title="Settings"
        description="Theme, calendar colors, and how the dashboard is laid out on this device."
      />

      <SettingsSection
        title="Appearance"
        description="Applies to the whole dashboard on this browser."
      >
        <SettingsRow
          label="Theme"
          hint={
            resolvedTheme
              ? `Currently ${resolvedTheme} on this device.`
              : 'Choose light, dark, or follow the system.'
          }
        >
          <div className="flex items-center gap-0.5 rounded-md border border-border bg-muted/40 p-0.5">
            {THEMES.map((option) => {
              const Icon = option.icon;
              const selected = activeTheme === option.id;
              return (
                <Button
                  key={option.id}
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setTheme(option.id)}
                  className={cn(
                    'h-7 rounded-[5px] px-2.5 text-xs',
                    selected
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="mr-1.5 h-3.5 w-3.5" />
                  {option.label}
                </Button>
              );
            })}
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title="Calendar colors"
        description="How logged days look on Calendar, Daily log, crew calendar, leave planner, and charts."
      >
        <CalendarColorSettings />
      </SettingsSection>

      <SettingsSection
        title="Email"
        description="Controls announcement and recap emails from SeaJourney. Transactional mail (invites, billing, sea-time) is always sent."
      >
        <div className="divide-y divide-border">
          <SettingsRow
            label="Product updates & announcements"
            hint="When off, you won’t get admin emails about new features or maintenance."
          >
            <Switch
              checked={emailProductUpdates}
              disabled={emailPrefLoading || emailPrefSaving || !user?.id}
              onCheckedChange={(v) =>
                void saveEmailPrefs({ email_product_updates: v })
              }
              aria-label="Product updates and announcements emails"
            />
          </SettingsRow>
          {showMonthlyRecapPref ? (
            <SettingsRow
              label="Monthly sea-time recap"
              hint="A personalized email at the start of each month summarizing what you logged."
            >
              <Switch
                checked={emailMonthlyRecap}
                disabled={emailPrefLoading || emailPrefSaving || !user?.id}
                onCheckedChange={(v) =>
                  void saveEmailPrefs({ email_monthly_recap: v })
                }
                aria-label="Monthly sea-time recap emails"
              />
            </SettingsRow>
          ) : null}
        </div>
      </SettingsSection>

      <SettingsSection
        title="Layout"
        description="Saved on this device. Keyboard: B for the left nav, period for the attention bar."
      >
        <div className="divide-y divide-border">
          <SettingsRow
            label="Keep left navigation open"
            hint="When off, the sidebar collapses to icons."
          >
            <Switch
              checked={sidebarOpen}
              onCheckedChange={setSidebarOpen}
              aria-label="Keep left navigation open"
            />
          </SettingsRow>
          <SettingsRow
            label="Keep attention bar open"
            hint="The right-hand inbox and missing-log list."
          >
            <Switch
              checked={railOpen}
              onCheckedChange={setRailOpen}
              aria-label="Keep attention bar open"
            />
          </SettingsRow>
        </div>
      </SettingsSection>

      <SettingsSection title="Account" description="Profile, signature, and privacy." flush>
        <div className="divide-y divide-border">
          {accountLinks.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40 sm:px-5"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40">
                  <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-foreground">{item.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{item.hint}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </Link>
            );
          })}
        </div>
      </SettingsSection>
    </div>
  );
}
