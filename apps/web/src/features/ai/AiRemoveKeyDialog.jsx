import { removeAiProviderKeySchema } from '@socialhub/shared';
import { useId } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { FormError, PasswordInput } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { useApiForm } from '../../hooks/useApiForm.js';
import { AI_TEXT, keyRemovedToast, removeKeyDescription, removeKeyTitle } from './labels.js';
import { useRemoveAiKey } from './useAi.js';

/**
 * Remove the workspace's saved key for one provider, confirmed with the person's password.
 * SocialHub deletes its encrypted copy; the key itself stays valid at the provider until it is
 * revoked there, and the dialog says so. It also works while AI is switched off on the server:
 * removing a key contacts nobody.
 *
 * Render it only while it is open, as AiKeyDialog.
 */
export function AiRemoveKeyDialog({ provider, onClose }) {
  const { workspace } = useWorkspace();
  const remove = useRemoveAiKey(workspace.id);
  const formId = useId();
  const { register, submit, errors, isSubmitting, formError } = useApiForm(
    removeAiProviderKeySchema,
    { defaultValues: { password: '' } },
  );
  const name = provider.name;

  const onSubmit = submit(async (values) => {
    await remove.mutateAsync({ slug: provider.slug, ...values });
    toast.success(keyRemovedToast(name));
    onClose();
  });

  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!isSubmitting}
      size="sm"
      title={removeKeyTitle(name)}
      description={removeKeyDescription(name)}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            {AI_TEXT.cancel}
          </Button>
          <Button variant="danger" type="submit" form={formId} loading={isSubmitting}>
            {AI_TEXT.removeKey}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={formError} />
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
