import {
  WHATSAPP_DEFAULT_LABEL,
  WHATSAPP_LIMITS,
  WHATSAPP_NUMBER_ERROR,
  WHATSAPP_SUGGESTED_MESSAGE,
  whatsappDigits,
  whatsappLine,
  whatsappLink,
} from '@socialhub/shared';
import { ExternalLink, MessageCircle } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { Input, Textarea } from '../../components/ui/Field.jsx';
import { whatsappNumberOk } from './whatsapp.js';

const linkButton =
  'text-xs font-medium text-brand-700 hover:underline disabled:opacity-60 dark:text-brand-300';

/**
 * Brand kit › WhatsApp enquiries: the number, the words before the link and the message already
 * typed when a chat opens. Saved with the brand kit's Save button; "Add WhatsApp link" under a
 * post's caption then adds the line with one click.
 */
export function WhatsAppCard({ value, onChange, editable, posterPhone = '' }) {
  const line = whatsappLine(value);
  const link = whatsappLink(value);
  const numberError = whatsappNumberOk(value.number) ? null : WHATSAPP_NUMBER_ERROR;
  const offerPosterPhone = editable && !value.number.trim() && whatsappDigits(posterPhone) !== '';

  return (
    <Card>
      <CardHeader
        icon={MessageCircle}
        title="WhatsApp enquiries"
        description="Add a “message us on WhatsApp” link to any post with one click, so people who see it can chat with you straight away."
      />
      <CardBody className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="WhatsApp number"
            hint={numberError ? undefined : 'With the country code, such as +91 for India.'}
            error={numberError}
            inputMode="tel"
            autoComplete="off"
            maxLength={WHATSAPP_LIMITS.NUMBER_MAX}
            disabled={!editable}
            placeholder="+91 98290 12345"
            value={value.number}
            onChange={(e) => onChange({ number: e.target.value })}
            labelAction={
              offerPosterPhone && (
                <button
                  type="button"
                  className={linkButton}
                  onClick={() => onChange({ number: posterPhone })}
                >
                  Use {posterPhone}
                </button>
              )
            }
          />
          <Input
            label="Words before the link"
            maxLength={WHATSAPP_LIMITS.LABEL_MAX}
            disabled={!editable}
            placeholder={WHATSAPP_DEFAULT_LABEL}
            value={value.label}
            onChange={(e) => onChange({ label: e.target.value })}
          />
        </div>
        <Textarea
          label="Message already typed for them"
          hint="They can change it before sending. Keep it short: every word makes the link in your post longer. Empty: the chat opens with nothing typed."
          rows={2}
          maxLength={WHATSAPP_LIMITS.MESSAGE_MAX}
          disabled={!editable}
          placeholder={WHATSAPP_SUGGESTED_MESSAGE}
          value={value.message}
          onChange={(e) => onChange({ message: e.target.value })}
          labelAction={
            editable &&
            !value.message.trim() && (
              <button
                type="button"
                className={linkButton}
                onClick={() => onChange({ message: WHATSAPP_SUGGESTED_MESSAGE })}
              >
                Use the example
              </button>
            )
          }
        />
        {line && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Added at the end of a post
            </p>
            <p
              data-testid="whatsapp-preview"
              className="rounded-lg bg-slate-50 px-3 py-2 text-xs break-all text-slate-700 dark:bg-white/[0.05] dark:text-slate-200"
            >
              {line}
            </p>
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
            >
              Try the link
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
              <span className="sr-only">(opens WhatsApp in a new tab)</span>
            </a>
          </div>
        )}
        <p className="text-xs text-muted">
          Only added when someone presses “Add WhatsApp link” under a post’s caption, or chooses it
          in Plan my week; it then becomes part of the caption. On Instagram, links in captions
          cannot be tapped.
        </p>
      </CardBody>
    </Card>
  );
}
