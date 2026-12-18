/**
 * Server-only AdMob Reporting API config.
 * Never expose these via NEXT_PUBLIC_*.
 */
export type AdMobConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Publisher id, e.g. pub-123… (with or without accounts/ prefix). */
  publisherId: string;
  /** ISO currency for report localization (must match AdMob payout currency when possible). */
  currencyCode: string;
};

export function getAdMobConfigError(): string | null {
  if (!(process.env.ADMOB_CLIENT_ID || '').trim()) {
    return 'ADMOB_CLIENT_ID is not set. Create a Desktop OAuth client in Google Cloud and paste the client ID.';
  }
  if (!(process.env.ADMOB_CLIENT_SECRET || '').trim()) {
    return 'ADMOB_CLIENT_SECRET is not set. Paste the OAuth client secret from Google Cloud.';
  }
  if (!(process.env.ADMOB_REFRESH_TOKEN || '').trim()) {
    return 'ADMOB_REFRESH_TOKEN is not set. Generate one via the OAuth Playground with offline access (admob.readonly).';
  }
  if (!(process.env.ADMOB_PUBLISHER_ID || '').trim()) {
    return 'ADMOB_PUBLISHER_ID is not set. Use your AdMob publisher ID (pub-…). Find it in AdMob → Settings → Account information.';
  }
  return null;
}

export function getAdMobConfig(): AdMobConfig {
  const err = getAdMobConfigError();
  if (err) throw new Error(err);

  const publisherRaw = (process.env.ADMOB_PUBLISHER_ID || '').trim();
  const publisherId = publisherRaw.replace(/^accounts\//, '');

  return {
    clientId: (process.env.ADMOB_CLIENT_ID || '').trim(),
    clientSecret: (process.env.ADMOB_CLIENT_SECRET || '').trim(),
    refreshToken: (process.env.ADMOB_REFRESH_TOKEN || '').trim(),
    publisherId,
    currencyCode: ((process.env.ADMOB_CURRENCY || 'USD').trim() || 'USD').toUpperCase(),
  };
}

export function admobAccountResource(publisherId: string): string {
  const id = publisherId.replace(/^accounts\//, '');
  return `accounts/${id}`;
}