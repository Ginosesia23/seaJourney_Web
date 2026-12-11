import { NextRequest, NextResponse } from 'next/server';

import { generateAdminEmailFromPrompt } from '@/ai/admin-email-generate-flow';
import { requireAdmin } from '@/lib/applications/auth';
import type { AdminEmailDesign } from '@/lib/email/admin-email-template';

/**
 * POST /api/admin/email/generate
 * Admin-only: turn a natural-language brief into a branded email draft.
 *
 * Body: { prompt: string, siteUrl?: string, current?: Partial<AdminEmailDesign> }
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      prompt?: string;
      siteUrl?: string;
      current?: Partial<AdminEmailDesign>;
    };

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      return NextResponse.json({ error: 'Prompt is required' }, { status: 400 });
    }
    if (prompt.length > 4000) {
      return NextResponse.json(
        { error: 'Prompt is too long (max 4000 characters)' },
        { status: 400 },
      );
    }

    const result = await generateAdminEmailFromPrompt({
      prompt,
      siteUrl:
        typeof body.siteUrl === 'string' && body.siteUrl.trim()
          ? body.siteUrl.trim()
          : undefined,
      current: body.current || null,
    });

    return NextResponse.json({
      design: result.design,
      html: result.html,
    });
  } catch (err: unknown) {
    console.error('[admin/email/generate]', err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to generate email',
      },
      { status: 500 },
    );
  }
}
