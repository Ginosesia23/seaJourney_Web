import { z } from 'zod';

import { ai } from './genkit';
import {
  ADMIN_EMAIL_BRAND,
  designAdminEmail,
  type AdminEmailCtaStyle,
  type AdminEmailDesign,
} from '@/lib/email/admin-email-template';

const MODEL =
  process.env.ADMIN_EMAIL_MODEL ||
  process.env.DOCUMENT_SCAN_MODEL ||
  'googleai/gemini-2.5-flash';

const DesignSchema = z.object({
  subject: z.string().min(1).max(200),
  preheader: z.string().max(180).nullable(),
  headline: z.string().max(120).nullable(),
  bodyText: z
    .string()
    .min(1)
    .describe(
      'Plain text email body. Separate paragraphs with a blank line. No HTML.',
    ),
  showGreeting: z.boolean(),
  showCta: z.boolean(),
  ctaLabel: z.string().max(60).nullable(),
  ctaHref: z
    .string()
    .max(300)
    .nullable()
    .describe('Path or absolute URL. Prefer /dashboard paths when possible.'),
  ctaStyle: z.enum(['solid', 'outline', 'pill']),
  footerNote: z.string().max(280).nullable(),
});

export type GeneratedAdminEmail = {
  design: Partial<AdminEmailDesign>;
  html: string;
};

function normalizeCtaHref(href: string | null | undefined): string {
  const raw = (href || '').trim();
  if (!raw) return '/dashboard';
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('/')) {
    return raw;
  }
  return `/${raw.replace(/^\.?\/?/, '')}`;
}

/**
 * Turn a natural-language brief into a branded SeaJourney admin email.
 * Always returns design fields + rendered HTML (for Code mode).
 */
export async function generateAdminEmailFromPrompt(opts: {
  prompt: string;
  siteUrl?: string;
  /** Current draft — used when refining. */
  current?: Partial<AdminEmailDesign> | null;
}): Promise<GeneratedAdminEmail> {
  const prompt = opts.prompt.trim();
  if (!prompt) {
    throw new Error('Prompt is required');
  }

  const currentJson = opts.current
    ? JSON.stringify(
        {
          subject: opts.current.subject,
          preheader: opts.current.preheader,
          headline: opts.current.headline,
          bodyText: opts.current.bodyText,
          showGreeting: opts.current.showGreeting,
          showCta: opts.current.showCta,
          ctaLabel: opts.current.ctaLabel,
          ctaHref: opts.current.ctaHref,
          ctaStyle: opts.current.ctaStyle,
          footerNote: opts.current.footerNote,
        },
        null,
        2,
      )
    : null;

  const response = await ai.generate({
    model: MODEL,
    prompt: [
      {
        text: `You write branded product emails for SeaJourney (digital sea-service logbook for yacht crew and captains).

Write a clear announcement-style email from the admin brief below.

Rules:
- British English, professional but friendly — not salesy or hypey.
- Subject under ~70 characters when possible.
- Preheader is a short inbox preview (1 sentence).
- bodyText is plain text only (no HTML tags). Use blank lines between paragraphs.
- Keep body concise: usually 2–4 short paragraphs.
- Do not invent product features that were not mentioned.
- Do not include unsubscribe legal blocks; footerNote is a short optional note only.
- Prefer CTA links under the SeaJourney dashboard (e.g. /dashboard, /dashboard/calendar, /dashboard/settings).
- Greeting is added by the template as "Hi {firstName}," when showGreeting is true — do not put "Hi …" in bodyText.
- If the brief is a refinement of the current draft, keep what still fits and change what the brief asks for.

Brand context:
- Product: SeaJourney
- Audience: yacht crew, captains, and vessel managers
- Tone: clear, calm, maritime-tech

${currentJson ? `Current draft JSON (may refine):\n${currentJson}\n` : ''}
Admin brief:
${prompt}`,
      },
    ],
    output: { schema: DesignSchema },
  });

  const out = response.output;
  if (!out?.subject || !out?.bodyText) {
    throw new Error('AI did not return a usable email draft');
  }

  const ctaStyle = (out.ctaStyle || 'solid') as AdminEmailCtaStyle;
  const design: Partial<AdminEmailDesign> = {
    subject: out.subject.trim(),
    preheader: (out.preheader || '').trim() || undefined,
    headline: (out.headline || '').trim() || undefined,
    bodyText: out.bodyText.trim(),
    showGreeting: out.showGreeting !== false,
    showCta: Boolean(out.showCta),
    ctaLabel: (out.ctaLabel || '').trim() || 'Open dashboard',
    ctaHref: normalizeCtaHref(out.ctaHref),
    ctaStyle,
    footerNote:
      (out.footerNote || '').trim() ||
      'You’re receiving this because you have a SeaJourney account and have product update emails enabled.',
    showLogo: true,
    showAccentBar: true,
    showFooter: true,
    colors: { ...ADMIN_EMAIL_BRAND },
    tagline: 'Digital sea-service logbook for yacht crew',
    siteUrl: opts.siteUrl,
  };

  const html = designAdminEmail(design as AdminEmailDesign, { firstName: 'Alex' });

  return { design, html };
}
