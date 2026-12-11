import { z } from 'zod';

/**
 * "WhatsApp enquiry link": the business's WhatsApp number and a ready-written message, saved
 * once per workspace (Brand kit). One click adds a line such as
 * "Message us on WhatsApp: https://wa.me/919829012345?text=Hi…" to a post, so people who see
 * the post can open a chat with the message already typed. The line is only added to the
 * caption, where the person sees and can change it; the saved details are not sent anywhere.
 */
export const WHATSAPP_LIMITS = Object.freeze({
  NUMBER_MAX: 24,
  MESSAGE_MAX: 300,
  LABEL_MAX: 60,
  /** Country code and number, as the international format (E.164) allows. */
  DIGITS_MIN: 8,
  DIGITS_MAX: 15,
});

/** The words before the link when the workspace did not write its own. */
export const WHATSAPP_DEFAULT_LABEL = 'Message us on WhatsApp';

/**
 * Offered as the message until the workspace writes its own. Short on purpose: every word makes
 * the link in the post longer (a space is written %20 in it).
 */
export const WHATSAPP_SUGGESTED_MESSAGE = 'Hi, please share the details.';

export const WHATSAPP_NUMBER_ERROR =
  'Start with + and the country code, for example +91 98290 12345';

/**
 * The digits wa.me needs (country code and number, such as "919829012345"), or '' when `number`
 * is not a full international number. It must start with "+" or "00"; spaces, dashes, dots and
 * brackets are allowed, and a "(0)" trunk prefix is left out.
 */
export function whatsappDigits(number) {
  const text = String(number ?? '')
    .trim()
    .replace(/\(0\)/g, '');
  if (!/^(\+|00)/.test(text) || /[^\d\s().+-]/.test(text) || text.lastIndexOf('+') > 0) return '';
  const digits = text.replace(/^00/, '').replace(/\D/g, '');
  const { DIGITS_MIN, DIGITS_MAX } = WHATSAPP_LIMITS;
  if (digits.length < DIGITS_MIN || digits.length > DIGITS_MAX || digits.startsWith('0')) return '';
  return digits;
}

/** One line of text: line breaks and repeated spaces become single spaces. */
const oneLine = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const lineSchema = (max) =>
  z
    .string()
    .transform(oneLine)
    .pipe(z.string().max(max, { error: `Use at most ${max} characters` }))
    .default('');

export const whatsappSchema = z.strictObject({
  /** The WhatsApp number with its country code (empty: no link). Kept as the person wrote it. */
  number: lineSchema(WHATSAPP_LIMITS.NUMBER_MAX).refine(
    (v) => v === '' || whatsappDigits(v) !== '',
    { error: WHATSAPP_NUMBER_ERROR },
  ),
  /** The message already typed when the chat opens (empty: an empty chat). */
  message: z
    .string()
    .transform((v) =>
      v
        .replace(/\r\n?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    )
    .pipe(
      z.string().max(WHATSAPP_LIMITS.MESSAGE_MAX, {
        error: `Use at most ${WHATSAPP_LIMITS.MESSAGE_MAX} characters`,
      }),
    )
    .default(''),
  /** The words before the link (empty: WHATSAPP_DEFAULT_LABEL). */
  label: lineSchema(WHATSAPP_LIMITS.LABEL_MAX),
});

/** The wa.me link that opens a chat with `number`, with `message` typed in; '' without a number. */
export function whatsappLink({ number, message } = {}) {
  const digits = whatsappDigits(number);
  if (!digits) return '';
  const text = String(message ?? '').trim();
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

/** The line added to a post: "<label>: <link>"; '' without a valid number. */
export function whatsappLine({ number, message, label } = {}) {
  const link = whatsappLink({ number, message });
  if (!link) return '';
  const words = oneLine(label).replace(/[\s:]+$/, '') || WHATSAPP_DEFAULT_LABEL;
  return `${words}: ${link}`;
}

/** A link that opens WhatsApp (wa.me, api.whatsapp.com, chat.whatsapp.com and so on). */
export function isWhatsappLink(link) {
  try {
    const host = new URL(link).hostname.toLowerCase();
    return host === 'wa.me' || host === 'whatsapp.com' || host.endsWith('.whatsapp.com');
  } catch {
    return false;
  }
}

const WA_ME = /https?:\/\/(?:www\.)?wa\.me\/\d+/i;

/** Whether `text` already has a wa.me chat link. */
export const hasWhatsappLink = (text) => WA_ME.test(String(text ?? ''));

/**
 * `text` with `line` added at its end, after an empty line. Unchanged when `line` is empty or the
 * text already has a wa.me chat link (a post needs only one).
 */
export function addWhatsappLine(text, line) {
  const original = String(text ?? '');
  if (!line || hasWhatsappLink(original)) return original;
  const body = original.trimEnd();
  return body ? `${body}\n\n${line}` : line;
}

/** `text` without the lines that have a wa.me chat link, and without the empty lines left over. */
export function removeWhatsappLines(text) {
  const lines = String(text ?? '').split('\n');
  const kept = lines.filter((l) => !WA_ME.test(l));
  if (kept.length === lines.length) return String(text ?? '');
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}
