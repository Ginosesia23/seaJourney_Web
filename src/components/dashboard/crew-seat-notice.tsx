import { CreditCard } from 'lucide-react';
import { saleTierForVesselPricing, VESSEL_PLAN_PRICING } from '@/lib/vessel-plans';

type Props = {
  profile?: {
    subscription_tier?: unknown;
    subscriptionTier?: unknown;
    subscription_status?: unknown;
    subscriptionStatus?: unknown;
  } | null;
  invitation?: boolean;
};

export function CrewSeatNotice({ profile, invitation = false }: Props) {
  const tier = saleTierForVesselPricing(String(profile?.subscription_tier ?? profile?.subscriptionTier ?? ''));
  const status = profile?.subscription_status ?? profile?.subscriptionStatus;
  if (!tier || (status && status !== 'active' && status !== 'trialing')) return null;

  const price = VESSEL_PLAN_PRICING[tier].seatMonthlyGbp.toFixed(2);
  return (
    <aside className="flex gap-3 rounded-lg bg-sky-50 p-3 text-sm text-sky-950 dark:bg-sky-950/50 dark:text-sky-100">
      <CreditCard aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div>
        <p className="font-semibold">1 crew seat · £{price} per month</p>
        <p className="mt-1">
          {invitation
            ? 'Sending this invite adds one seat. Billing starts at your next monthly seat renewal if they’re still assigned.'
            : 'Approving this crew member adds one paid seat from your next monthly seat renewal if they’re still assigned.'}
        </p>
      </div>
    </aside>
  );
}
