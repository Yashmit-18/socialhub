import { AI_MODES, PERMISSIONS } from '@socialhub/shared';
import { Sparkles } from 'lucide-react';
import { useId } from 'react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { Skeleton } from '../../components/ui/Feedback.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { AiProviderRow } from './AiProviderRow.jsx';
import { AiUsageSummary } from './AiUsageSummary.jsx';
import { AI_TEXT } from './labels.js';
import { useAiProviders, useAiStatus } from './useAi.js';

/** The server's AI mode in the card header. A mode this version does not know gets no badge. */
const MODE_BADGES = new Map([
  [AI_MODES.DISABLED, { tone: 'neutral', text: AI_TEXT.badgeOff }],
  [AI_MODES.SIMULATED, { tone: 'violet', text: AI_TEXT.badgeSimulated }],
  [AI_MODES.LIVE, { tone: 'success', dot: true, text: AI_TEXT.badgeOn }],
]);

const ROWS =
  'divide-y divide-slate-100 border-t border-slate-100 dark:divide-white/5 dark:border-white/5';

/**
 * Settings card: the API keys this workspace uses for AI features (Anthropic, OpenAI, Google
 * Gemini). Each provider bills the owner of its key. This version saves keys, reads a
 * provider's model list when someone chooses a model, tests the connection and counts usage.
 * Writing help (composer, group versions) uses the key when someone presses its button.
 *
 * What a member sees follows what the API lets them do:
 *  - owners and admins add, test, replace, switch off and remove keys, and see the usage;
 *  - editors see which providers have a key, with no key detail;
 *  - viewers see only who manages this.
 * While AI is switched off on the server (AI_MODE), the card says so and offers no key form;
 * an owner or admin can still remove a key that is stored. In simulation everything works as
 * it does live, labelled as made up.
 */
export function AiProvidersSettings() {
  const { workspace, can } = useWorkspace();
  const titleId = useId();
  const manages = can(PERMISSIONS.AI_PROVIDERS_MANAGE);
  const status = useAiStatus(workspace.id);
  const mode = status.data?.mode;
  const off = mode === AI_MODES.DISABLED;
  // The list for owners and admins holds key details and answers 503 while AI is off.
  const listsProviders = manages && Boolean(status.data) && !off;
  const providers = useAiProviders(workspace.id, { enabled: listsProviders });

  const loading = status.isPending || (listsProviders && providers.isPending);
  const failed = Boolean(status.error || (listsProviders && providers.error));
  const retry = () => {
    status.refetch();
    if (listsProviders) providers.refetch();
  };
  const badge = !loading && !failed ? MODE_BADGES.get(mode) : null;

  // The website can be newer than the API it talks to. An API that does not know AI answers
  // 404: there is nothing to show and nothing a retry would change, so the card stays away.
  if (status.error?.status === 404) return null;

  let body;
  if (loading) {
    body = (
      <div role="status" className="space-y-2.5">
        <span className="sr-only">{AI_TEXT.loading}</span>
        <Skeleton className="h-4 w-full max-w-xl" />
        <Skeleton className="h-4 w-2/3 max-w-md" />
        <Skeleton className="h-9 w-56" />
      </div>
    );
  } else if (failed) {
    body = (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-muted">{AI_TEXT.loadFailed}</p>
        <Button variant="secondary" size="sm" onClick={retry}>
          {AI_TEXT.retry}
        </Button>
      </div>
    );
  } else if (off) {
    // Nothing is offered that would need AI. Removing a stored key contacts nobody and only
    // makes things safer, so the API allows it in this mode too.
    const stored = manages ? (status.data.providers ?? []).filter((p) => p.configured) : [];
    body = (
      <>
        <Callout
          tone="warning"
          as="section"
          aria-label={AI_TEXT.disabledTitle}
          title={AI_TEXT.disabledTitle}
        >
          {AI_TEXT.disabledBody}
        </Callout>
        {stored.length > 0 && (
          <ul className={ROWS}>
            {stored.map((provider) => (
              <AiProviderRow key={provider.provider} provider={provider} variant="stored" />
            ))}
          </ul>
        )}
        {!manages && <p className="text-sm text-muted">{AI_TEXT.managersOnly}</p>}
      </>
    );
  } else {
    // For a member who may not use AI (a viewer) the API lists no providers at all.
    const visible = manages ? providers.data : status.data.providers;
    // The mode decides how a test outcome is named: the API reports only simulated tests
    // while it simulates, and never one outside simulation.
    const simulated = status.data.simulated === true;
    body = (
      <>
        {mode === AI_MODES.SIMULATED && (
          <Callout tone="violet" role="note" title={AI_TEXT.simulationTitle}>
            {AI_TEXT.simulationBody}
          </Callout>
        )}
        <p className="text-sm text-slate-700 dark:text-slate-300">{AI_TEXT.scope}</p>
        {manages ? (
          <ul className={ROWS}>
            {visible.map((provider) => (
              <AiProviderRow
                key={provider.provider}
                provider={provider}
                variant="manage"
                simulated={simulated}
              />
            ))}
          </ul>
        ) : (
          <>
            {visible && (
              <ul className="space-y-1 text-sm text-slate-700 dark:text-slate-300">
                {visible.map((provider) => (
                  <AiProviderRow
                    key={provider.provider}
                    provider={provider}
                    variant="readOnly"
                    simulated={simulated}
                  />
                ))}
              </ul>
            )}
            <p className="text-sm text-muted">{AI_TEXT.managersOnly}</p>
          </>
        )}
        {can(PERMISSIONS.AI_USAGE_READ) && (
          <div className="border-t border-slate-100 pt-4 dark:border-white/5">
            <AiUsageSummary />
          </div>
        )}
      </>
    );
  }

  return (
    <Card aria-labelledby={titleId}>
      <CardHeader
        icon={Sparkles}
        title={AI_TEXT.title}
        titleId={titleId}
        description={AI_TEXT.description}
        action={
          badge ? (
            <Badge tone={badge.tone} dot={badge.dot}>
              {badge.text}
            </Badge>
          ) : null
        }
      />
      <CardBody className="space-y-4">{body}</CardBody>
    </Card>
  );
}
