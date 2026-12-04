import { MousePointerClick } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../../../components/ui/Button.jsx';
import { composerActions } from '../../model/composerState.js';
import { addLinkTracking, untrackedLinks } from '../../model/tracking.js';

/**
 * "Track link clicks": offered while the caption has web links without UTM tags. One click adds
 * them (source facebook, medium social, the workspace as the campaign) in the caption itself, so
 * the person sees exactly what is posted, with an Undo.
 */
export function LinkTracking({ state, dispatch, campaign, className }) {
  const links = untrackedLinks(state.caption);
  if (links.length === 0) return null;
  const track = () => {
    const before = state.caption;
    const { text, count } = addLinkTracking(before, { campaign });
    dispatch(composerActions.setCaption(text));
    toast.success(
      count === 1 ? 'Click tracking added to 1 link' : `Click tracking added to ${count} links`,
      {
        description: 'Your website analytics will show visits from this post as facebook / social.',
        action: { label: 'Undo', onClick: () => dispatch(composerActions.setCaption(before)) },
      },
    );
  };
  return (
    <div className={className}>
      <Button variant="ghost" size="sm" onClick={track}>
        <MousePointerClick className="h-3.5 w-3.5" aria-hidden="true" />
        {links.length === 1
          ? 'Track clicks on your link'
          : `Track clicks on your ${links.length} links`}
      </Button>
    </div>
  );
}
