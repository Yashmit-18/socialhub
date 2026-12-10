import {
  COMPOSER_LIMITS,
  MEDIA_KINDS,
  MEDIA_LIBRARY_SOURCES,
  PERMISSIONS,
} from '@socialhub/shared';
import {
  Bookmark,
  BookmarkMinus,
  ExternalLink,
  Images,
  Search,
  SquarePen,
  Trash2,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { PageHeader } from '../../components/layout/AppShell.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { EmptyState, ErrorState, Spinner } from '../../components/ui/Feedback.jsx';
import { Input } from '../../components/ui/Field.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { resolveApiLink } from '../../lib/api.js';
import { cn } from '../../lib/utils.js';
import { errorMessages } from '../publishing/labels.js';
import { getComposerCapabilities } from '../composer/services/capabilities.js';
import {
  fileProblem,
  formatBytes,
  uploadToLibrary,
  useDeleteMedia,
  useKeepMedia,
  useMediaLibrary,
} from './api.js';
import { LibraryLabels, SelectableTile } from './LibraryTile.jsx';

const VIEWS = [
  { value: 'all', label: 'All', filters: {} },
  { value: 'photos', label: 'Photos', filters: { kind: MEDIA_KINDS.IMAGE } },
  { value: 'videos', label: 'Videos', filters: { kind: MEDIA_KINDS.VIDEO } },
  { value: 'ai', label: 'AI pictures', filters: { source: MEDIA_LIBRARY_SOURCES.AI } },
  { value: 'kept', label: 'Kept', filters: { saved: true } },
];

/** The upload button: several files at once, each kept in the library once it is checked. */
function UploadButton({ workspaceId, onUploaded }) {
  const [progress, setProgress] = useState(null); // { done, total }
  async function choose(event) {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (!files.length) return;
    const problems = files.map(fileProblem).filter(Boolean);
    const good = files.filter((file) => !fileProblem(file));
    for (const problem of problems) toast.error(problem);
    if (!good.length) return;
    setProgress({ done: 0, total: good.length });
    let added = 0;
    for (const [index, file] of good.entries()) {
      try {
        await uploadToLibrary(workspaceId, file);
        added += 1;
      } catch (error) {
        toast.error(`${file.name} was not added`, {
          description: errorMessages(error).join(' ') || error?.message,
        });
      }
      setProgress({ done: index + 1, total: good.length });
    }
    setProgress(null);
    if (added) toast.success(`${added} ${added === 1 ? 'file' : 'files'} added to your library`);
    onUploaded();
  }
  const busy = progress !== null;
  return (
    <label
      className={cn(
        'inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700 focus-within:ring-4 focus-within:ring-brand-500/30 dark:bg-brand-500 dark:hover:bg-brand-400',
        busy && 'pointer-events-none opacity-70',
      )}
    >
      {busy ? (
        <Spinner label="Uploading" className="h-4 w-4" />
      ) : (
        <Upload className="h-4 w-4" aria-hidden="true" />
      )}
      {busy
        ? `Uploading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`
        : 'Upload'}
      <input
        type="file"
        multiple
        accept="image/jpeg,image/png,image/gif,video/mp4,video/quicktime"
        className="sr-only"
        disabled={busy}
        onChange={choose}
        aria-label="Upload pictures or videos"
      />
    </label>
  );
}

/**
 * Media library: all the workspace's pictures and videos the member may see, uploaded or made
 * with AI. Files can be kept (so the clean-up never removes them), reused in a new post, opened
 * or deleted when no draft or post uses them.
 */
export default function MediaLibraryPage() {
  const { workspace, can } = useWorkspace();
  const navigate = useNavigate();
  const [view, setView] = useState('all');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState([]);
  const [deleting, setDeleting] = useState(null);
  const filters = { ...VIEWS.find((v) => v.value === view).filters, q };
  const library = useMediaLibrary(workspace.id, filters);
  const keepMedia = useKeepMedia(workspace.id);
  const deleteMedia = useDeleteMedia(workspace.id);
  const canCreate = can(PERMISSIONS.CONTENT_CREATE);
  const canUpload = canCreate && getComposerCapabilities().mediaUpload;
  const items = library.data?.pages.flatMap((page) => page.items) ?? [];
  const storage = library.data?.pages[0]?.storage;

  const toggle = (id) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    );
  const openInComposer = (ids) =>
    navigate(
      `/w/${workspace.slug}/compose?media=${ids.slice(0, COMPOSER_LIMITS.MEDIA_MAX_ITEMS).join(',')}`,
    );
  const keep = (item, saved) =>
    keepMedia.mutate(
      { id: item.id, saved },
      {
        onSuccess: () =>
          toast.success(saved ? `${item.fileName} is kept` : `${item.fileName} is no longer kept`),
        onError: (error) => toast.error(errorMessages(error).join(' ')),
      },
    );

  return (
    <>
      <PageHeader
        title="Media library"
        description="All your pictures and videos in one place, uploaded or made with AI. Keep the ones you want to use again."
        actions={
          canUpload && (
            <UploadButton workspaceId={workspace.id} onUploaded={() => library.refetch()} />
          )
        }
      />

      <Callout tone="info" className="mb-5">
        A picture or video that no draft uses is removed 24 hours after it was added, unless you
        keep it. Posts already published on Facebook are not affected.
        {storage
          ? ` Your library: ${storage.files} ${storage.files === 1 ? 'file' : 'files'}, ${formatBytes(storage.bytes)}.`
          : ''}
      </Callout>

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          label="Show"
          model="tabs"
          size="sm"
          options={VIEWS.map((v) => [v.value, v.label])}
          value={view}
          onChange={(next) => {
            setView(next);
            setSelected([]);
          }}
        />
        <div className="relative sm:w-64">
          <Search
            className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-400"
            aria-hidden="true"
          />
          <Input
            label="Search by file name"
            className="[&_label]:sr-only"
            inputClassName="pl-9"
            type="search"
            placeholder="Search by file name"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      {selected.length > 0 && (
        <div
          role="region"
          aria-label="Selected files"
          className="sticky top-2 z-10 mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-brand-200 bg-white/95 px-4 py-2.5 shadow-sm backdrop-blur dark:border-brand-400/25 dark:bg-slate-900/95"
        >
          <span className="text-sm font-medium text-slate-900 dark:text-white">
            {selected.length} selected
          </span>
          {canCreate && (
            <Button size="sm" onClick={() => openInComposer(selected)}>
              <SquarePen className="h-4 w-4" aria-hidden="true" />
              Use in a new post
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
            Clear
          </Button>
        </div>
      )}

      {library.isPending ? (
        <Spinner label="Loading your library" />
      ) : library.isError ? (
        <ErrorState error={library.error} onRetry={() => library.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Images}
          title={q || view !== 'all' ? 'Nothing here' : 'Your library is empty'}
          description={
            q || view !== 'all'
              ? 'Try another filter or search.'
              : 'Upload pictures and videos here, or create a picture with AI in Create post. Keep the ones you want to reuse.'
          }
        />
      ) : (
        <>
          <ul
            className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
            aria-label="Files"
          >
            {items.map((item) => (
              <li key={item.id} className="min-w-0 space-y-2">
                <SelectableTile
                  item={item}
                  selected={selected.includes(item.id)}
                  onToggle={() => toggle(item.id)}
                />
                <p
                  className="truncate text-xs font-medium text-slate-800 dark:text-slate-100"
                  title={item.fileName}
                >
                  {item.fileName}
                </p>
                <LibraryLabels item={item} />
                <div className="flex flex-wrap gap-1">
                  {canCreate && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={keepMedia.isPending}
                      onClick={() => keep(item, !item.saved)}
                      aria-label={
                        item.saved ? `Stop keeping ${item.fileName}` : `Keep ${item.fileName}`
                      }
                    >
                      {item.saved ? (
                        <BookmarkMinus className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {item.saved ? 'Unkeep' : 'Keep'}
                    </Button>
                  )}
                  {canCreate && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => openInComposer([item.id])}
                      aria-label={`Use ${item.fileName} in a new post`}
                    >
                      <SquarePen className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  )}
                  {item.url && (
                    <a
                      href={resolveApiLink(item.url) ?? item.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center rounded-lg px-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-white/[0.06] dark:hover:text-white"
                      aria-label={`Open ${item.fileName}`}
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  {item.canDelete && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDeleting(item)}
                      aria-label={`Delete ${item.fileName}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {library.hasNextPage && (
            <div className="mt-6 flex justify-center">
              <Button
                variant="secondary"
                loading={library.isFetchingNextPage}
                onClick={() => library.fetchNextPage()}
              >
                Show more
              </Button>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this file?"
        description={
          deleting ? `${deleting.fileName} is removed from SocialHub. This cannot be undone.` : ''
        }
        confirmLabel="Delete"
        loading={deleteMedia.isPending}
        error={deleteMedia.error ? errorMessages(deleteMedia.error).join(' ') : null}
        onClose={() => {
          setDeleting(null);
          deleteMedia.reset();
        }}
        onConfirm={() =>
          deleteMedia.mutate(deleting.id, {
            onSuccess: () => {
              toast.success(`${deleting.fileName} deleted`);
              setSelected((current) => current.filter((id) => id !== deleting.id));
              setDeleting(null);
            },
          })
        }
      />
    </>
  );
}
