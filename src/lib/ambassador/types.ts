export type AmbassadorStatus = 'active' | 'ended' | 'forfeited';
export type CommissionEventStatus = 'held' | 'payable' | 'paid' | 'clawed_back' | 'forfeited';
export type AmbassadorPayoutStatus = 'pending' | 'sent' | 'cancelled';

export type Ambassador = {
  id: string;
  name: string;
  email: string;
  userId: string | null;
  paymentNotes: string | null;
  status: AmbassadorStatus;
  endedAt: string | null;
  forfeitReason: string | null;
  commissionRate: number;
  payoutMinimumGbp: number;
  holdDays: number;
  attributionWindowDays: number;
  maxPaidMonths: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AmbassadorCode = {
  id: string;
  ambassadorId: string;
  code: string;
  rewardTier: string;
  rewardDays: number;
  isActive: boolean;
  redemptionCount: number;
  notes: string | null;
  createdAt: string;
};

export type AmbassadorRedeemResult = {
  ok: boolean;
  alreadyRedeemed?: boolean;
  type?: 'ambassador';
  ambassadorName?: string;
  rewardTier?: string;
  rewardDays?: number;
  periodEnd?: string;
  newAttribution?: boolean;
  error?: string;
};

export type AmbassadorListItem = Ambassador & {
  codes: AmbassadorCode[];
  mtdSignups: number;
  heldBalanceGbp: number;
  payableBalanceGbp: number;
  lifetimePaidGbp: number;
  attributedTotal: number;
  convertedPaid: number;
};

export type AmbassadorBalances = {
  heldGbp: number;
  payableGbp: number;
  lifetimePaidGbp: number;
  clawedBackGbp: number;
};

export type AmbassadorProofLine = {
  invoiceId: string;
  subscriberEmail: string;
  paidMonthIndex: number;
  invoicePaidAt: string;
  grossGbp: number;
  commissionGbp: number;
};

export type AmbassadorProofPayload = {
  ambassadorName: string;
  ambassadorEmail: string;
  periodLabel: string;
  generatedAt: string;
  amountGbp: number;
  lineItems: AmbassadorProofLine[];
  signupCount: number;
  paidSubscriberCount: number;
};

/** GDPR-safe crew portal payload — counts and money only, no referred PII. */
export type AmbassadorPortalSummary = {
  name: string;
  status: AmbassadorStatus;
  commissionRate: number;
  payoutMinimumGbp: number;
  holdDays: number;
  codes: Array<{ code: string; isActive: boolean }>;
  totals: {
    signupsTotal: number;
    signupsThisMonth: number;
    convertedPaid: number;
    heldGbp: number;
    payableGbp: number;
    lifetimePaidGbp: number;
  };
  months: Array<{
    month: string;
    label: string;
    signups: number;
    accruedGbp: number;
  }>;
  rollover: {
    payableGbp: number;
    heldGbp: number;
    minimumGbp: number;
    needsMoreGbp: number;
    willPayout: boolean;
    message: string;
  };
  recentPayouts: Array<{
    periodLabel: string;
    amountGbp: number;
    status: string;
    createdAt: string;
    sentAt: string | null;
    proofSentAt: string | null;
  }>;
};