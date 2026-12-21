'use client';

import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Users } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useSupabase } from '@/supabase';

export function AdminVesselSeatPanel({ vesselId }: { vesselId: string }) {
  const { supabase } = useSupabase();
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<{
    monthlyTotalGbp: number | null;
    billableSeats: number;
    seats: Array<{
      id: string;
      name: string;
      email: string | null;
      billable: boolean;
      grandfather: boolean;
      plusPremium: boolean;
    }>;
    audit: Array<{
      id: string;
      previous_count: number;
      next_count: number;
      reason: string;
      created_at: string;
    }>;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const res = await fetch(`/api/admin/vessel-seats?vesselId=${vesselId}`, {
          headers: session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {},
        });
        if (!res.ok) {
          if (!cancelled) setPayload(null);
          return;
        }
        const json = await res.json();
        if (!cancelled) setPayload(json);
      } catch {
        if (!cancelled) setPayload(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [vesselId, supabase]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Users className="h-4 w-4 text-muted-foreground" />
        Seats
      </div>
      <p className="text-xs text-muted-foreground">
        {loading
          ? 'Loading seat details…'
          : payload
            ? `Billable at renewal: ${payload.billableSeats}${
                payload.monthlyTotalGbp != null
                  ? ` · est. £${payload.monthlyTotalGbp.toFixed(2)}/mo`
                  : ''
              }`
            : 'Seat details unavailable.'}
      </p>
      {payload?.seats?.length ? (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Crew</TableHead>
                <TableHead>Seat</TableHead>
                <TableHead>Premium</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payload.seats.map((seat) => (
                <TableRow key={seat.id}>
                  <TableCell>
                    <div className="text-sm font-medium">{seat.name}</div>
                    <div className="text-xs text-muted-foreground">{seat.email}</div>
                  </TableCell>
                  <TableCell>
                    {seat.grandfather ? (
                      <Badge variant="secondary">Included until renewal</Badge>
                    ) : seat.billable ? (
                      <Badge>Billable</Badge>
                    ) : (
                      <Badge variant="outline">—</Badge>
                    )}
                  </TableCell>
                  <TableCell>{seat.plusPremium ? 'Yes' : 'No'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
      {payload?.audit?.length ? (
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">Recent seat changes</p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {payload.audit.slice(0, 10).map((row) => (
              <li key={row.id}>
                {format(new Date(row.created_at), 'd MMM yyyy HH:mm')} · {row.previous_count} →{' '}
                {row.next_count} · {row.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        !loading && (
          <p className="text-xs text-muted-foreground">No seat quantity changes logged yet.</p>
        )
      )}
    </div>
  );
}
