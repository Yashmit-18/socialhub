import { MEDIA_KINDS } from '@socialhub/shared';
import { Stamp } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { canStamp, isStamped, stampedFile } from './stamp.js';

/**
 * "Add my logo to photos": stamps every photo of the post that does not carry it yet with the
 * brand kit's logo (and frame), in the browser. Each stamped photo replaces its original and
 * is uploaded like any photo, so what is posted is exactly what is shown. Videos are left as
 * they are. Shown only when the brand kit has a logo or a frame.
 *
 * `media` is the composer's media manager (getFile, removeMedia) and `onAddFiles` its addFiles.
 */
export function BrandStampButton({ items, media, onAddFiles, className }) {
  const { workspace } = useWorkspace();
  const kit = workspace.brandKit ?? {};
  const [busy, setBusy] = useState(false);
  const photos = items.filter(
    (item) => item.kind === MEDIA_KINDS.IMAGE && !isStamped(item.fileName) && item.previewUrl,
  );
  if (!canStamp(kit) || photos.length === 0) return null;

  async function stampAll() {
    setBusy(true);
    const files = [];
    const done = [];
    try {
      for (const item of photos) {
        // The original file while it is still on this device, otherwise the stored picture.
        const source = media.getFile?.(item.id) ?? item.previewUrl;
        files.push(await stampedFile(source, kit, item.fileName));
        done.push(item.id);
      }
    } catch (err) {
      toast.error(err?.message || 'Your logo could not be added to every photo.');
    }
    if (files.length) {
      for (const id of done) media.removeMedia(id);
      onAddFiles(files);
      toast.success(
        files.length === 1 ? 'Your logo is on the photo' : `Your logo is on ${files.length} photos`,
        { description: 'The stamped copies replace the originals in this post.' },
      );
    }
    setBusy(false);
  }

  return (
    <div className={className}>
      <Button variant="ghost" size="sm" loading={busy} onClick={stampAll}>
        <Stamp className="h-3.5 w-3.5" aria-hidden="true" />
        {photos.length === 1
          ? 'Add my logo to the photo'
          : `Add my logo to ${photos.length} photos`}
      </Button>
    </div>
  );
}
