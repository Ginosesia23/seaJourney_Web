import { supabaseAdmin } from '@/lib/supabaseAdmin';

export type EmailAutomationSettings = {
  monthlyCrewRecapEnabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
};

const DEFAULTS: EmailAutomationSettings = {
  monthlyCrewRecapEnabled: true,
  updatedAt: null,
  updatedBy: null,
};

function mapRow(row: Record<string, unknown> | null): EmailAutomationSettings {
  if (!row) return { ...DEFAULTS };
  return {
    monthlyCrewRecapEnabled:
      typeof row.monthly_crew_recap_enabled === 'boolean'
        ? row.monthly_crew_recap_enabled
        : true,
    updatedAt:
      typeof row.updated_at === 'string' ? row.updated_at : null,
    updatedBy:
      typeof row.updated_by === 'string' ? row.updated_by : null,
  };
}

/** Read singleton automation flags (missing table/row → all enabled). */
export async function getEmailAutomationSettings(): Promise<EmailAutomationSettings> {
  const { data, error } = await supabaseAdmin
    .from('app_email_automation_settings')
    .select('monthly_crew_recap_enabled, updated_at, updated_by')
    .eq('id', 1)
    .maybeSingle();

  if (error) {
    if (
      error.code === '42P01' ||
      error.message?.includes('app_email_automation_settings')
    ) {
      return { ...DEFAULTS };
    }
    console.warn('[email-automation] read failed', error.message);
    return { ...DEFAULTS };
  }

  return mapRow(data as Record<string, unknown> | null);
}

export async function updateEmailAutomationSettings(args: {
  monthlyCrewRecapEnabled?: boolean;
  updatedBy?: string | null;
}): Promise<EmailAutomationSettings> {
  const patch: Record<string, unknown> = {
    id: 1,
    updated_at: new Date().toISOString(),
  };
  if (typeof args.monthlyCrewRecapEnabled === 'boolean') {
    patch.monthly_crew_recap_enabled = args.monthlyCrewRecapEnabled;
  }
  if (args.updatedBy !== undefined) {
    patch.updated_by = args.updatedBy;
  }

  const { data, error } = await supabaseAdmin
    .from('app_email_automation_settings')
    .upsert(patch, { onConflict: 'id' })
    .select('monthly_crew_recap_enabled, updated_at, updated_by')
    .eq('id', 1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'Failed to update email automation settings');
  }

  return mapRow(data as Record<string, unknown> | null);
}
