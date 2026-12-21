import posthog from 'posthog-js';

const SCREEN_NAMES: Record<string, string> = {
  '/': 'Home',
  '/login': 'Login',
  '/signup': 'Signup',
  '/signup/vessel': 'Vessel signup',
  '/forgot-password': 'Forgot password',
  '/reset-password': 'Reset password',
  '/offers': 'Offers',
  '/features': 'Features',
  '/for-vessels': 'For vessels',
  '/dashboard': 'Dashboard',
  '/dashboard/settings': 'Settings',
  '/dashboard/settings/calendar': 'Calendar settings',
  '/dashboard/settings/signature': 'Signature',
  '/dashboard/profile': 'Profile',
  '/dashboard/privacy': 'Data and privacy',
  '/dashboard/career-progress': 'Career',
  '/dashboard/career-documents': 'Career documents',
  '/dashboard/subscription': 'Subscription',
  '/dashboard/current': 'Daily log',
  '/dashboard/calendar': 'Calendar',
  '/dashboard/vessels': 'Vessels',
  '/dashboard/vessel-history': 'Past vessels',
  '/dashboard/passage-logbook': 'Passage log',
  '/dashboard/passages-map': 'Passages map',
  '/dashboard/bridge-watch-log': 'Bridge watch',
  '/dashboard/watch-schedule': 'Nav watch',
  '/dashboard/my-watch-schedule': 'Watch roster',
  '/dashboard/ais-import': 'AIS history',
  '/dashboard/certificates': 'Certificates',
  '/dashboard/apply': 'Apply for tickets',
  '/dashboard/export': 'Export reports',
  '/dashboard/feedback': 'Feedback',
  '/dashboard/inbox': 'Inbox',
  '/dashboard/crew': 'Crew',
  '/dashboard/vessel-roles': 'Team accounts',
  '/dashboard/documents': 'Create document',
  '/dashboard/vessel-documents': 'Document archive',
};

export function screenNameForPath(pathname: string): string {
  if (SCREEN_NAMES[pathname]) return SCREEN_NAMES[pathname];
  const match = Object.keys(SCREEN_NAMES)
    .filter((path) => path !== '/' && pathname.startsWith(`${path}/`))
    .sort((a, b) => b.length - a.length)[0];
  if (match) return SCREEN_NAMES[match];
  const segment = pathname.split('/').filter(Boolean).pop();
  if (!segment) return 'Home';
  return segment
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function track(
  event: string,
  properties?: Record<string, string | number | boolean | null | undefined>,
): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof posthog.has_opted_out_capturing === 'function' && posthog.has_opted_out_capturing()) {
      return;
    }
    posthog.capture(event, properties);
  } catch {
    // Analytics must never break the page.
  }
}

export function authFailureReason(message: string | undefined): string {
  const text = (message || '').toLowerCase();
  if (text.includes('invalid login credentials')) return 'invalid_credentials';
  if (text.includes('email not confirmed')) return 'email_unconfirmed';
  if (text.includes('too many')) return 'rate_limited';
  if (text.includes('already registered') || text.includes('already exists')) return 'already_registered';
  if (text.includes('password')) return 'password';
  return 'other';
}
