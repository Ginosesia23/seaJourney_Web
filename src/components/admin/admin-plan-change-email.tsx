'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Search, Send, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  noticeKeyForCurrentTier,
  PLAN_CHANGE_NOTICE_PLANS,
  type PlanChangeNoticeKey,
  type PlanChangeNoticeTiming,
} from '@/lib/email/plan-change-notice';
import { formatSubscriptionTierLabel } from '@/lib/subscription-tier-labels';
import { cn } from '@/lib/utils';
import { useSupabase } from '@/supabase';

type PickedUser = {
  id: string;
  email: string;
  name: string;
  role: string | null;
  subscriptionTier?: string | null;
};

export function AdminPlanChangeEmail() {
  const { toast } = useToast();
  const { supabase } = useSupabase();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<PickedUser[]>([]);
  const [user, setUser] = useState<PickedUser | null>(null);
  const [fromKey, setFromKey] = useState<PlanChangeNoticeKey | ''>('');
  const [toKey, setToKey] = useState<PlanChangeNoticeKey | ''>('');
  const [timing, setTiming] = useState<PlanChangeNoticeTiming>('already_applied');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [extraNote, setExtraNote] = useState('');
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewSubject, setPreviewSubject] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [sending, setSending] = useState(false);

  const getToken = useCallback(async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  }, [supabase]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const token = await getToken();
        if (!token) return;
        const res = await fetch(`/api/admin/email/users?q=${encodeURIComponent(q)}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as { users: PickedUser[] };
        if (!cancelled) setResults(data.users || []);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, getToken]);

  const crewPlans = useMemo(
    () => PLAN_CHANGE_NOTICE_PLANS.filter((plan) => plan.group === 'crew'),
    [],
  );
  const vesselPlans = useMemo(
    () => PLAN_CHANGE_NOTICE_PLANS.filter((plan) => plan.group === 'vessel'),
    [],
  );

  const pickUser = (next: PickedUser) => {
    setUser(next);
    setQuery('');
    setResults([]);
    setPreviewHtml(null);
    const current = noticeKeyForCurrentTier(next.subscriptionTier, next.role);
    if (current) setToKey(current);
  };

  const requestNotice = async (preview: boolean) => {
    if (!user) {
      toast({ title: 'Choose a user', variant: 'destructive' });
      return;
    }
    if (!fromKey || !toKey) {
      toast({ title: 'Choose the previous plan and the new plan', variant: 'destructive' });
      return;
    }
    if (preview) setPreviewing(true);
    else setSending(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Not signed in');
      const res = await fetch('/api/admin/email/plan-change', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: user.id,
          fromKey,
          toKey,
          timing,
          effectiveDate: effectiveDate || null,
          extraNote: extraNote.trim() || null,
          preview,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        html?: string;
        subject?: string;
        toEmail?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Request failed');
      if (preview) {
        setPreviewHtml(data.html || null);
        setPreviewSubject(data.subject || null);
      } else {
        toast({
          title: 'Plan change email sent',
          description: data.toEmail ? `Sent to ${data.toEmail}` : 'The notice was sent.',
        });
      }
    } catch (error) {
      toast({
        title: preview ? 'Could not preview the email' : 'Could not send the email',
        description: error instanceof Error ? error.message : 'Unexpected error',
        variant: 'destructive',
      });
    } finally {
      setPreviewing(false);
      setSending(false);
    }
  };

  const planSelect = (
    id: string,
    value: PlanChangeNoticeKey | '',
    onChange: (value: PlanChangeNoticeKey) => void,
  ) => (
    <Select value={value || undefined} onValueChange={(next) => onChange(next as PlanChangeNoticeKey)}>
      <SelectTrigger id={id} className="h-9">
        <SelectValue placeholder="Choose a plan" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Crew</SelectLabel>
          {crewPlans.map((plan) => (
            <SelectItem key={plan.key} value={plan.key}>
              {plan.label} · £{plan.monthlyGbp.toFixed(2)}
            </SelectItem>
          ))}
        </SelectGroup>
        <SelectGroup>
          <SelectLabel>Vessel</SelectLabel>
          {vesselPlans.map((plan) => (
            <SelectItem key={plan.key} value={plan.key}>
              {plan.label} · £{plan.monthlyGbp.toFixed(2)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );

  return (
    <section className="rounded-md border border-border bg-background">
      <div className="border-b border-border bg-muted/40 px-4 py-2.5">
        <h2 className="text-xs font-medium">Plan change notice</h2>
      </div>
      <div className="space-y-4 px-4 py-4">
        <p className="text-sm text-muted-foreground">
          Choose one user, then pick the previous plan and the new plan. The email explains the
          price and feature difference before you send it.
        </p>

        {user ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 text-xs font-medium">
              {user.name}
              <span className="text-muted-foreground">· {user.email}</span>
              <button
                type="button"
                aria-label="Clear selected user"
                onClick={() => {
                  setUser(null);
                  setPreviewHtml(null);
                }}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
            <span className="text-xs text-muted-foreground">
              Current plan: {formatSubscriptionTierLabel(user.subscriptionTier)}
            </span>
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="plan-change-user" className="text-xs">
              User
            </Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="plan-change-user"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by name or email…"
                className="h-9 pl-8"
              />
            </div>
            {searching ? <p className="text-xs text-muted-foreground">Searching…</p> : null}
            {results.length > 0 ? (
              <ul className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-border/70 p-1">
                {results.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => pickUser(item)}
                      className={cn(
                        'flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted',
                      )}
                    >
                      <span>
                        <span className="font-medium">{item.name}</span>
                        <span className="text-muted-foreground"> · {item.email}</span>
                      </span>
                      <span className="text-[10px] uppercase text-muted-foreground">
                        {formatSubscriptionTierLabel(item.subscriptionTier)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="plan-change-from" className="text-xs">
              From plan
            </Label>
            {planSelect('plan-change-from', fromKey, setFromKey)}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="plan-change-to" className="text-xs">
              To plan
            </Label>
            {planSelect('plan-change-to', toKey, setToKey)}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="plan-change-timing" className="text-xs">
              When it applies
            </Label>
            <Select
              value={timing}
              onValueChange={(value) => setTiming(value as PlanChangeNoticeTiming)}
            >
              <SelectTrigger id="plan-change-timing" className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="already_applied">Already in effect</SelectItem>
                <SelectItem value="next_billing">Next billing date</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="plan-change-date" className="text-xs">
              Date (optional)
            </Label>
            <Input
              id="plan-change-date"
              type="date"
              value={effectiveDate}
              onChange={(event) => setEffectiveDate(event.target.value)}
              className="h-9"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="plan-change-note" className="text-xs">
            Extra note (optional)
          </Label>
          <Textarea
            id="plan-change-note"
            value={extraNote}
            onChange={(event) => setExtraNote(event.target.value)}
            placeholder="Add anything else this person should know."
            className="min-h-[80px] text-sm"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={previewing || sending}
            onClick={() => void requestNotice(true)}
          >
            {previewing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Preview email
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={sending || previewing || !previewHtml}
            onClick={() => void requestNotice(false)}
          >
            {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            Send notice
          </Button>
        </div>
      </div>

      {previewHtml ? (
        <div className="border-t border-border">
          <div className="border-b border-border bg-muted/30 px-4 py-2">
            <p className="truncate text-[11px] text-muted-foreground">
              {previewSubject || 'Plan change preview'}
            </p>
          </div>
          <div className="bg-[#dfe7f1] p-3 sm:p-4">
            <iframe
              title="Plan change email preview"
              srcDoc={previewHtml}
              className="h-[min(70vh,640px)] w-full rounded-md border border-black/5 bg-white shadow-sm"
              sandbox=""
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
