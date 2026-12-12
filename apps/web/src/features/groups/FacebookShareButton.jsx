import { toast } from 'sonner';
import { FacebookIcon } from '../../components/ui/Brand.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { copyText } from '../../lib/accountOrganization.js';
import { useMetaIntegration } from '../../lib/queries.js';
import { facebookShareUrl, shareTarget, shareWords } from './facebookShare.js';

/**
 * Opens Facebook's own Share window for the task's live Page post (or the share's link), after
 * copying the group's text. The person chooses "Share to a group" there, picks the group and
 * posts: SocialHub never posts in a group itself. Renders nothing when there is no link.
 */
export function FacebookShareButton({
  task,
  size = 'sm',
  variant = 'secondary',
  className,
  onOpened,
}) {
  const integration = useMetaIntegration();
  const url = facebookShareUrl(shareTarget(task), integration.data?.facebook?.appId ?? null);
  if (!url) return null;
  const group = task.group?.name ?? 'the group';

  const open = async () => {
    const words = shareWords(task);
    const steps = `In Facebook, choose “Share to a group”, pick ${group}${words ? ', paste the text' : ''} and post.`;
    if (!words) toast.success(steps);
    else if (await copyText(words)) toast.success(`Text copied. ${steps}`);
    else toast.error(`Copying was blocked by the browser. ${steps}`);
    window.open(url, '_blank', 'noopener,noreferrer');
    onOpened?.();
  };

  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      title={`Opens Facebook’s Share window: choose “Share to a group” and pick ${group}`}
      onClick={open}
    >
      <FacebookIcon className="h-3.5 w-3.5" /> Share on Facebook
      <span className="sr-only">(opens Facebook in a new tab)</span>
    </Button>
  );
}
