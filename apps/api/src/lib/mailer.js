import nodemailer from 'nodemailer';
import { config } from '../config/env.js';
import { logger } from '../config/logger.js';

/**
 * Transactional email. With SMTP configured, mail is delivered through it.
 * Without SMTP, messages are rendered but not delivered. In development/tests the message
 * (including its link) is logged and kept in an in-memory outbox for tests; in production
 * only the fact of non-delivery is logged, because the links are bearer secrets.
 * Flows that depend on email (invitations) also expose the link to the inviter in the UI,
 * so the product stays usable without SMTP — nothing pretends to have been delivered.
 */
const transport = config.mail.smtp
  ? nodemailer.createTransport(config.mail.smtp)
  : nodemailer.createTransport({ jsonTransport: true });

const OUTBOX_LIMIT = 50;
export const outbox = [];

export function isEmailDeliveryConfigured() {
  return Boolean(config.mail.smtp);
}

const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/*
 * The app's palette ("midnight and champagne"), written out for email clients: inline styles
 * only, plus `bgcolor` attributes for clients that ignore CSS backgrounds. Midnight header with
 * the wordmark ("Hub" in champagne gold), a thin gold rule, a sapphire button, ivory page.
 */
const EMAIL = {
  page: '#f8f6f3',
  card: '#ffffff',
  border: '#e7e2d8',
  ink: '#0b162e',
  gold: '#deb36a',
  goldText: '#ebc98b',
  goldSoft: '#fcf7ec',
  action: '#304fa6',
  text: '#131923',
  body: '#334155',
  muted: '#5b6472',
};

function layout({ heading, body, ctaLabel, ctaUrl, footer }) {
  return `<!doctype html><html><body style="margin:0;background:${EMAIL.page};font-family:Inter,Segoe UI,Arial,sans-serif;color:${EMAIL.text}">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${EMAIL.page}" style="background:${EMAIL.page};padding:32px 12px"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${EMAIL.card}" style="max-width:520px;background:${EMAIL.card};border:1px solid ${EMAIL.border};border-radius:16px;border-collapse:separate;overflow:hidden">
    <tr><td bgcolor="${EMAIL.ink}" style="background:${EMAIL.ink};padding:20px 32px;border-radius:15px 15px 0 0;font-size:18px;font-weight:700;letter-spacing:-0.01em;color:#ffffff">Social<span style="color:${EMAIL.goldText}">Hub</span></td></tr>
    <tr><td bgcolor="${EMAIL.gold}" style="background:${EMAIL.gold};height:3px;line-height:3px;font-size:0">&nbsp;</td></tr>
    <tr><td style="padding:28px 32px 0;font-size:22px;font-weight:700;color:${EMAIL.ink}">${escapeHtml(heading)}</td></tr>
    <tr><td style="padding:12px 32px 0;font-size:15px;line-height:1.6;color:${EMAIL.body}">${body}</td></tr>
    <tr><td style="padding:24px 32px 0"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:${EMAIL.action};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${escapeHtml(ctaLabel)}</a></td></tr>
    <tr><td style="padding:24px 32px 32px;font-size:12px;line-height:1.6;color:${EMAIL.muted}">${escapeHtml(footer)}<br>If the button does not work, open: ${escapeHtml(ctaUrl)}</td></tr>
  </table></td></tr></table></body></html>`;
}

export async function sendMail({ to, subject, text, html, meta = {} }) {
  const info = await transport.sendMail({ from: config.mail.from, to, subject, text, html });
  const delivered = isEmailDeliveryConfigured();
  if (!delivered) {
    if (config.isProduction) {
      // Links in these emails are bearer secrets (password reset, invitations): never log
      // or retain them in production.
      logger.warn({ to, subject, kind: meta.kind }, 'Email not delivered: SMTP is not configured');
    } else {
      outbox.push({ to, subject, text, html, meta, at: new Date() });
      if (outbox.length > OUTBOX_LIMIT) outbox.shift();
      logger.info(
        { to, subject, ...meta },
        'Email not delivered (SMTP not configured); link logged for development',
      );
    }
  }
  return { delivered, messageId: info.messageId };
}

export function sendInvitationEmail({ to, workspaceName, inviterName, roleLabel, url, expiresAt }) {
  const heading = `Join ${workspaceName} on SocialHub`;
  const text = `${inviterName} invited you to join "${workspaceName}" as ${roleLabel}.\n\nAccept the invitation: ${url}\n\nThis link expires on ${expiresAt.toUTCString()}.`;
  return sendMail({
    to,
    subject: `${inviterName} invited you to ${workspaceName}`,
    text,
    html: layout({
      heading,
      body: `<strong>${escapeHtml(inviterName)}</strong> invited you to join <strong>${escapeHtml(workspaceName)}</strong> as <strong>${escapeHtml(roleLabel)}</strong>.`,
      ctaLabel: 'Accept invitation',
      ctaUrl: url,
      footer: `This invitation expires on ${expiresAt.toUTCString()}. If you were not expecting it, you can ignore this email.`,
    }),
    meta: { kind: 'invitation', url },
  });
}

export function sendPasswordResetEmail({ to, name, url, ttlMinutes }) {
  const text = `Hi ${name},\n\nReset your SocialHub password: ${url}\n\nThis link expires in ${ttlMinutes} minutes. If you did not request it, ignore this email.`;
  return sendMail({
    to,
    subject: 'Reset your SocialHub password',
    text,
    html: layout({
      heading: 'Reset your password',
      body: `Hi ${escapeHtml(name)}, we received a request to reset your SocialHub password.`,
      ctaLabel: 'Choose a new password',
      ctaUrl: url,
      footer: `This link expires in ${ttlMinutes} minutes and can be used once. If you did not request a reset, no action is needed.`,
    }),
    meta: { kind: 'password_reset', url },
  });
}

/**
 * A copy of an in-app notification (a review or a comment). `lines` are plain text shown as
 * paragraphs; `quote` (a caption start, a note or a comment) is shown set apart.
 */
export function sendNotificationEmail({
  to,
  subject,
  heading,
  lines = [],
  quotes = [],
  ctaLabel,
  url,
  settingsUrl,
  kind,
}) {
  const quoteHtml = quotes
    .filter((q) => q?.text)
    .map(
      (q) =>
        `<div style="margin-top:12px"><div style="font-size:12px;color:${EMAIL.muted}">${escapeHtml(q.label)}</div><div style="margin-top:4px;padding:10px 14px;border-left:3px solid ${EMAIL.gold};background:${EMAIL.goldSoft};border-radius:6px;color:#1e293b;white-space:pre-wrap">${escapeHtml(q.text)}</div></div>`,
    )
    .join('');
  const text = [
    heading,
    '',
    ...lines,
    ...quotes.filter((q) => q?.text).map((q) => `${q.label}: ${q.text}`),
    '',
    `${ctaLabel}: ${url}`,
    '',
    `Turn these emails off: ${settingsUrl}`,
  ].join('\n');
  return sendMail({
    to,
    subject,
    text,
    html: layout({
      heading,
      body: lines.map((l) => escapeHtml(l)).join('<br>') + quoteHtml,
      ctaLabel,
      ctaUrl: url,
      footer: `You get this email because of your part in this post. Turn these emails off in your account settings: ${settingsUrl}`,
    }),
    meta: { kind, url },
  });
}
