import { saveAiProviderKeySchema } from '@socialhub/shared';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { FormError, Input, PasswordInput } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { useApiForm } from '../../hooks/useApiForm.js';
import {
  AI_TEXT,
  acknowledgeLabel,
  addKeyTitle,
  keyDialogPoints,
  keySavedToast,
  replaceKeyTitle,
} from './labels.js';
import { useSaveAiKey } from './useAi.js';

/**
 * Add or replace the workspace's API key for one provider. Saving takes the key, the person's
 * password and their acknowledgement of what is sent to the provider and who is billed; the
 * API records the acknowledgement with the key. Saving contacts no provider: the key is first
 * used when someone asks for the provider's model list or runs a connection test, and the
 * dialog says so.
 *
 * Render it only while it is open. Closing unmounts the form, so the key that was typed stays
 * neither in the form's state nor in the page; a key that was saved is never shown again.
 */
export function AiKeyDialog({ provider, onClose }) {
  const { workspace } = useWorkspace();
  const save = useSaveAiKey(workspace.id);
  // Decided once: the card behind refreshes as soon as the key is saved, and the dialog must
  // not change its question while it is still open.
  const [replacing] = useState(Boolean(provider.configured));
  const formId = useId();
  const acknowledgeErrorId = useId();
  const { register, submit, errors, isSubmitting, formError, setError } = useApiForm(
    saveAiProviderKeySchema,
    { defaultValues: { apiKey: '', password: '', acknowledgeDataSharing: false } },
  );
  const name = provider.name;

  const onSubmit = submit(async (values) => {
    // Browser autofill can put the account password into the key field. It is refused here,
    // so the password never travels to the API as a key.
    if (values.apiKey === values.password) {
      setError('apiKey', { type: 'manual', message: AI_TEXT.keyIsPassword }, { shouldFocus: true });
      return;
    }
    await save.mutateAsync({ slug: provider.slug, ...values });
    toast.success(keySavedToast(name));
    onClose();
  });

  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!isSubmitting}
      title={replacing ? replaceKeyTitle(name) : addKeyTitle(name)}
      description={AI_TEXT.keyDialogDescription}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            {AI_TEXT.cancel}
          </Button>
          <Button type="submit" form={formId} loading={isSubmitting}>
            {AI_TEXT.saveKey}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4" noValidate>
        {/* A rule about the form as a whole has no field to sit under: it is shown here too. */}
        <FormError message={formError ?? errors['']?.message} />
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700 dark:text-slate-300">
          {keyDialogPoints(provider, replacing).map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        {/*
          A plain text field on purpose. In a password field the browser and password managers
          take the provider key for the account password: they offer to save it as one, and
          fill the real password in here. The attributes keep them and the keyboard's
          corrections away from it.
        */}
        <Input
          type="text"
          label={AI_TEXT.apiKeyLabel}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          error={errors.apiKey?.message}
          {...register('apiKey')}
        />
        <div>
          <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 checkbox"
              aria-invalid={errors.acknowledgeDataSharing ? true : undefined}
              aria-describedby={errors.acknowledgeDataSharing ? acknowledgeErrorId : undefined}
              {...register('acknowledgeDataSharing')}
            />
            <span>{acknowledgeLabel(name)}</span>
          </label>
          {errors.acknowledgeDataSharing && (
            <p
              id={acknowledgeErrorId}
              role="alert"
              className="mt-1.5 pl-6.5 text-xs font-medium text-rose-600 dark:text-rose-400"
            >
              {errors.acknowledgeDataSharing.message}
            </p>
          )}
        </div>
        <PasswordInput
          label={AI_TEXT.passwordLabel}
          autoComplete="current-password"
          error={errors.password?.message}
          {...register('password')}
        />
      </form>
    </Modal>
  );
}
