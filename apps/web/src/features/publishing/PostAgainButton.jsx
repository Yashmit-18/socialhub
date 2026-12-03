import { Copy } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { useCopyJobToDraft } from './usePublishing.js';

const filesText = (n) => (n === 1 ? '1 file' : `${n} files`);
const accountsText = (n) => (n === 1 ? '1 account' : `${n} accounts`);

/**
 * "Post again": copies the post into a new draft and opens it in the composer, where it can be
 * changed, scheduled or published. Nothing is published by the button itself.
 */
export function PostAgainButton({ workspaceId, composeHref, job }) {
  const navigate = useNavigate();
  const copy = useCopyJobToDraft(workspaceId);
  if (!job) return null;
  const onClick = () =>
    copy.mutate(
      { jobId: job.id },
      {
        onSuccess: ({ contentPackage, omitted }) => {
          const left = [
            omitted?.media > 0 && `${filesText(omitted.media)} that no longer exist`,
            omitted?.accounts > 0 && `${accountsText(omitted.accounts)} you can no longer post to`,
          ].filter(Boolean);
          if (left.length) {
            toast.warning(`A copy is ready. Left out: ${left.join(' and ')}.`);
          } else {
            toast.success('A copy is ready to change and publish');
          }
          navigate(`${composeHref}?draft=${contentPackage.id}`);
        },
        onError: (err) => toast.error(err.message || 'The post could not be copied'),
      },
    );
  return (
    <Button variant="secondary" onClick={onClick} disabled={copy.isPending}>
      <Copy className="h-4 w-4" aria-hidden="true" />
      {copy.isPending ? 'Copying…' : 'Post again'}
    </Button>
  );
}
