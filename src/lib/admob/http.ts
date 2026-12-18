import { NextResponse } from 'next/server';

import { AdMobQueryError } from '@/lib/admob/queries';

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };

export function admobJson<T>(body: T, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function admobError(context: string, err: unknown): NextResponse {
  if (err instanceof AdMobQueryError) {
    console.error(`[admob] ${context}`, err.message);
    return admobJson({ error: 'AdMob query failed', hint: err.hint }, err.hint ? 503 : 500);
  }
  console.error(`[admob] ${context}`, err);
  const message = err instanceof Error ? err.message : 'Internal server error';
  // Config / missing-env messages are useful on the admin UI.
  if (/ADMOB_|not set|not configured/i.test(message)) {
    return admobJson({ error: message, configured: false }, 503);
  }
  return admobJson({ error: 'Internal server error' }, 500);
}