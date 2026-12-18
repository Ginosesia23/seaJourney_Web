'use client';

import { useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  BadgePercent,
  Check,
  CheckCircle2,
  Handshake,
  Link2,
  Mail,
  Share2,
  Ship,
  Users,
} from 'lucide-react';

import {
  WkPageShell,
  WkPageHero,
} from '@/components/wk/wk-page-shell';
import {
  WkPrimarySubmit,
  wkInputCls,
  wkLabelCls,
} from '@/components/wk/wk-auth-shell';
import { cn } from '@/lib/utils';

const partnerApplicationSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name.').max(120),
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  company: z.string().trim().max(160).optional(),
  audience: z.enum(
    ['crew', 'captain', 'agency', 'trainer', 'creator', 'other'],
    { required_error: 'Please tell us who you are.' },
  ),
  reach: z.enum(['local', 'regional', 'global', 'not_sure'], {
    required_error: 'Please estimate your reach.',
  }),
  channels: z.string().trim().max(2000).optional(),
  message: z.string().trim().max(4000).optional(),
  website: z.string().optional(),
});

type PartnerApplicationFormValues = z.infer<typeof partnerApplicationSchema>;

const STEPS = [
  {
    n: '01',
    title: 'Apply',
    body: 'Two minutes. We review every application.',
    icon: Handshake,
  },
  {
    n: '02',
    title: 'Get your link',
    body: 'Personal referral URL and tracking once approved.',
    icon: Link2,
  },
  {
    n: '03',
    title: 'Earn commission',
    body: 'A percentage of paid members you introduce.',
    icon: BadgePercent,
  },
];

const AUDIENCE_OPTIONS: Array<{
  value: PartnerApplicationFormValues['audience'];
  label: string;
  hint: string;
}> = [
  { value: 'crew', label: 'Crew', hint: 'Working yacht crew' },
  { value: 'captain', label: 'Captain', hint: 'Captain or officer' },
  { value: 'agency', label: 'Agency', hint: 'Crew agency' },
  { value: 'trainer', label: 'Trainer', hint: 'School or coach' },
  { value: 'creator', label: 'Creator', hint: 'Community / content' },
  { value: 'other', label: 'Other', hint: 'Something else' },
];

const REACH_OPTIONS: Array<{
  value: PartnerApplicationFormValues['reach'];
  label: string;
  hint: string;
}> = [
  { value: 'local', label: 'Local', hint: 'One yacht or marina network' },
  { value: 'regional', label: 'Regional', hint: 'A few countries or fleets' },
  { value: 'global', label: 'Global', hint: 'Large or online audience' },
  { value: 'not_sure', label: 'Not sure', hint: 'We can figure it out' },
];

const FIT_FOR = [
  { icon: Users, label: 'Crew who recommend tools to their boats' },
  { icon: Ship, label: 'Agencies and schools that place or train crew' },
  { icon: Share2, label: 'Creators and communities in yachting' },
];

