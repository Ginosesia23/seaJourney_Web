'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSupabase } from '@/supabase';
import { CrewSeatNotice } from '@/components/dashboard/crew-seat-notice';

type SeatRow = {
  userId: string;
  name: string;
  seatBillingApproved: boolean;
  coverageApproved: boolean;
  billable: boolean;
};

type Props = {
  vesselId: string;
  profile?: {
    subscription_tier?: unknown;
    subscriptionTier?: unknown;
    subscription_status?: unknown;
    subscriptionStatus?: unknown;
  } | null;
};

export function VesselCrewSeatPanel({ vesselId, profile }: Props) {
  const { supabase } = useSupabase();
  const [seats, setSeats] = useState<SeatRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSeats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Sign in again to review crew seats.');
      const res = await fetch(`/api/vessel-seats?vesselId=${encodeURIComponent(vesselId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not load crew seats.');
      setSeats(Array.isArray(body.seats) ? body.seats : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load crew seats.');
    } finally {
      setLoading(false);
    }
  }, [supabase, vesselId]);

  useEffect(() => {
    void loadSeats();
  }, [loadSeats]);

  const pending = seats.filter((seat) => !seat.billable);

  async function approveSeat(crewUserId: string) {
    setApprovingId(crewUserId);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Sign in again to approve this crew seat.');
      const res = await fetch('/api/vessel-seats/approve', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ vesselId, crewUserId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not approve this crew seat.');
      await loadSeats();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve this crew seat.');
    } finally {
      setApprovingId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Loading crew seats…
      </div>
    );
  }

  if (!pending.length && !error) return null;

  return (
    <section className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/80 p-4 dark:border-sky-900 dark:bg-sky-950/40">
      <div className="flex items-start gap-3">
        <Users className="mt-0.5 size-4 shrink-0 text-sky-700 dark:text-sky-300" />
        <div>
          <h2 className="text-sm font-semibold text-foreground">Approve crew seats</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Signup charges the vessel plan only. Approve current crew here to add their seats to the next billing cycle. Invite new crew to add a seat the same way.
          </p>
        </div>
      </div>
      <CrewSeatNotice profile={profile} />
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <ul className="space-y-2">
        {pending.map((seat) => (
          <li
            key={seat.userId}
            className="flex flex-col gap-2 rounded-lg border border-border bg-background px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <p className="text-sm font-medium">{seat.name}</p>
              <p className="text-xs text-muted-foreground">
                Assigned now. Approving adds this seat from the next billing cycle.
              </p>
            </div>
            <Button
              size="sm"
              className="rounded-lg"
              disabled={approvingId === seat.userId}
              onClick={() => void approveSeat(seat.userId)}
            >
              {approvingId === seat.userId ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Approving…
                </>
              ) : (
                'Approve seat'
              )}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
