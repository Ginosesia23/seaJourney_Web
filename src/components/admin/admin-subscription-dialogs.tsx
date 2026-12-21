'use client';

import { AlertTriangle, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  MANUAL_CREW_TIERS,
  MANUAL_ROLES,
  MANUAL_STATUSES,
  MANUAL_VESSEL_TIERS,
} from '@/lib/admin/manual-subscription';
import {
  formatAdminPlanPrice,
  type AdminPlanPrice,
} from '@/lib/admin/account-format';
import { formatSubscriptionTierLabel } from '@/lib/subscription-tier-labels';

export type AdminManageAccount = {
  id: string;
  name: string;
  email: string;
  role: string;
  subscriptionTier: string;
  subscriptionStatus: string;
  stripeSubscriptionId: string | null;
};

export function AdminStripePlanDialog({
  account,
  prices,
  pricesLoading,
  saving,
  onClose,
  onSelectPrice,
}: {
  account: AdminManageAccount | null;
  prices: AdminPlanPrice[];
  pricesLoading: boolean;
  saving: boolean;
  onClose: () => void;
  onSelectPrice: (priceId: string) => void;
}) {
  return (
    <Dialog open={!!account} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-md flex-col">
        <DialogHeader>
          <DialogTitle>Change Stripe plan</DialogTitle>
          <DialogDescription>
            {account ? account.name || account.email : ''}
            {account && !account.stripeSubscriptionId ? (
              <span className="mt-2 flex items-center gap-2 text-sm text-destructive">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                No Stripe subscription on file. Use a manual plan update instead.
              </span>
            ) : null}
          </DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-2 overflow-y-auto pr-1">
          {pricesLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : prices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No Stripe prices loaded for this account type.
            </p>
          ) : (
            prices.map((price) => (
              <Button
                key={price.id}
                type="button"
                variant="outline"
                className="h-auto w-full justify-start px-3 py-3 text-left font-normal"
                disabled={!account?.stripeSubscriptionId || saving}
                onClick={() => onSelectPrice(price.id)}
              >
                <span className="text-sm">{formatAdminPlanPrice(price)}</span>
              </Button>
            ))
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AdminManualPlanDialog({
  account,
  role,
  tier,
  status,
  saving,
  onRoleChange,
  onTierChange,
  onStatusChange,
  onClose,
  onSave,
}: {
  account: AdminManageAccount | null;
  role: string;
  tier: string;
  status: string;
  saving: boolean;
  onRoleChange: (role: string) => void;
  onTierChange: (tier: string) => void;
  onStatusChange: (status: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const tierOptions = role === 'vessel' ? MANUAL_VESSEL_TIERS : MANUAL_CREW_TIERS;
  const currentTier = (account?.subscriptionTier || '').toLowerCase();
  const legacyTier =
    !!account &&
    role !== 'vessel' &&
    !MANUAL_CREW_TIERS.some((item) => item.value === currentTier);

  return (
    <Dialog open={!!account} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Account type, plan and status</DialogTitle>
          <DialogDescription>
            This writes to the database. Stripe billing is unchanged unless you
            also change the Stripe plan.
          </DialogDescription>
          {legacyTier ? (
            <p className="pt-2 text-sm text-amber-700 dark:text-amber-300">
              Current plan in the database:{' '}
              <strong>{formatSubscriptionTierLabel(account?.subscriptionTier)}</strong>
              . Choose a current plan and save.
            </p>
          ) : null}
          {account && role === 'vessel' && account.role !== 'vessel' ? (
            <p className="pt-2 text-sm text-amber-700 dark:text-amber-300">
              Saving converts this account to a vessel manager.
            </p>
          ) : null}
          {account && account.role === 'vessel' && role !== 'vessel' ? (
            <p className="pt-2 text-sm text-amber-700 dark:text-amber-300">
              Saving converts this vessel manager back to a crew-style account.
            </p>
          ) : null}
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="space-y-2">
            <Label>Account type</Label>
            <Select value={role} onValueChange={onRoleChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MANUAL_ROLES.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Plan</Label>
            <Select value={tier} onValueChange={onTierChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {tierOptions.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Status</Label>
            <Select value={status} onValueChange={onStatusChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MANUAL_STATUSES.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={onSave} disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Saving…
              </>
            ) : (
              'Save'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
