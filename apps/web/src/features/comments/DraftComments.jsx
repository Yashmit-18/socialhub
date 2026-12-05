import { DRAFT_COMMENT_MAX } from '@socialhub/shared';
import { MessagesSquare, SendHorizontal, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Avatar } from '../../components/ui/Avatar.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { Textarea } from '../../components/ui/Field.jsx';
import { cn, timeAgo } from '../../lib/utils.js';
import { useCommentActions, useDraftComments } from './api.js';

function Comment({ comment, mine, onDelete, deleting }) {
  return (
    <li className={cn('group flex gap-3', mine && 'flex-row-reverse')}>
      <Avatar name={comment.author.name} seed={comment.author.id} size="sm" className="mt-0.5" />
      <div className={cn('min-w-0 max-w-[85%]', mine && 'text-right')}>
        <p className="text-xs text-muted">
          <span className="font-medium text-slate-700 dark:text-slate-200">
            {mine ? 'You' : comment.author.name}
          </span>{' '}
          · {timeAgo(comment.createdAt)}
        </p>
        <div
          className={cn(
            'mt-1 inline-block rounded-2xl px-3.5 py-2 text-left text-sm leading-relaxed break-words whitespace-pre-wrap',
            mine
              ? 'rounded-tr-md bg-brand-600 text-white dark:bg-brand-500'
              : 'rounded-tl-md bg-slate-100 text-slate-800 dark:bg-white/[0.07] dark:text-slate-100',
          )}
        >
          {comment.body}
        </div>
        {comment.canDelete && (
          <button
            type="button"
            onClick={onDelete}
            disabled={deleting}
            className="ml-1 inline-flex items-center gap-1 align-top text-xs text-muted opacity-60 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 hover:text-rose-600 focus-visible:opacity-100 sm:focus-visible:opacity-100 disabled:opacity-50"
            aria-label={`Delete comment: ${comment.body.slice(0, 40)}`}
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * Teammates talk about a saved team draft next to it: "use the other photo", "price is 499".
 * Those who wrote, sent, reviewed or commented on the draft are told about new comments.
 */
export function DraftComments({ workspaceId, draftId, userId, canWrite }) {
  const list = useDraftComments(workspaceId, draftId);
  const { add, remove } = useCommentActions(workspaceId, draftId);
  const [text, setText] = useState('');
  const items = list.data?.items ?? [];
  const trimmed = text.trim();

  const send = async () => {
    if (!trimmed || add.isPending) return;
    try {
      await add.mutateAsync(trimmed);
      setText('');
    } catch (err) {
      toast.error('The comment was not added', { description: err?.message });
    }
  };

  return (
    <Card aria-labelledby="draft-comments">
      <CardHeader
        icon={MessagesSquare}
        titleId="draft-comments"
        title="Comments"
        description={
          items.length
            ? `${items.length} ${items.length === 1 ? 'comment' : 'comments'} from your team`
            : 'Talk about this post with your team.'
        }
      />
      <div className="mt-4 border-t border-slate-100 px-5 py-4 sm:px-6 dark:border-white/5">
        {list.isPending ? (
          <p className="text-sm text-muted">Loading comments…</p>
        ) : list.isError ? (
          <p className="text-sm text-muted">Comments could not be loaded.</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted">No comments yet.</p>
        ) : (
          <ul className="max-h-80 space-y-4 overflow-y-auto pr-1" aria-label="Comments">
            {items.map((comment) => (
              <Comment
                key={comment.id}
                comment={comment}
                mine={comment.author.id === userId}
                deleting={remove.isPending && remove.variables === comment.id}
                onDelete={() =>
                  remove.mutate(comment.id, {
                    onError: (err) =>
                      toast.error('The comment was not deleted', { description: err?.message }),
                  })
                }
              />
            ))}
          </ul>
        )}

        {canWrite && (
          <form
            className="mt-4 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <Textarea
              label="Add a comment"
              rows={2}
              value={text}
              maxLength={DRAFT_COMMENT_MAX}
              placeholder="Write a comment…"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted">Ctrl + Enter to send</span>
              <Button type="submit" size="sm" disabled={!trimmed} loading={add.isPending}>
                <SendHorizontal className="h-3.5 w-3.5" aria-hidden="true" /> Comment
              </Button>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}
