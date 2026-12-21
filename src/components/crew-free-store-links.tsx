import Link from 'next/link';
import { AppStoreIcon, GooglePlayIcon } from '@/components/icons/store-icons';
import { ANDROID_APP_URL, IOS_APP_URL } from '@/lib/mobile-app-stores';
import { cn } from '@/lib/utils';

export function CrewFreeStoreLinks({
  className,
  noteClassName,
  buttonClassName,
}: {
  className?: string;
  noteClassName?: string;
  buttonClassName?: string;
}) {
  const buttonClass = cn(
    'inline-flex h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold',
    buttonClassName,
  );

  return (
    <div className={cn('space-y-2.5', className)}>
      <p className={cn('text-center text-xs font-medium', noteClassName)}>
        Only available on the mobile app
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Link
          href={IOS_APP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass}
          aria-label="Download on the App Store"
        >
          <AppStoreIcon className="h-4 w-4" />
          App Store
        </Link>
        <Link
          href={ANDROID_APP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass}
          aria-label="Get it on Google Play"
        >
          <GooglePlayIcon className="h-4 w-4" />
          Google Play
        </Link>
      </div>
    </div>
  );
}
