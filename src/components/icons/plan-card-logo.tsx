import type { ComponentType } from 'react';
import { cn } from '@/lib/utils';
import { SeaJourneyPlusIcon } from '@/components/icons/seajourney-plus-icon';
import { SeaJourneyStandardIcon } from '@/components/icons/seajourney-standard-icon';

type PlanCardIcon = ComponentType<{ className?: string; onDark?: boolean }>;

/** Plan-card mark. Light mode uses a navy well with a white-top / tier-color logo. */
export function PlanCardLogo({
  icon,
  tone = 'standard',
  className,
  iconClassName = 'h-8 w-8',
}: {
  icon: PlanCardIcon | ComponentType<{ className?: string }>;
  tone?: 'standard' | 'plus' | 'free';
  className?: string;
  iconClassName?: string;
}) {
  const Icon = icon as PlanCardIcon;
  const isBrandMark = Icon === SeaJourneyPlusIcon || Icon === SeaJourneyStandardIcon;
  const darkWell =
    tone === 'plus' ? 'dark:bg-purple-500/15' : 'dark:bg-blue-500/20';

  return (
    <span
      className={cn(
        'inline-flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-2xl bg-[#0b1f3a]',
        darkWell,
        className,
      )}
    >
      {isBrandMark ? (
        <Icon onDark className={iconClassName} />
      ) : (
        <Icon className={cn(iconClassName, 'text-white')} />
      )}
    </span>
  );
}
