import type Stripe from 'stripe';

const labels: Record<string, string> = {
  vessel_plus: 'SeaJourney Plus',
  vessel_standard: 'SeaJourney Standard',
  vessel_plus_seat: 'Plus crew seats',
  vessel_standard_seat: 'Standard crew seats',
};

export function formatPreview(invoice: Stripe.Invoice) {
  const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: invoice.currency });
  const amount = (minor: number) =>
    money.format(minor / 10 ** (money.resolvedOptions().maximumFractionDigits ?? 2));
  const lines = invoice.lines.data.map((line) => {
    const price = line.price;
    const tier = price?.metadata?.tier || price?.metadata?.price_tier || '';
    const label =
      (!line.proration && labels[tier]) || line.description || 'Subscription adjustment';
    const unit = price?.unit_amount;
    const detail =
      !line.proration && line.quantity && unit != null
        ? `${line.quantity} × ${amount(unit)}${price?.recurring ? ' / ' + price.recurring.interval : ''}`
        : '';
    return { label, detail, amount: amount(line.amount) };
  });
  const difference =
    invoice.amount_due - invoice.lines.data.reduce((total, line) => total + line.amount, 0);
  if (difference || invoice.lines.has_more) {
    lines.push({
      label: invoice.lines.has_more
        ? 'Other items and adjustments'
        : 'Tax, discounts and balance adjustments',
      detail: '',
      amount: amount(difference),
    });
  }
  return {
    date: invoice.period_end * 1000,
    total: amount(invoice.amount_due),
    lines,
    test: !invoice.livemode,
  };
}

export type VesselInvoicePreview = ReturnType<typeof formatPreview>;

export function invoiceDate(timestamp: number) {
  return new Date(timestamp).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}
