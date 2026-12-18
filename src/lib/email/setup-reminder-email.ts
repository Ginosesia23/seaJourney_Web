import { Resend } from 'resend';

import { EMAIL_PRIMARY_BLUE } from '@/lib/email-colors';

const resendApiKey = process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;
const SITE_URL =
  process.env.SITE_URL ||
  process.env.NEXT_PUBLIC_SITE_URL ||
  'https://www.seajourney.co.uk';
const FROM_EMAIL =
  process.env.BILLING_FROM_EMAIL || 'SeaJourney <team@seajourney.co.uk>';

/**
 * Nudge accounts that were created but never signed in to finish setup.
 */
export async function sendSetupReminderEmail(args: {
  to: string;
  firstName?: string | null;
}): Promise<{ success: boolean; error?: unknown }> {
  if (!resend) {
    console.warn('[SETUP REMINDER EMAIL] Resend API key not configured - skipping');
    return { success: false, error: new Error('Resend not configured') };
  }

  const greeting = args.firstName?.trim()
    ? `Hi ${args.firstName.trim()},`
    : 'Hi there,';

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Finish setting up your SeaJourney account</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f7fb;padding:24px 0;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:#ffffff;border-radius:10px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.1);">
          <tr>
            <td style="background-color:${EMAIL_PRIMARY_BLUE};padding:32px 24px;text-align:center;">
              <img src="${SITE_URL}/logo-seajourney.png" alt="SeaJourney" width="200" style="display:block;margin:0 auto;max-width:200px;height:auto;border:0;" />
              <p style="margin:12px 0 0;color:rgba(255,255,255,0.9);font-size:14px;">Your digital sea-service logbook for yacht crew</p>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 24px;">
              <p style="margin:0 0 16px;color:#1e1e1e;font-size:16px;line-height:1.6;">${greeting}</p>
              <p style="margin:0 0 16px;color:#1e1e1e;font-size:16px;line-height:1.6;">
                Your SeaJourney account is ready, but it looks like you haven&apos;t signed in yet.
                Would you like to continue setting it up?
              </p>
              <p style="margin:0 0 20px;color:#1e1e1e;font-size:16px;line-height:1.6;">
                Once you&apos;re in, you can:
              </p>
              <ul style="margin:0 0 24px;padding-left:20px;color:#1e1e1e;font-size:15px;line-height:1.7;">
                <li>Complete your profile and vessel assignment</li>
                <li>Start logging daily sea-service states</li>
                <li>Keep testimonials and career documents in one place</li>
              </ul>
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="padding:16px 0;">
                    <a href="${SITE_URL}/login" style="display:inline-block;padding:12px 26px;background-color:${EMAIL_PRIMARY_BLUE};color:#ffffff;text-decoration:none;border-radius:6px;font-size:16px;font-weight:600;">Sign in to SeaJourney</a>
                  </td>
                </tr>
              </table>
              <p style="margin:24px 0 0;color:#6b7280;font-size:14px;line-height:1.6;">
                If you already signed up and need a password reset, use
                <a href="${SITE_URL}/forgot-password" style="color:${EMAIL_PRIMARY_BLUE};text-decoration:underline;">Forgot password</a>.
                Questions? Just reply to this email.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;background-color:#f9fafb;border-top:1px solid #e5e7eb;">
              <p style="margin:0;color:#6b7280;font-size:12px;line-height:1.5;">
                You&apos;re receiving this because a SeaJourney account exists for this email and has not signed in yet.
              </p>
            </td>
          </tr>
        </table>
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin-top:10px;">
          <tr>
            <td style="text-align:center;font-size:10px;color:#9ca3af;">SeaJourney • Digital sea-service logbook for yacht crew</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  try {
    await resend.emails.send({
      from: FROM_EMAIL,
      to: [args.to],
      subject: 'Finish setting up your SeaJourney account',
      html,
    });
    console.log('[SETUP REMINDER EMAIL] Sent successfully to', args.to);
    return { success: true };
  } catch (err) {
    console.error('[SETUP REMINDER EMAIL] Failed to send to', args.to, err);
    return { success: false, error: err };
  }
}
