import { EMAIL_PRIMARY_BLUE } from '@/lib/email-colors';

/** Default SeaJourney brand tokens for announcement emails. */
export const ADMIN_EMAIL_BRAND = {
  primary: EMAIL_PRIMARY_BLUE,
  primaryDeep: '#0f1c2c',
  accent: '#3EA7F5',
  sand: '#f4f7fb',
  card: '#ffffff',
  text: '#1e1e1e',
  muted: '#6b7280',
  line: '#e5e7eb',
} as const;

export type AdminEmailCtaStyle = 'solid' | 'outline' | 'pill';

/**
 * Complete visual design for an admin announcement email.
 * Used by Design mode and by `designAdminEmail()`.
 */
export type AdminEmailDesign = {
  subject: string;
  preheader?: string;
  /** Body as plain text (paragraphs separated by blank lines). */
  bodyText: string;

  colors?: Partial<{
    primary: string;
    primaryDeep: string;
    accent: string;
    background: string;
    card: string;
    text: string;
    muted: string;
    line: string;
  }>;

  showLogo?: boolean;
  tagline?: string;
  headline?: string;
  showAccentBar?: boolean;

  showGreeting?: boolean;
  showCta?: boolean;
  ctaLabel?: string;
  ctaHref?: string;
  ctaStyle?: AdminEmailCtaStyle;

  showFooter?: boolean;
  footerNote?: string;

  /** Override site origin for logo/links */
  siteUrl?: string;
};

/** @deprecated Prefer AdminEmailDesign — kept for older call sites. */
export type AdminEmailBrandOptions = {
  headline?: string;
  preheader?: string;
  showCta?: boolean;
  ctaLabel?: string;
  ctaHref?: string;
  showGreeting?: boolean;
  siteUrl?: string;
};

export const DEFAULT_ADMIN_EMAIL_DESIGN: AdminEmailDesign = {
  subject: 'What’s new in SeaJourney',
  preheader: 'Fresh improvements are ready in SeaJourney.',
  bodyText:
    'We’ve shipped improvements to SeaJourney.\n\nOpen the app or dashboard to explore what is new.',
  colors: { ...ADMIN_EMAIL_BRAND },
  showLogo: true,
  tagline: 'Digital sea-service logbook for yacht crew',
  headline: 'What’s new',
  showAccentBar: true,
  showGreeting: true,
  showCta: true,
  ctaLabel: 'Open dashboard',
  ctaHref: '/dashboard',
  ctaStyle: 'solid',
  showFooter: true,
  footerNote:
    'You’re receiving this because you have a SeaJourney account and have product update emails enabled.',
};

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Plain text → HTML paragraphs (newlines preserved). */
export function plainTextToEmailHtml(
  text: string,
  textColor: string = ADMIN_EMAIL_BRAND.text,
  mutedColor: string = ADMIN_EMAIL_BRAND.muted,
): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return `<p style="margin:0;color:${mutedColor};font-size:15px;line-height:1.6;font-style:italic;">Your message will appear here…</p>`;
  }
  const blocks = trimmed.split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = escapeEmailHtml(block).replace(/\n/g, '<br />');
      return `<p style="margin:0 0 16px;color:${textColor};font-size:16px;line-height:1.65;">${lines}</p>`;
    })
    .join('');
}

