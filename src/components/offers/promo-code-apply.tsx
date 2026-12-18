'use client';

import { useEffect, useId, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, Loader2, Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useSupabase } from '@/supabase';
import { cn } from '@/lib/utils';

type ValidatePreview = {
  valid: boolean;
  type?: 'ambassador' | 'partner';
  companyName?: string;
  ambassadorName?: string;
  rewardTier?: string;
  rewardDays?: number;
  error?: string;
};

type RedeemResult = {
  ok?: boolean;
  alreadyRedeemed?: boolean;
  kind?: string;
  type?: string;
  rewardDays?: number;
  rewardTier?: string;
  ambassadorName?: string;
  companyName?: string;
  error?: string;
};

function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

function isCodeShape(code: string): boolean {
  return /^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code);
}

function formatTier(tier?: string): string {
  if (!tier) return 'Premium';
  return tier.charAt(0).toUpperCase() + tier.slice(1).toLowerCase();
}

export function PromoCodeApply({
  initialCode = '',
  onApplied,
  className,
}: {
  initialCode?: string;
  onApplied?: () => void;
  className?: string;
}) {
  const inputId = useId();
  const { supabase } = useSupabase();
  const { toast } = useToast();
  const [open, setOpen] = useState(() => Boolean(normalizeCode(initialCode)));
  const [code, setCode] = useState(() => normalizeCode(initialCode));
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<ValidatePreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const next = normalizeCode(initialCode);
    if (!next) return;
    setCode(next);
    setOpen(true);
  }, [initialCode]);

  useEffect(() => {
    const normalized = normalizeCode(code);
    if (!normalized) {
      setPreview(null);
      setError(null);
      setChecking(false);
      return;
    }
    if (!isCodeShape(normalized)) {
      setPreview(null);
      setError('Use 3–32 letters, numbers, or hyphens');
      setChecking(false);
      return;
    }

    let cancelled = false;
    setChecking(true);
    setError(null);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/promo-codes/validate?code=${encodeURIComponent(normalized)}`,
        );
        const json = (await res.json()) as ValidatePreview;
        if (cancelled) return;
        if (json.valid) {
          setPreview(json);
          setError(null);
        } else {
          setPreview(null);
          setError(json.error || 'Invalid or expired code');
        }
      } catch {
        if (!cancelled) {
          setPreview(null);
          setError('Could not check code');
        }
      } finally {
        if (!cancelled) setChecking(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [code]);

  const apply = async () => {
    const normalized = normalizeCode(code);
    if (!normalized || !isCodeShape(normalized) || !preview?.valid) return;

    setApplying(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        toast({
          title: 'Sign in required',
          description: 'Please sign in again to apply a code.',
          variant: 'destructive',
        });
        return;
      }

      const res = await fetch('/api/promo-codes/redeem', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ code: normalized }),
      });
      const json = (await res.json()) as RedeemResult;
      if (!res.ok || !json.ok) {
        toast({
          title: 'Could not apply code',
          description: json.error || 'Please try again.',
          variant: 'destructive',
        });
        return;
      }

      const from =
        json.ambassadorName ||
        json.companyName ||
        preview.ambassadorName ||
        preview.companyName ||
        'your referral';
      const days = json.rewardDays ?? preview.rewardDays ?? 30;
      const tier = formatTier(json.rewardTier ?? preview.rewardTier);

      toast({
        title: json.alreadyRedeemed ? 'Code already applied' : 'Code applied',
        description: json.alreadyRedeemed
          ? `Your ${tier} access from ${from} is already active.`
          : `You now have ${days} days of ${tier} from ${from}.`,
      });
      onApplied?.();
    } finally {
      setApplying(false);
    }
  };

  const canApply = Boolean(preview?.valid && !checking && !applying);
  const referrer =
    preview?.type === 'ambassador'
      ? preview.ambassadorName || preview.companyName
      : preview?.companyName;

  return (
    <div className={cn('mx-auto w-full max-w-lg text-center', className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="group inline-flex items-center gap-1.5 text-sm text-blue-100/70 transition-colors hover:text-white"
      >
        <span className="border-b border-blue-100/25 pb-px transition-colors group-hover:border-white/50">
          Have an ambassador code?
        </span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 transition-transform duration-200',
            open && 'rotate-180',
          )}
        />
      </button>

      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key="promo-panel"
            initial={{ opacity: 0, height: 0, y: -6 }}
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            exit={{ opacity: 0, height: 0, y: -6 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="pt-5">
              <div
                className="relative overflow-hidden rounded-2xl border border-dashed border-sky-300/35 bg-[#041525]"
                style={{
                  backgroundImage:
                    'linear-gradient(135deg, rgba(56,189,248,0.08) 0%, transparent 42%, rgba(14,165,233,0.06) 100%)',
                }}
              >
                <span
                  aria-hidden={true}
                  className="pointer-events-none absolute left-[-10px] top-[50%] h-5 w-5 -translate-y-[50%] rounded-full bg-[#000b15]"
                />
                <span
                  aria-hidden={true}
                  className="pointer-events-none absolute right-[-10px] top-[50%] h-5 w-5 -translate-y-[50%] rounded-full bg-[#000b15]"
                />

                <div className="px-5 py-5 sm:px-6">
                  <div className="mb-4 flex items-center justify-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-sky-300/80" />
                    <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-sky-200/70">
                      30 days Premium free
                    </p>
                  </div>

                  <div className="flex flex-col gap-3 sm:flex-row sm:items-stretch">
                    <label htmlFor={inputId} className="sr-only">
                      Ambassador code
                    </label>
                    <div className="relative min-w-0 flex-1">
                      <input
                        id={inputId}
                        value={code}
                        onChange={(e) => setCode(normalizeCode(e.target.value))}
                        placeholder="ENTER CODE"
                        autoComplete="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        disabled={applying}
                        className={cn(
                          'h-12 w-full rounded-xl border bg-black/35 px-4 text-center font-mono text-base tracking-[0.22em] text-white outline-none transition-[border-color,box-shadow] placeholder:tracking-[0.18em] placeholder:text-white/25',
                          preview?.valid
                            ? 'border-emerald-400/50 shadow-[0_0_0_1px_rgba(52,211,153,0.15)]'
                            : error
                              ? 'border-rose-400/45'
                              : 'border-white/15 focus:border-sky-300/50 focus:shadow-[0_0_0_1px_rgba(125,211,252,0.18)]',
                        )}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && canApply) {
                            e.preventDefault();
                            void apply();
                          }
                        }}
                      />
                      {checking ? (
                        <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-sky-200/70" />
                      ) : preview?.valid ? (
                        <Check className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-300" />
                      ) : null}
                    </div>

                    <Button
                      type="button"
                      onClick={() => void apply()}
                      disabled={!canApply}
                      className={cn(
                        'h-12 shrink-0 rounded-xl px-6 text-sm font-semibold transition-all',
                        canApply
                          ? 'bg-sky-300 text-[#04101c] hover:bg-sky-200'
                          : 'bg-white/10 text-white/40',
                      )}
                    >
                      {applying ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Applying
                        </>
                      ) : (
                        'Unlock free month'
                      )}
                    </Button>
                  </div>

                  <div className="mt-3 min-h-[1.25rem]">
                    <AnimatePresence mode="wait">
                      {!checking && preview?.valid ? (
                        <motion.p
                          key="ok"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0 }}
                          className="text-sm text-emerald-300/95"
                        >
                          {preview.rewardDays} days of {formatTier(preview.rewardTier)}
                          {referrer ? (
                            <span className="text-emerald-200/70"> · from {referrer}</span>
                          ) : null}
                        </motion.p>
                      ) : !checking && error ? (
                        <motion.p
                          key="err"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0 }}
                          className="text-sm text-rose-300/90"
                        >
                          {error}
                        </motion.p>
                      ) : (
                        <motion.p
                          key="hint"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          className="text-xs text-blue-100/45"
                        >
                          No card required for the promo period
                        </motion.p>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
