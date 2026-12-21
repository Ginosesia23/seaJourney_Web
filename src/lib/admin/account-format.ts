import { format } from 'date-fns';
import { formatSubscriptionTierLabel } from '@/lib/subscription-tier-labels';

export type AdminPlanPrice = {
  id: string;
  tier: string;
  nickname: string | null;
  amount: number | null;
  currency: string;
  interval: string | null;
  intervalCount: number;
  productName: string | null;
};

export function formatAdminBillingDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return format(new Date(iso), 'd MMM yyyy');
  } catch {
    return '—';
  }
}

export function formatAdminPlanPrice(price: AdminPlanPrice): string {
  const name = formatSubscriptionTierLabel(price.tier);
  const money =
    price.amount != null ? `${price.currency} ${price.amount.toFixed(2)}` : '';
  const interval =
    price.interval === 'month'
      ? price.intervalCount && price.intervalCount > 1
        ? ` / ${price.intervalCount} mo`
        : '/mo'
      : price.interval === 'year'
        ? '/yr'
        : '';
  return [name, money ? `${money}${interval}` : ''].filter(Boolean).join(' · ');
}

export function normalizeAdminBillingStatus(status: string | null | undefined): string {
  return (status || 'inactive').toLowerCase().replace(/_/g, '-');
}
