import { Resend } from 'resend';

import {
  designAdminEmail,
  ensureFullEmailDocument,
  type AdminEmailBrandOptions,
  type AdminEmailDesign,
} from '@/lib/email/admin-email-template';

export {
  buildAdminBroadcastHtml,
  designAdminEmail,
  ensureFullEmailDocument,
  plainTextToEmailHtml,
  DEFAULT_ADMIN_EMAIL_DESIGN,
  type AdminEmailBrandOptions,
  type AdminEmailDesign,
  type AdminEmailCtaStyle,
} from '@/lib/email/admin-email-template';

const resendApiKey = process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;
const FROM_EMAIL =
  process.env.BILLING_FROM_EMAIL || 'SeaJourney <team@seajourney.co.uk>';

export async function sendAdminBroadcastEmail(args: {
  to: string;
  subject: string;
  /** Design-mode body (used when html is not provided). */
  bodyText?: string;
  firstName?: string | null;
  brand?: AdminEmailBrandOptions;
  design?: Partial<AdminEmailDesign>;
  /** Full custom HTML document or fragment (Code mode). */
  html?: string;
}): Promise<{ success: boolean; error?: string }> {
  if (!resend) {
    return { success: false, error: 'Resend not configured' };
  }

  const html = args.html
    ? ensureFullEmailDocument(args.html, args.subject)
    : designAdminEmail(
        {
          subject: args.subject,
          bodyText: args.bodyText || '',
          ...args.design,
          headline: args.design?.headline ?? args.brand?.headline,
          preheader: args.design?.preheader ?? args.brand?.preheader,
          showCta: args.design?.showCta ?? args.brand?.showCta,
          ctaLabel: args.design?.ctaLabel ?? args.brand?.ctaLabel,
          ctaHref: args.design?.ctaHref ?? args.brand?.ctaHref,
          showGreeting: args.design?.showGreeting ?? args.brand?.showGreeting,
          siteUrl: args.design?.siteUrl ?? args.brand?.siteUrl,
        },
        { firstName: args.firstName },
      );

  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: args.to,
      subject: args.subject,
      html,
    });
    if (error) {
      return {
        success: false,
        error:
          typeof error === 'object' && error && 'message' in error
            ? String((error as { message?: string }).message)
            : 'Send failed',
      };
    }
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Send failed',
    };
  }
}

export function isAdminEmailConfigured(): boolean {
  return Boolean(resend);
}