export default function PartnersPage() {
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const form = useForm<PartnerApplicationFormValues>({
    resolver: zodResolver(partnerApplicationSchema),
    defaultValues: {
      name: '',
      email: '',
      company: '',
      channels: '',
      message: '',
      website: '',
    },
  });

  const onSubmit = async (values: PartnerApplicationFormValues) => {
    setSubmitError(null);
    try {
      const res = await fetch('/api/partner-application', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not submit your application.');
      }
      setSubmitted(true);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Something went wrong. Please try again.',
      );
    }
  };

  return (
    <WkPageShell>
      <WkPageHero
        eyebrow="Partner program"
        icon={<Handshake className="h-7 w-7" />}
        title={
          <>
            Bring people aboard.{' '}
            <span className="wk-gradient-text">Earn a share</span>
          </>
        }
        description="Apply once. If approved, you get a referral link and earn a commission percentage on paid members you introduce to SeaJourney."
        meta={
          <span className="inline-flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
            <span>No fees to join</span>
            <span aria-hidden="true" style={{ opacity: 0.4 }}>
              ·
            </span>
            <span>Commission on paid referrals</span>
            <span aria-hidden="true" style={{ opacity: 0.4 }}>
              ·
            </span>
            <span>Rate confirmed on approval</span>
          </span>
        }
      />

      {/* How it works — not cards */}
      <section className="pb-10 sm:pb-14">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mx-auto grid max-w-5xl gap-10 md:grid-cols-3 md:gap-8">
            {STEPS.map((step, i) => (
              <motion.div
                key={step.n}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.05 + i * 0.07 }}
                className="relative text-center md:text-left"
              >
                <div className="inline-flex items-center gap-3">
                  <span
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl"
                    style={{
                      backgroundColor: 'var(--wk-accent-soft)',
                      color: 'var(--wk-accent)',
                      border: '1px solid var(--wk-accent-ring)',
                    }}
                  >
                    <step.icon className="h-5 w-5" />
                  </span>
                  <span
                    className="font-mono text-xs font-semibold tracking-widest"
                    style={{ color: 'var(--wk-text-muted)' }}
                  >
                    {step.n}
                  </span>
                </div>
                <h2
                  className="mt-4 text-lg font-semibold tracking-tight"
                  style={{ color: 'var(--wk-text)' }}
                >
                  {step.title}
                </h2>
                <p
                  className="mt-1.5 text-sm leading-relaxed"
                  style={{ color: 'var(--wk-text-soft)' }}
                >
                  {step.body}
                </p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Application */}
      <section className="pb-20 sm:pb-28">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-start lg:gap-16">
            <motion.aside
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.12 }}
              className="space-y-10 lg:sticky lg:top-24"
            >
              <div>
                <p
                  className="text-[11px] font-bold uppercase tracking-widest"
                  style={{ color: 'var(--wk-accent)' }}
                >
                  Built for
                </p>
                <ul className="mt-4 space-y-4">
                  {FIT_FOR.map(({ icon: Icon, label }) => (
                    <li key={label} className="flex items-start gap-3">
                      <span
                        className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                        style={{
                          backgroundColor: 'var(--wk-bg-subtle)',
                          color: 'var(--wk-text-soft)',
                          border: '1px solid var(--wk-line)',
                        }}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span
                        className="pt-1 text-sm leading-snug"
                        style={{ color: 'var(--wk-text)' }}
                      >
                        {label}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div
                className="space-y-3 border-t pt-8"
                style={{ borderColor: 'var(--wk-line)' }}
              >
                <p
                  className="text-[11px] font-bold uppercase tracking-widest"
                  style={{ color: 'var(--wk-accent)' }}
                >
                  After you apply
                </p>
                <ul className="space-y-2.5 text-sm" style={{ color: 'var(--wk-text-soft)' }}>
                  {[
                    'We email you within a few business days',
                    'Approved partners get a referral link',
                    'Commission rate and payout terms on approval',
                  ].map((line) => (
                    <li key={line} className="flex items-start gap-2.5">
                      <Check
                        className="mt-0.5 h-4 w-4 shrink-0"
                        style={{ color: 'var(--wk-accent)' }}
                      />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <p className="text-sm" style={{ color: 'var(--wk-text-muted)' }}>
                Questions first?{' '}
                <a
                  href="mailto:hello@seajourneyapp.com"
                  className="inline-flex items-center gap-1.5 underline underline-offset-2"
                  style={{ color: 'var(--wk-text-soft)' }}
                >
                  <Mail className="h-3.5 w-3.5" />
                  hello@seajourneyapp.com
                </a>
              </p>
            </motion.aside>

            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.18 }}
              className="wk-card overflow-hidden"
              style={{ borderRadius: 16 }}
            >
              <div className="p-6 sm:p-8">
                {submitted ? (
                  <div className="py-6 text-center sm:py-10">
                    <motion.div
                      initial={{ scale: 0.85, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                      className="mx-auto mb-5 inline-flex h-16 w-16 items-center justify-center rounded-full"
                      style={{
                        backgroundColor: 'var(--wk-good-soft)',
                        color: 'var(--wk-good)',
                        border:
                          '1px solid color-mix(in srgb, var(--wk-good) 35%, transparent)',
                      }}
                    >
                      <CheckCircle2 className="h-8 w-8" />
                    </motion.div>
                    <h2
                      className="text-2xl font-semibold tracking-tight"
                      style={{ color: 'var(--wk-text)' }}
                    >
                      Application received
                    </h2>
                    <p
                      className="mx-auto mt-3 max-w-md text-sm leading-relaxed"
                      style={{ color: 'var(--wk-text-soft)' }}
                    >
                      Check your inbox for a confirmation. We will follow up with
                      next steps, your commission rate, and a referral link if
                      approved.
                    </p>
                    <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                      <Link href="/" className="wk-btn wk-btn-primary !h-10">
                        Back to home
                      </Link>
                      <Link href="/offers" className="wk-btn wk-btn-ghost !h-10">
                        View plans
                      </Link>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mb-6">
                      <h2
                        className="text-xl font-semibold tracking-tight sm:text-2xl"
                        style={{ color: 'var(--wk-text)' }}
                      >
                        Apply to partner
                      </h2>
                      <p
                        className="mt-1.5 text-sm"
                        style={{ color: 'var(--wk-text-soft)' }}
                      >
                        Tell us about your network. Required fields take under two
                        minutes.
                      </p>
                    </div>

                    <form
                      className="space-y-6"
                      onSubmit={form.handleSubmit(onSubmit)}
                      noValidate
                    >
                      <div className="grid gap-5 sm:grid-cols-2">
                        <Field
                          label="Full name"
                          error={form.formState.errors.name?.message}
                        >
                          <input
                            {...form.register('name')}
                            className={wkInputCls}
                            placeholder="Alex Morgan"
                            autoComplete="name"
                          />
                        </Field>
                        <Field
                          label="Email"
                          error={form.formState.errors.email?.message}
                        >
                          <input
                            {...form.register('email')}
                            type="email"
                            className={wkInputCls}
                            placeholder="you@example.com"
                            autoComplete="email"
                          />
                        </Field>
                      </div>

                      <Field
                        label="Company, agency, or brand"
                        hint="Optional"
                        error={form.formState.errors.company?.message}
                      >
                        <input
                          {...form.register('company')}
                          className={wkInputCls}
                          placeholder="Your company or community"
                          autoComplete="organization"
                        />
                      </Field>

                      <Controller
                        name="audience"
                        control={form.control}
                        render={({ field }) => (
                          <ChoiceGroup
                            label="I am a…"
                            error={form.formState.errors.audience?.message}
                            options={AUDIENCE_OPTIONS}
                            value={field.value}
                            onChange={field.onChange}
                          />
                        )}
                      />

                      <Controller
                        name="reach"
                        control={form.control}
                        render={({ field }) => (
                          <ChoiceGroup
                            label="Rough reach"
                            error={form.formState.errors.reach?.message}
                            options={REACH_OPTIONS}
                            value={field.value}
                            onChange={field.onChange}
                            columns={2}
                          />
                        )}
                      />

                      <Field
                        label="How would you share SeaJourney?"
                        hint="Optional"
                        error={form.formState.errors.channels?.message}
                      >
                        <textarea
                          {...form.register('channels')}
                          className={cn(wkInputCls, 'min-h-[96px] resize-y py-3')}
                          placeholder="WhatsApp groups, Instagram, agency placements, marina network…"
                        />
                      </Field>

                      <Field
                        label="Anything else we should know?"
                        hint="Optional"
                        error={form.formState.errors.message?.message}
                      >
                        <textarea
                          {...form.register('message')}
                          className={cn(wkInputCls, 'min-h-[88px] resize-y py-3')}
                          placeholder="Audience size, goals, or questions about commission…"
                        />
                      </Field>

                      <input
                        {...form.register('website')}
                        type="text"
                        tabIndex={-1}
                        autoComplete="off"
                        className="hidden"
                        aria-hidden="true"
                      />

                      {submitError ? (
                        <div className="wk-callout" data-tone="bad">
                          {submitError}
                        </div>
                      ) : null}

                      <WkPrimarySubmit
                        type="submit"
                        loading={form.formState.isSubmitting}
                        className="w-full"
                      >
                        Submit application
                      </WkPrimarySubmit>

                      <p
                        className="text-center text-xs leading-relaxed"
                        style={{ color: 'var(--wk-text-muted)' }}
                      >
                        By submitting, you agree we may contact you about the
                        partner program. See our{' '}
                        <Link
                          href="/privacy-policy"
                          className="underline underline-offset-2"
                        >
                          Privacy Policy
                        </Link>
                        .
                      </p>
                    </form>
                  </>
                )}
              </div>
            </motion.div>
          </div>
        </div>
      </section>
    </WkPageShell>
  );
}

function ChoiceGroup<T extends string>({
  label,
  error,
  options,
  value,
  onChange,
  columns = 3,
}: {
  label: string;
  error?: string;
  options: Array<{ value: T; label: string; hint: string }>;
  value?: T;
  onChange: (next: T) => void;
  columns?: 2 | 3;
}) {
  return (
    <div className="space-y-2.5">
      <span className={wkLabelCls} style={{ color: 'var(--wk-text-soft)' }}>
        {label}
      </span>
      <div
        className={cn(
          'grid gap-2',
          columns === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3',
        )}
        role="radiogroup"
        aria-label={label}
      >
        {options.map((opt) => {
          const selected = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(opt.value)}
              className="rounded-xl px-3 py-2.5 text-left transition-colors"
              style={{
                backgroundColor: selected
                  ? 'var(--wk-accent-soft)'
                  : 'var(--wk-bg-subtle)',
                border: selected
                  ? '1px solid var(--wk-accent-ring)'
                  : '1px solid var(--wk-line)',
                color: selected ? 'var(--wk-accent)' : 'var(--wk-text)',
              }}
            >
              <span className="block text-sm font-semibold leading-tight">
                {opt.label}
              </span>
              <span
                className="mt-0.5 block text-[11px] leading-snug"
                style={{
                  color: selected ? 'var(--wk-accent)' : 'var(--wk-text-muted)',
                  opacity: selected ? 0.9 : 1,
                }}
              >
                {opt.hint}
              </span>
            </button>
          );
        })}
      </div>
      {error ? (
        <p className="text-xs" style={{ color: 'var(--wk-bad)' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <label className={wkLabelCls} style={{ color: 'var(--wk-text-soft)' }}>
          {label}
        </label>
        {hint ? (
          <span className="text-[11px]" style={{ color: 'var(--wk-text-muted)' }}>
            {hint}
          </span>
        ) : null}
      </div>
      {children}
      {error ? (
        <p className="text-xs" style={{ color: 'var(--wk-bad)' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
