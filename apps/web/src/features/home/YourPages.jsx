import { SOCIAL_PLATFORMS } from '@socialhub/shared';
import { AlertTriangle, ArrowRight, Plug } from 'lucide-react';
import { Link } from 'react-router';
import { AccountPicture } from '../../components/accounts/AccountBadges.jsx';
import { FollowersCard } from '../../components/accounts/FollowersCard.jsx';
import { ButtonLink } from '../../components/ui/Button.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { exactFollowers, formatFollowers } from '../../lib/followers.js';
import { connectionWarning } from './homeData.js';

/** A section title in the home screen's own style (plain words, no card around it). */
export function HomeHeading({ id, title }) {
  return (
    <h2
      id={id}
      className="mb-3 text-base font-semibold tracking-tight text-slate-900 dark:text-white"
    >
      {title}
    </h2>
  );
}

const GRID = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3';

function PageCard({ account, to }) {
  const warning = connectionWarning(account);
  const instagram = account.platform === SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT;
  return (
    <li className="min-w-0">
      <Link
        to={to}
        data-testid="home-page-card"
        className="surface surface-hover group flex h-full items-center gap-4 p-4"
      >
        <AccountPicture account={account} size="lg" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-slate-900 dark:text-white">
            {account.name}
          </span>
          <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400">
            {instagram ? 'Instagram' : 'Facebook Page'}
          </span>
          <span
            className="mt-1 block text-sm text-slate-700 dark:text-slate-300"
            title={exactFollowers(account.followersCount)}
          >
            <span className="font-semibold text-slate-900 tabular-nums dark:text-white">
              {formatFollowers(account.followersCount)}
            </span>{' '}
            followers
          </span>
          {warning && (
            <span
              className="mt-1.5 flex items-start gap-1 text-xs font-medium text-amber-700 dark:text-amber-300"
              title={warning.message ?? undefined}
            >
              <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {warning.label}
            </span>
          )}
        </span>
        <ArrowRight
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-slate-300 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-slate-500 dark:text-slate-600"
        />
      </Link>
    </li>
  );
}

function PagesSkeleton() {
  return (
    <ul className={GRID} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className="surface flex items-center gap-4 p-4">
          <Skeleton className="h-14 w-14 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-3/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * One card per Page or Instagram account the member may use (the API leaves out the others),
 * each opening that Page's dashboard, then the combined followers of them all.
 */
export function YourPages({ base, accounts, summary, canManage }) {
  const items = accounts.data ?? [];
  const connectLink = (
    <ButtonLink to={`${base}/accounts`} variant="secondary" size="sm">
      <Plug className="h-4 w-4" aria-hidden="true" /> Connect a Page
    </ButtonLink>
  );

  let body;
  if (accounts.error) {
    body = (
      <Card>
        <ErrorState
          title="Couldn’t load your Pages"
          error={accounts.error}
          onRetry={accounts.refetch}
        />
      </Card>
    );
  } else if (accounts.isPending) {
    body = <PagesSkeleton />;
  } else if (items.length === 0) {
    body = (
      <Card>
        <EmptyState
          icon={Plug}
          title="No Pages yet"
          description={
            canManage
              ? 'Connect your Facebook Pages to post to them from here.'
              : 'Ask an admin to connect a Page or give you access to one.'
          }
          action={canManage ? connectLink : undefined}
          className="py-10"
        />
      </Card>
    );
  } else {
    body = (
      <ul className={GRID}>
        {items.map((account) => (
          <PageCard key={account.id} account={account} to={`${base}/p/${account.id}`} />
        ))}
      </ul>
    );
  }

  // Combined followers, only once there is something to add up.
  const showTotals = summary.error || summary.isPending || summary.data?.accounts?.total > 0;

  return (
    <section aria-labelledby="home-pages">
      <HomeHeading id="home-pages" title="Your Pages" />
      {body}
      {showTotals && (
        <div className="mt-3">
          {summary.error ? (
            <Card>
              <ErrorState
                title="Couldn’t load combined followers"
                error={summary.error}
                onRetry={summary.refetch}
              />
            </Card>
          ) : (
            <FollowersCard
              followers={summary.data?.followers}
              accounts={summary.data?.accounts}
              loading={summary.isPending}
            />
          )}
        </div>
      )}
    </section>
  );
}
