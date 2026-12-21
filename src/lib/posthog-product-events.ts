export type ProductEventArea =
  | 'core'
  | 'auth'
  | 'log'
  | 'records'
  | 'money'
  | 'support';

export type ProductEventDef = {
  event: string;
  label: string;
  area: ProductEventArea;
};

export const PRODUCT_EVENT_AREAS: Array<{ id: ProductEventArea; label: string }> = [
  { id: 'core', label: 'App' },
  { id: 'auth', label: 'Auth' },
  { id: 'log', label: 'Vessels and log' },
  { id: 'records', label: 'Records' },
  { id: 'money', label: 'Money' },
  { id: 'support', label: 'Support and profile' },
];

export const PRODUCT_EVENTS: ProductEventDef[] = [
  { event: 'app_opened', label: 'App opened', area: 'core' },
  { event: 'page_opened', label: 'Page opened', area: 'core' },
  { event: 'login_viewed', label: 'Login viewed', area: 'auth' },
  { event: 'auth_mode_changed', label: 'Auth mode changed', area: 'auth' },
  { event: 'login_failed', label: 'Login failed', area: 'auth' },
  { event: 'signup_failed', label: 'Signup failed', area: 'auth' },
  { event: 'password_reset_requested', label: 'Password reset requested', area: 'auth' },
  { event: 'vessel_searched', label: 'Vessel searched', area: 'log' },
  { event: 'vessels_tab_switched', label: 'Vessels layout switched', area: 'log' },
  { event: 'vessel_added', label: 'Vessel added', area: 'log' },
  { event: 'vessel_updated', label: 'Vessel updated', area: 'log' },
  { event: 'state_changed', label: 'State changed', area: 'log' },
  { event: 'passage_tool_opened', label: 'Passage tool opened', area: 'log' },
  { event: 'passage_started', label: 'Passage started', area: 'log' },
  { event: 'nav_watch_tool_opened', label: 'Nav watch opened', area: 'log' },
  { event: 'watch_logged', label: 'Watch logged', area: 'log' },
  { event: 'bridge_watch_started', label: 'Bridge watch started', area: 'log' },
  { event: 'bridge_watch_ended', label: 'Bridge watch ended', area: 'log' },
  { event: 'testimonial_coverage_viewed', label: 'Records viewed', area: 'records' },
  { event: 'testimonial_coverage_filtered', label: 'Testimonial filter changed', area: 'records' },
  { event: 'testimonial_attached', label: 'Testimonial attached', area: 'records' },
  { event: 'records_filter_changed', label: 'Records filter changed', area: 'records' },
  { event: 'document_opened', label: 'Document opened', area: 'records' },
  { event: 'subscription_upgrade_tapped', label: 'Upgrade tapped', area: 'money' },
  { event: 'support_ticket_submitted', label: 'Support ticket submitted', area: 'support' },
  { event: 'conversation_opened', label: 'Conversation opened', area: 'support' },
  { event: 'message_replied', label: 'Message replied', area: 'support' },
  { event: 'profile_updated', label: 'Profile updated', area: 'support' },
  { event: 'career_position_updated', label: 'Career position updated', area: 'support' },
  { event: 'achievement_filter_changed', label: 'Career ticket selected', area: 'support' },
];

export const PRODUCT_FUNNELS: Array<{
  id: string;
  label: string;
  description: string;
  steps: string[];
}> = [
  {
    id: 'auth',
    label: 'Sign-in health',
    description: 'People who opened login, then failed, reset, or failed signup',
    steps: ['login_viewed', 'login_failed', 'password_reset_requested', 'signup_failed'],
  },
  {
    id: 'log',
    label: 'Daily logging',
    description: 'People who changed a sea-time state, started a passage, or logged a watch',
    steps: ['state_changed', 'passage_started', 'watch_logged'],
  },
  {
    id: 'records',
    label: 'Records',
    description: 'People who opened career records, attached a testimonial, or opened a document',
    steps: ['testimonial_coverage_viewed', 'testimonial_attached', 'document_opened'],
  },
  {
    id: 'support',
    label: 'Support',
    description: 'People who opened a conversation, replied, or submitted a ticket',
    steps: ['conversation_opened', 'message_replied', 'support_ticket_submitted'],
  },
];

const BY_EVENT = new Map(PRODUCT_EVENTS.map((item) => [item.event, item]));

export function productEventLabel(event: string): string {
  return BY_EVENT.get(event)?.label || event.replaceAll('_', ' ');
}

export function productEventArea(event: string): ProductEventArea | null {
  return BY_EVENT.get(event)?.area ?? null;
}

export function productEventSqlList(): string {
  return PRODUCT_EVENTS.map((item) => `'${item.event}'`).join(', ');
}

const SCREEN_LABELS: Record<string, string> = {
  '/': 'Home',
  root: 'Home',
  login: 'Login',
  signup: 'Signup',
  settings: 'Settings',
  career: 'Career',
  coverage: 'Coverage',
};

export function normalizeScreenName(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  const pathMatch = value.match(/\('([^']+)'\)\s*$/);
  const path = pathMatch?.[1] || (value.startsWith('/') ? value : '');
  if (path === '/') return 'Home';
  if (path) {
    const segment = path.split('/').filter(Boolean).pop() || 'home';
    return segment
      .split('-')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }
  const key = value.replace(/\s*\('.*'\)$/, '').trim().toLowerCase();
  if (SCREEN_LABELS[key]) return SCREEN_LABELS[key];
  return value.replace(/\s*\('.*'\)$/, '').trim() || value;
}

export function eventsForArea(area: ProductEventArea): string[] {
  return PRODUCT_EVENTS.filter((item) => item.area === area).map((item) => item.event);
}
