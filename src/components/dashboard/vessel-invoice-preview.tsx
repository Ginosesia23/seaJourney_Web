'use client';

import { useState, useEffect, useId } from 'react';
import { useSupabase } from '@/supabase';
import { CalendarClock, ChevronDown, Download } from 'lucide-react';
import Logo from '@/components/logo';
import { Button } from '@/components/ui/button';
import { invoiceDate, type VesselInvoicePreview } from '@/lib/vessel-invoice-preview';

export function UpcomingInvoiceRow({ vessel }: { vessel: string | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="border-b border-border">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-medium hover:bg-muted/50 focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-primary"
        onClick={() => setOpen((value) => !value)}
      >
        <CalendarClock aria-hidden className="h-4 w-4 text-muted-foreground" />
        Upcoming invoice
        <span className="ml-auto text-xs text-muted-foreground">
          {open ? 'Hide preview' : 'Preview'}
        </span>
        <ChevronDown
          aria-hidden
          className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <div id={id} hidden={!open}>
        {open && <InvoiceDetails vessel={vessel} />}
      </div>
    </div>
  );
}

function InvoiceDetails({ vessel }: { vessel: string | null }) {
  const { supabase } = useSupabase();
  const [previews, setPreviews] = useState<VesselInvoicePreview[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (signal.aborted) return;
        if (!session) throw new Error('Signed out');
        const response = await fetch('/api/billing/invoices?preview=1', {
          headers: { Authorization: 'Bearer ' + session.access_token },
          cache: 'no-store',
          signal,
        });
        if (!response.ok) throw new Error('Preview unavailable');
        const data = await response.json();
        if (!signal.aborted) {
          setPreviews(data.upcoming ?? []);
          setFailed(!!data.previewUnavailable);
        }
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [supabase, attempt]);

  return (
    <div className="space-y-3 px-4 pb-4 text-sm">
      {failed ? (
        <p role="alert">
          Couldn’t load the full preview.{' '}
          <button
            type="button"
            className="font-medium underline"
            onClick={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </p>
      ) : !previews ? (
        <p role="status">Loading preview…</p>
      ) : !previews.length ? (
        <p role="status">No upcoming invoice is scheduled.</p>
      ) : null}
      {previews?.map((preview, index) => (
        <UpcomingInvoice key={index} preview={preview} vessel={vessel} />
      ))}
    </div>
  );
}

function UpcomingInvoice({
  preview,
  vessel,
}: {
  preview: VesselInvoicePreview;
  vessel: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function download() {
    setBusy(true);
    setFailed(false);
    try {
      const { vesselInvoiceEstimate } = await import('@/lib/vessel-invoice-pdf');
      await vesselInvoiceEstimate(preview, vessel).save(
        'SeaJourney-estimate-' + invoiceDate(preview.date).replaceAll(' ', '-') + '.pdf',
        { returnPromise: true },
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#071930] px-4 py-2 text-white">
        <Logo />
        <span className="text-xs font-semibold tracking-wide text-sky-200">
          {preview.test ? 'Test mode · Estimate' : 'Estimate'}
        </span>
      </div>
      <div className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold">Upcoming invoice</h3>
            <p className="mt-1 break-words text-sm text-muted-foreground">
              {vessel && vessel + ' · '}
              {invoiceDate(preview.date)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Estimated amount due</p>
            <p className="text-2xl font-semibold tabular-nums">{preview.total}</p>
          </div>
        </div>
        <dl className="my-4 divide-y border-y text-sm">
          {preview.lines.map((line, i) => (
            <div key={i} className="flex items-center justify-between gap-3 py-3">
              <dt className="min-w-0 break-words font-medium">
                {line.label}
                <span className="block text-xs font-normal text-muted-foreground">
                  {line.detail}
                </span>
              </dt>
              <dd className="shrink-0 tabular-nums">{line.amount}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            Stripe estimate only. Crew changes, taxes and credits may affect the final invoice.
          </p>
          <Button variant="outline" size="sm" disabled={busy} onClick={download}>
            <Download className="mr-2 h-4 w-4" />
            {busy ? 'Preparing PDF…' : 'Download estimate'}
          </Button>
        </div>
        {failed && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Couldn’t create the PDF. Please try again.
          </p>
        )}
      </div>
    </article>
  );
}
