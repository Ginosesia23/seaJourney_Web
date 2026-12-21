import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@/lib/utils';

/** SeaJourney Plus brand mark — drop-in for Lucide icons on Plus plan cards. */
export function SeaJourneyPlusIcon({
  className,
  onDark = false,
  ...props
}: ComponentPropsWithoutRef<'img'> & { onDark?: boolean }) {
  return (
    <span className={cn('inline-flex items-center justify-center', className)}>
      {onDark ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src="/seajourney-plus-icon-dark.png?v=3"
          alt=""
          aria-hidden
          className="h-full w-full object-contain"
          {...props}
        />
      ) : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/seajourney-plus-icon.png?v=3"
            alt=""
            aria-hidden
            className="h-full w-full object-contain dark:hidden"
            {...props}
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/seajourney-plus-icon-dark.png?v=3"
            alt=""
            aria-hidden
            className="hidden h-full w-full object-contain dark:block"
            {...props}
          />
        </>
      )}
    </span>
  );
}
