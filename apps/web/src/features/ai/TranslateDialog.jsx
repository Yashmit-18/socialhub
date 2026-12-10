import { AI_LANGUAGES, AI_PROVIDER_LABELS } from '@socialhub/shared';
import { useMutation } from '@tanstack/react-query';
import { Languages } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { FormError, Select, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { api } from '../../lib/api.js';
import { storage } from '../../lib/utils.js';
import { translatedCaption } from './planWeek.js';

const LAST_LANGUAGE = 'sh-translate-language';
const MODES = [
  ['below', 'Add it below my caption (two languages)'],
  ['replace', 'Replace my caption'],
];

/**
 * "Translate": the AI writes the caption in another language, keeping names, prices, numbers
 * and links. The person reads (and may edit) the translation, then puts it in the post, either
 * below the original or instead of it. Only the caption and the brand's tone are sent.
 */
export function TranslateDialog({ workspaceId, provider, caption, onUse, onClose }) {
  const [language, setLanguage] = useState(() => {
    const last = storage.get(LAST_LANGUAGE);
    return last && AI_LANGUAGES[last] ? last : 'hi';
  });
  const [mode, setMode] = useState('below');
  const [text, setText] = useState('');
  const name = AI_PROVIDER_LABELS[provider.provider];
  const translate = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspaceId}/ai/assist/translate`, body),
    onSuccess: (answer) => setText(answer.text),
  });
  const ask = () => {
    storage.set(LAST_LANGUAGE, language);
    translate.mutate({ text: caption, language });
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Translate"
      description={`${name} translates your caption, keeping names, prices, numbers and links. Nothing in your post changes until you choose “Use”.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {text ? (
            <Button onClick={() => onUse(translatedCaption(caption, text, mode))}>Use</Button>
          ) : (
            <Button loading={translate.isPending} onClick={ask}>
              <Languages className="h-4 w-4" aria-hidden="true" />
              Translate
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <Select
          label="Into"
          value={language}
          disabled={translate.isPending}
          onChange={(e) => {
            setLanguage(e.target.value);
            setText('');
          }}
        >
          {Object.entries(AI_LANGUAGES).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </Select>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">
            In the post
          </legend>
          <div className="space-y-1.5">
            {MODES.map(([value, label]) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="translate-mode"
                  className="h-4 w-4 accent-brand-600"
                  checked={mode === value}
                  onChange={() => setMode(value)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="text-xs text-muted">
          Sent to {name}: your caption and your brand&apos;s tone of voice.
        </p>
        {translate.error && <FormError message={translate.error.message} />}
        {text && (
          <section aria-label="Translation" className="space-y-2">
            {translate.data?.simulated && (
              <Callout tone="violet" size="sm">
                Simulated answer: no AI provider was contacted.
              </Callout>
            )}
            <Textarea
              label={`In ${AI_LANGUAGES[language]} (you can edit it)`}
              rows={6}
              dir="auto"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Button variant="ghost" size="sm" loading={translate.isPending} onClick={ask}>
              Translate again
            </Button>
          </section>
        )}
      </div>
    </Modal>
  );
}
