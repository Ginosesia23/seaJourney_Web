'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BadgePercent,
  Share2,
  CheckCircle2,
  Handshake,
  Loader2,
  Mail,
} from 'lucide-react';
import { WkPageShell } from '@/components/wk/wk-page-shell';

export default function PartnersPage() {
  const [sending, setSending] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [error, setError] = useState('');

  async function requestToJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email')).trim();
    setSending(true);
    setError('');
    try {
      const response = await fetch('/api/partner-application', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, website: form.get('website') }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        setError(data?.error || 'We couldn’t send your request. Please try again.');
        return;
      }
      setSubmittedEmail(email);
    } catch {
      setError('Check your connection and try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <WkPageShell>
      <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8 sm:py-20">
        <div className="mx-auto max-w-3xl text-center">
          <span className="wk-chip">
            <Handshake aria-hidden className="h-4 w-4" /> Partner program
          </span>
          <h1 className="mt-5 text-4xl font-bold tracking-tight sm:text-5xl">
            Partner with <span className="wk-gradient-text">SeaJourney</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-[color:var(--wk-text-soft)]">
            Recommend SeaJourney to yacht crew and vessel teams. When someone you refer joins a paid
            plan, you earn a share of their subscription.
          </p>
        </div>

        <section aria-labelledby="how-partnerships-work" className="mt-12 sm:mt-16">
          <h2 id="how-partnerships-work" className="text-center text-2xl font-bold tracking-tight">
            How the program works
          </h2>
          <ol className="mt-7 grid gap-6 md:grid-cols-3 md:gap-9">
            {[
              {
                icon: Mail,
                title: 'Request to join',
                text: 'Send us your email below. Our team reviews each request and follows up by email.',
              },
              {
                icon: Share2,
                title: 'Share your referral link',
                text: 'Once approved, you’ll get a personal link. Share it with your crew, include it in a training guide or send it to a captain.',
              },
              {
                icon: BadgePercent,
                title: 'Earn commission',
                text: 'Your link connects paid signups to you. We’ll confirm your commission rate when you’re approved.',
              },
            ].map(({ icon: Icon, title, text }, index) => (
              <li key={title} className="flex gap-4 md:block">
                <div className="flex items-center gap-3 self-start">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[var(--wk-accent-soft)] text-[color:var(--wk-accent)]">
                    <Icon aria-hidden className="h-5 w-5" />
                  </span>
                  <span aria-hidden className="hidden h-px grow bg-[var(--wk-line)] md:block" />
                  <span
                    aria-hidden
                    className="hidden font-mono text-xs text-[color:var(--wk-text-muted)] md:block"
                  >
                    0{index + 1}
                  </span>
                </div>
                <div className="md:mt-4">
                  <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[color:var(--wk-text-soft)]">
                    {text}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section
          id="join"
          className="mx-auto mt-12 max-w-xl scroll-mt-24 rounded-3xl border border-[color:var(--wk-line)] bg-[var(--wk-card)] p-6 shadow-lg sm:mt-16 sm:p-9"
        >
          <div role="status">
            {submittedEmail && (
              <>
                <CheckCircle2 aria-hidden className="mb-4 h-9 w-9 text-[color:var(--wk-accent)]" />
                <h2 className="text-2xl font-bold">Request received</h2>
                <p className="mt-3 break-words text-[color:var(--wk-text-soft)]">
                  We’ll review your request and contact you at <strong>{submittedEmail}</strong>{' '}
                  about the next steps.
                </p>
              </>
            )}
          </div>
          {!submittedEmail && (
            <form onSubmit={requestToJoin}>
              <h2 className="text-2xl font-bold tracking-tight">Request to join</h2>
              <p className="mt-2 text-sm leading-relaxed text-[color:var(--wk-text-soft)]">
                We welcome crew, captains, agencies, training providers and yachting communities.
              </p>
              <input hidden name="website" autoComplete="off" tabIndex={-1} />
              <label className="mb-2 mt-6 block text-sm font-semibold" htmlFor="partner-email">
                Email address
              </label>
              <div className="relative">
                <Mail
                  aria-hidden
                  className="absolute left-4 top-4 h-5 w-5 text-[color:var(--wk-text-muted)]"
                />
                <input
                  id="partner-email"
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="email"
                  placeholder="you@example.com"
                  disabled={sending}
                  onChange={() => setError('')}
                  className="h-[52px] w-full rounded-xl border border-[color:var(--wk-line)] bg-[var(--wk-bg)] pl-12 pr-4 text-base focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
              {error && (
                <p role="alert" className="mt-3 text-sm">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={sending}
                className="wk-btn wk-btn-primary mt-4 w-full disabled:opacity-60"
              >
                {sending ? (
                  <>
                    Sending… <Loader2 className="h-4 w-4 animate-spin" />
                  </>
                ) : (
                  <>
                    Request to join <ArrowRight aria-hidden className="h-4 w-4" />
                  </>
                )}
              </button>
              <p className="mt-4 text-center text-xs text-[color:var(--wk-text-muted)]">
                We’ll use your email to respond to this request.{' '}
                <Link className="underline" href="/privacy-policy">
                  Privacy policy
                </Link>
              </p>
            </form>
          )}
        </section>
      </div>
    </WkPageShell>
  );
}
