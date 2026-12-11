import { WHATSAPP_SUGGESTED_MESSAGE, whatsappDigits } from '@socialhub/shared';

/** Whether the number is empty or a full international number (what the server accepts). */
export const whatsappNumberOk = (number) => !number.trim() || whatsappDigits(number) !== '';

/** The workspace's saved WhatsApp details, as plain strings ('' when not saved). */
export function whatsappOf(workspace) {
  const saved = workspace?.whatsapp ?? {};
  return {
    number: saved.number ?? '',
    message: saved.message ?? '',
    label: saved.label ?? '',
  };
}

/**
 * What a WhatsApp form starts with: the saved details; before any are saved, the Property
 * poster's phone number (when it is a full international number) and a suggested message.
 */
export function startingWhatsapp(workspace) {
  const saved = whatsappOf(workspace);
  if (saved.number) return saved;
  const posterPhone = workspace?.propertyPoster?.phone ?? '';
  return {
    number: whatsappDigits(posterPhone) ? posterPhone : '',
    message: saved.message || WHATSAPP_SUGGESTED_MESSAGE,
    label: saved.label,
  };
}

/**
 * The composer's captions changed by `change` (text => text): the shared caption and every
 * platform caption that was written separately. Returns only what changed, as
 * `{ caption?, platformCaptions: { [platform]: text } }`.
 */
export function changedCaptions(state, change) {
  const out = { platformCaptions: {} };
  const caption = change(state.caption ?? '');
  if (caption !== state.caption) out.caption = caption;
  for (const [platform, text] of Object.entries(state.platformCaptions ?? {})) {
    if (text === null || text === undefined) continue;
    const next = change(text);
    if (next !== text) out.platformCaptions[platform] = next;
  }
  return out;
}
