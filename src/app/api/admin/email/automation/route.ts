import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import {
  getEmailAutomationSettings,
  updateEmailAutomationSettings,
} from '@/lib/email/email-automation-settings';

/**
 * GET /api/admin/email/automation
 * Admin: read global automated-email kill switches.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  try {
    const settings = await getEmailAutomationSettings();
    return NextResponse.json({ settings });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to load automation settings',
      },
      { status: 500 },
    );
  }
}

/**
 * PATCH /api/admin/email/automation
 * Body: { monthlyCrewRecapEnabled?: boolean }
 */
export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      monthlyCrewRecapEnabled?: boolean;
    };

    if (
      body.monthlyCrewRecapEnabled !== undefined &&
      typeof body.monthlyCrewRecapEnabled !== 'boolean'
    ) {
      return NextResponse.json(
        { error: 'monthlyCrewRecapEnabled must be a boolean' },
        { status: 400 },
      );
    }

    const settings = await updateEmailAutomationSettings({
      monthlyCrewRecapEnabled: body.monthlyCrewRecapEnabled,
      updatedBy: auth.userId,
    });

    return NextResponse.json({ settings });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update automation settings',
      },
      { status: 500 },
    );
  }
}
