import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@/lib/utils';

/** SeaJourney Standard brand mark — drop-in for Lucide icons on Standard plan cards. */
export function SeaJourneyStandardIcon({
  className,
  onDark = false,
  ...props
}: ComponentPropsWithoutRef<'img'> & { onDark?: boolean }) {
  return (
    <span className={cn('inline-flex items-center justify-center', className)}>
      {onDark ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src="/seajourney-standard-icon-dark.png?v=2"
          alt=""
          aria-hidden
          className="h-full w-full object-contain"
          {...props}
        />
      ) : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/seajourney-standard-icon.png?v=2"
            alt=""
            aria-hidden
            className="h-full w-full object-contain dark:hidden"
            {...props}
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/seajourney-standard-icon-dark.png?v=2"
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
