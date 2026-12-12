import { MEDIA_KINDS, MEDIA_LIBRARY_SOURCES, PERMISSIONS } from '@socialhub/shared';
import { Images } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { ErrorState, Spinner } from '../../components/ui/Feedback.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { composerActions } from '../composer/model/composerState.js';
import { mediaItemFromAsset } from '../composer/model/serialize.js';
import { useMediaLibrary } from './api.js';
import { LibraryLabels, SelectableTile } from './LibraryTile.jsx';

const VIEWS = [
  { value: 'all', label: 'All', filters: {} },
  { value: 'photos', label: 'Photos', filters: { kind: MEDIA_KINDS.IMAGE } },
  { value: 'videos', label: 'Videos', filters: { kind: MEDIA_KINDS.VIDEO } },
  { value: 'ai', label: 'AI pictures', filters: { source: MEDIA_LIBRARY_SOURCES.AI } },
  { value: 'kept', label: 'Kept', filters: { saved: true } },
];

/** The views that show pictures only (for choosing picture designs on the Brand kit page). */
const PICTURE_VIEWS = VIEWS.filter((v) => v.value !== 'all' && v.value !== 'videos');

/**
 * Picks files from the media library for the post; files already in it cannot be picked.
 * `picturesOnly`, `title`, `description` and `addLabel(count)` let other pages use it (the
 * Brand kit page picks its picture designs with it).
 */
export function MediaPickerDialog({
  workspaceId,
  attachedIds,
  room,
  onAdd,
  onClose,
  picturesOnly = false,
  title = 'Choose from your library',
  description,
  addLabel = (count) => (count ? `Add ${count} to post` : 'Add to post'),
  attachedLabel = 'Already in the post',
}) {
  const views = picturesOnly ? PICTURE_VIEWS : VIEWS;
  const [view, setView] = useState(views[0].value);
  const [picked, setPicked] = useState([]); // library items, in the order picked
  const library = useMediaLibrary(workspaceId, views.find((v) => v.value === view).filters);
  const items = library.data?.pages.flatMap((page) => page.items) ?? [];
  const full = picked.length >= room;
  const toggle = (item) =>
    setPicked((current) =>
      current.some((p) => p.id === item.id)
        ? current.filter((p) => p.id !== item.id)
        : [...current, item],
    );

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={title}
      description={
        description ??
        `Pick pictures or videos you already have. ${room} more ${room === 1 ? 'file fits' : 'files fit'} in this post.`
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button disabled={picked.length === 0} onClick={() => onAdd(picked)}>
            {addLabel(picked.length)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <SegmentedControl
          label="Show"
          model="tabs"
          size="sm"
          options={views.map((v) => [v.value, v.label])}
          value={view}
          onChange={setView}
        />
        {library.isPending ? (
          <Spinner label="Loading your library" />
        ) : library.isError ? (
          <ErrorState error={library.error} onRetry={() => library.refetch()} />
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">
            Nothing here yet. Upload files on the Media library page, or create a picture with AI.
          </p>
        ) : (
          <>
            <ul
              className="grid max-h-[55vh] grid-cols-3 gap-3 overflow-y-auto p-1 sm:grid-cols-4"
              aria-label="Library files"
            >
              {items.map((item) => {
                const attached = attachedIds.has(item.id);
                const selected = picked.some((p) => p.id === item.id);
                return (
                  <li key={item.id} className="min-w-0 space-y-1.5">
                    <SelectableTile
                      item={item}
                      selected={selected}
                      disabled={attached || full || !item.url}
                      onToggle={() => toggle(item)}
                    />
                    {attached ? (
                      <p className="text-[11px] font-medium text-muted">{attachedLabel}</p>
                    ) : (
                      <LibraryLabels item={item} />
                    )}
                  </li>
                );
              })}
            </ul>
            {library.hasNextPage && (
              <div className="flex justify-center">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={library.isFetchingNextPage}
                  onClick={() => library.fetchNextPage()}
                >
                  Show more
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** "Choose from library" in the composer's photos section. */
export function LibraryButton({ state, dispatch, mediaMax }) {
  const { workspace, can } = useWorkspace();
  const [open, setOpen] = useState(false);
  if (!can(PERMISSIONS.CONTENT_CREATE)) return null;
  const room = Math.max(0, mediaMax - state.media.length);
  const attachedIds = new Set(state.media.map((m) => m.upload?.mediaId).filter(Boolean));
  const add = (picked) => {
    dispatch(composerActions.addMedia(picked.map((item) => mediaItemFromAsset(item, item.id))));
    toast.success(
      `${picked.length} ${picked.length === 1 ? 'file' : 'files'} from your library added`,
    );
    setOpen(false);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="tonal" size="sm" disabled={room === 0} onClick={() => setOpen(true)}>
        <Images className="h-3.5 w-3.5" aria-hidden="true" />
        Choose from library
      </Button>
      {open && (
        <MediaPickerDialog
          workspaceId={workspace.id}
          attachedIds={attachedIds}
          room={room}
          onAdd={add}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
