import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { sendPartnerApplicationEmails } from '@/lib/partner-application-email';

const partnerApplicationSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().max(254),
  company: z.string().trim().max(160).optional().nullable(),
  audience: z.enum([
    'crew',
    'captain',
    'agency',
    'trainer',
    'creator',
    'other',
  ]).optional(),
  reach: z.enum(['local', 'regional', 'global', 'not_sure']).optional(),
  channels: z.string().trim().max(2000).optional().nullable(),
  message: z.string().trim().max(4000).optional().nullable(),
  /** Honeypot — must stay empty for real submissions. */
  website: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = partnerApplicationSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please enter a valid email address.' },
        { status: 400 },
      );
    }

    if (parsed.data.website?.trim()) {
      return NextResponse.json({ success: true });
    }

    const result = await sendPartnerApplicationEmails({
      name: parsed.data.name,
      email: parsed.data.email,
      company: parsed.data.company ?? null,
      audience: parsed.data.audience,
      reach: parsed.data.reach,
      channels: parsed.data.channels ?? null,
      message: parsed.data.message ?? null,
    });

    if (!result.success) {
      return NextResponse.json(
        {
          error:
            'We could not send your request right now. Please email hello@seajourneyapp.com and we will help you directly.',
        },
        { status: 503 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[PARTNER APPLICATION API]', error);
    return NextResponse.json(
      { error: 'Something went wrong. Please try again in a moment.' },
      { status: 500 },
    );
  }
}
