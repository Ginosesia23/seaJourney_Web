/**
 * Accent colors aligned with marketing plan cards (membership CTA / landing).
 * Used for sidebar active-page highlight and other tier-tinted UI.
 */

export function getSubscriptionTierAccentColor(
  tier: string | null | undefined,
): string | null {
  const t = (tier || '').toLowerCase().trim();

  switch (t) {
    case 'standard':
    case 'vessel_standard':
    case 'vessel_lite':
      return '#0ea5e9'; // sky / blue
    case 'premium':
    case 'vessel_plus':
    case 'vessel_basic':
    case 'pro':
    case 'professional':
    case 'vessel_pro':
    case 'vessel_fleet':
      return '#8b5cf6'; // violet / purple
    default:
      return null;
  }
}

/** Brand mark used on plan cards and the dashboard sidebar. */
export function getSubscriptionBrandMark(
  tier: string | null | undefined,
): 'standard' | 'plus' | 'free' {
  const t = (tier || '').toLowerCase().trim();
  if (
    t === 'standard' ||
    t === 'vessel_standard' ||
    t === 'vessel_lite'
  ) {
    return 'standard';
  }
  if (
    t === 'premium' ||
    t === 'pro' ||
    t === 'professional' ||
    t === 'vessel_plus' ||
    t === 'vessel_basic' ||
    t === 'vessel_pro' ||
    t === 'vessel_fleet'
  ) {
    return 'plus';
  }
  return 'free';
}