function resolveSiteUrl(explicit?: string): string {
  if (explicit) return explicit.replace(/\/$/, '');
  if (typeof process !== 'undefined') {
    const fromEnv =
      process.env.NEXT_PUBLIC_SITE_URL ||
      process.env.SITE_URL ||
      process.env.NEXT_PUBLIC_APP_URL;
    if (fromEnv) return fromEnv.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://www.seajourney.co.uk';
}

function resolveCtaHref(siteUrl: string, href?: string): string {
  const raw = (href || '/dashboard').trim() || '/dashboard';
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${siteUrl}${raw.startsWith('/') ? raw : `/${raw}`}`;
}

function mergeDesign(partial?: Partial<AdminEmailDesign>): AdminEmailDesign {
  return {
    ...DEFAULT_ADMIN_EMAIL_DESIGN,
    ...partial,
    colors: {
      ...ADMIN_EMAIL_BRAND,
      ...DEFAULT_ADMIN_EMAIL_DESIGN.colors,
      ...partial?.colors,
    },
  };
}

function ctaButtonHtml(args: {
  label: string;
  href: string;
  style: AdminEmailCtaStyle;
  primary: string;
}): string {
  const label = escapeEmailHtml(args.label);
  const href = escapeEmailHtml(args.href);
  if (args.style === 'outline') {
    return `<a href="${href}" style="display:inline-block;padding:12px 26px;background-color:transparent;color:${args.primary};text-decoration:none;border-radius:8px;font-size:15px;font-weight:600;border:1.5px solid ${args.primary};">${label}</a>`;
  }
  if (args.style === 'pill') {
    return `<a href="${href}" style="display:inline-block;padding:13px 28px;background-color:${args.primary};color:#ffffff;text-decoration:none;border-radius:999px;font-size:15px;font-weight:600;">${label}</a>`;
  }
  return `<a href="${href}" style="display:inline-block;padding:13px 28px;background-color:${args.primary};color:#ffffff;text-decoration:none;border-radius:8px;font-size:15px;font-weight:600;box-shadow:0 2px 0 rgba(15,28,44,0.25);">${label}</a>`;
}

/**
 * Complete email design → HTML.
 * Primary entry point for Design mode and branded sends.
 */
export function designAdminEmail(
  input: Partial<AdminEmailDesign> & Pick<AdminEmailDesign, 'bodyText' | 'subject'>,
  opts?: { firstName?: string | null },
): string {
  const design = mergeDesign(input);
  const C = {
    ...ADMIN_EMAIL_BRAND,
    ...design.colors,
  };
  const siteUrl = resolveSiteUrl(design.siteUrl);
  const logoSrc = `${siteUrl}/logo-seajourney.png`;
  const preheader = (design.preheader || design.subject || '').trim();
  const headline = (design.headline || '').trim();
  const tagline = (design.tagline || '').trim();
  const showLogo = design.showLogo !== false;
  const showAccentBar = design.showAccentBar !== false;
  const showGreeting = design.showGreeting !== false;
  const showCta = design.showCta !== false;
  const showFooter = design.showFooter !== false;
  const ctaLabel = (design.ctaLabel || 'Open dashboard').trim() || 'Open dashboard';
  const ctaHref = resolveCtaHref(siteUrl, design.ctaHref);
  const ctaStyle = design.ctaStyle || 'solid';
  const footerNote =
    (design.footerNote || DEFAULT_ADMIN_EMAIL_DESIGN.footerNote || '').trim();

  const greeting = showGreeting
    ? opts?.firstName
      ? `Hi ${escapeEmailHtml(opts.firstName)},`
      : 'Hi there,'
    : '';

  const bodyHtml = plainTextToEmailHtml(design.bodyText || '', C.text, C.muted);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeEmailHtml(design.subject || 'SeaJourney')}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:${C.background || C.sand};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
    ${escapeEmailHtml(preheader)}
  </div>
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${C.background || C.sand};padding:28px 12px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;background-color:${C.card};border-radius:14px;overflow:hidden;box-shadow:0 8px 28px rgba(23,43,66,0.12);">
          <tr>
            <td style="background:linear-gradient(165deg,${C.primaryDeep} 0%,${C.primary} 55%,#1f3a57 100%);padding:0;">
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                ${
                  showAccentBar
                    ? `<tr><td style="height:4px;background-color:${C.accent};font-size:0;line-height:0;">&nbsp;</td></tr>`
                    : ''
                }
                <tr>
                  <td style="padding:32px 28px 28px;text-align:center;">
                    ${
                      showLogo
                        ? `<img src="${logoSrc}" alt="SeaJourney" width="188" style="display:block;margin:0 auto;max-width:188px;height:auto;border:0;" />`
                        : `<p style="margin:0;color:#ffffff;font-size:22px;font-weight:700;letter-spacing:-0.02em;">SeaJourney</p>`
                    }
                    ${
                      tagline
                        ? `<p style="margin:14px 0 0;color:rgba(255,255,255,0.88);font-size:13px;letter-spacing:0.04em;">${escapeEmailHtml(tagline)}</p>`
                        : ''
                    }
                    ${
                      headline
                        ? `<p style="margin:18px 0 0;color:#ffffff;font-size:22px;font-weight:700;line-height:1.3;letter-spacing:-0.02em;">${escapeEmailHtml(headline)}</p>`
                        : ''
                    }
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 28px 8px;">
              ${
                greeting
                  ? `<p style="margin:0 0 16px;color:${C.text};font-size:16px;line-height:1.6;">${greeting}</p>`
                  : ''
              }
              ${bodyHtml}
            </td>
          </tr>
          ${
            showCta
              ? `<tr>
            <td style="padding:8px 28px 32px;" align="center">
              ${ctaButtonHtml({
                label: ctaLabel,
                href: ctaHref,
                style: ctaStyle,
                primary: C.primary,
              })}
            </td>
          </tr>`
              : `<tr><td style="padding-bottom:24px;font-size:0;line-height:0;">&nbsp;</td></tr>`
          }
          ${
            showFooter
              ? `<tr>
            <td style="padding:20px 28px;background-color:#f8fafc;border-top:1px solid ${C.line};">
              <p style="margin:0;color:${C.muted};font-size:12px;line-height:1.55;">
                ${escapeEmailHtml(footerNote)}
                Manage this in
                <a href="${siteUrl}/dashboard/settings" style="color:${C.primary};text-decoration:underline;">Settings</a>.
              </p>
            </td>
          </tr>`
              : ''
          }
        </table>
        <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;margin-top:14px;">
          <tr>
            <td style="text-align:center;font-size:11px;color:#9aa3af;line-height:1.5;">
              SeaJourney · Digital sea-service logbook for yacht crew<br />
              <a href="${siteUrl}" style="color:#9aa3af;text-decoration:none;">${escapeEmailHtml(siteUrl.replace(/^https?:\/\//, ''))}</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Back-compat wrapper around `designAdminEmail`.
 */
export function buildAdminBroadcastHtml(args: {
  subject: string;
  bodyText?: string;
  bodyHtml?: string;
  firstName?: string | null;
  brand?: AdminEmailBrandOptions;
}): string {
  if (args.bodyHtml && !args.bodyText) {
    // Raw HTML body fragment: inject into design shell with empty bodyText replaced.
    const shell = designAdminEmail(
      {
        subject: args.subject,
        bodyText: ' ',
        headline: args.brand?.headline,
        preheader: args.brand?.preheader,
        showCta: args.brand?.showCta,
        ctaLabel: args.brand?.ctaLabel,
        ctaHref: args.brand?.ctaHref,
        showGreeting: args.brand?.showGreeting,
        siteUrl: args.brand?.siteUrl,
      },
      { firstName: args.firstName },
    );
    // Replace the placeholder italic paragraph with provided HTML.
    return shell.replace(
      /<p style="margin:0 0 16px;color:[^"]+;font-size:16px;line-height:1.65;">\s*<\/p>/,
      args.bodyHtml,
    );
  }

  return designAdminEmail(
    {
      subject: args.subject,
      bodyText: args.bodyText || '',
      headline: args.brand?.headline,
      preheader: args.brand?.preheader,
      showCta: args.brand?.showCta,
      ctaLabel: args.brand?.ctaLabel,
      ctaHref: args.brand?.ctaHref,
      showGreeting: args.brand?.showGreeting,
      siteUrl: args.brand?.siteUrl,
    },
    { firstName: args.firstName },
  );
}

/** Ensure custom HTML is a full document for iframe/send. */
export function ensureFullEmailDocument(html: string, title = 'SeaJourney'): string {
  const trimmed = html.trim();
  if (!trimmed) {
    return designAdminEmail({
      subject: title,
      bodyText: '',
    });
  }
  if (/<html[\s>]/i.test(trimmed) || /<!DOCTYPE/i.test(trimmed)) {
    return trimmed;
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeEmailHtml(title)}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:24px;background:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
${trimmed}
</body>
</html>`;
}
