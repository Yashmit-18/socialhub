import { Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { cn } from '../../lib/utils.js';
import { AiKeyDialog } from './AiKeyDialog.jsx';
import { AiRemoveKeyDialog } from './AiRemoveKeyDialog.jsx';
import {
  AI_TEXT,
  defaultModelLine,
  exactTime,
  keyEndingLine,
  lastTestLine,
  modelsFailedText,
  providerStatusLabel,
  providerStatusTone,
  readOnlyLine,
  requestErrorMessage,
  savedLine,
  storedUnusedLine,
  testFailedText,
  testFailureTone,
  testPassedText,
  testRefusedText,
  unlistedModelLabel,
} from './labels.js';
import { useAiModels, useTestAiProvider, useUpdateAiProvider } from './useAi.js';

/**
 * True when the person asked for the model list and there is none to choose from because
 * reading it failed. A list that was read stays in use when a later read of it fails, so a
 * failed re-read does not take the select away.
 */
const modelListFailed = (asked, models) => asked && !models.data && Boolean(models.error);

/**
 * The model that AI features use with this key.
 *
 * Reading the list of models makes the server call the provider with the saved key, so it
 * waits for the person to ask: until "Choose model" is pressed (`asked`) the stored choice is
 * shown as text and nothing is requested. `models` is that list (useAiModels). It can fail on
 * its own (the key was revoked at the provider, the provider is down): then the reason is
 * shown with a retry. A choice is saved at once.
 */
function DefaultModelField({ provider, models, asked, onAsk, nameId, onChange }) {
  const { workspace } = useWorkspace();
  const update = useUpdateAiProvider(workspace.id);
  const selectRef = useRef(null);
  const retryRef = useRef(null);
  const view = !asked ? 'text' : models.data ? 'list' : models.error ? 'failed' : 'loading';

  // "Choose model" disappears when it is pressed, and with it the keyboard focus. Hand the
  // focus to what took its place once that can be used, unless the person has moved on.
  useEffect(() => {
    if (view !== 'list' && view !== 'failed') return;
    if (document.activeElement && document.activeElement !== document.body) return;
    (selectRef.current ?? retryRef.current)?.focus();
  }, [view]);

  if (view === 'text') {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="text-sm text-slate-700 dark:text-slate-300">
          {defaultModelLine(provider.defaultModel)}
        </p>
        <Button variant="secondary" size="sm" aria-describedby={nameId} onClick={onAsk}>
          {AI_TEXT.chooseModel}
        </Button>
      </div>
    );
  }
  if (view === 'loading') {
    // Its own element (the key), so the real select below never starts out as this one.
    return (
      <Select
        key="loading"
        label={AI_TEXT.modelLabel}
        className="sm:max-w-sm"
        aria-describedby={nameId}
        disabled
      >
        <option>{AI_TEXT.modelsLoading}</option>
      </Select>
    );
  }
  if (view === 'failed') {
    return (
      <Callout
        tone="danger"
        size="sm"
        action={
          <Button
            ref={retryRef}
            variant="ghost"
            size="sm"
            loading={models.isFetching}
            aria-describedby={nameId}
            onClick={() => models.refetch()}
          >
            {AI_TEXT.retry}
          </Button>
        }
      >
        {modelsFailedText(models.error)}
      </Callout>
    );
  }

  const ids = models.data.items.map((model) => model.id);
  if (ids.length === 0) return <p className="text-sm text-muted">{AI_TEXT.modelsEmpty}</p>;

  const saved = provider.defaultModel ?? '';
  // While a change is on its way the select shows what was asked for, afterwards what the
  // server says: after a refusal it is back on the stored model, with the reason under it.
  const value = update.isPending ? (update.variables.defaultModel ?? '') : saved;

  return (
    <Select
      ref={selectRef}
      label={AI_TEXT.modelLabel}
      hint={AI_TEXT.modelHint}
      error={update.error ? requestErrorMessage(update.error) : undefined}
      className="sm:max-w-sm"
      aria-describedby={nameId}
      aria-busy={update.isPending || undefined}
      value={value}
      onChange={(event) => {
        onChange?.();
        update.mutate({ slug: provider.slug, defaultModel: event.target.value || null });
      }}
    >
      <option value="">{AI_TEXT.noDefaultModel}</option>
      {/* A stored default that the provider no longer lists stays selectable, named as what
          it is, so the select always says what is stored. */}
      {saved && !ids.includes(saved) && <option value={saved}>{unlistedModelLabel(saved)}</option>}
      {ids.map((id) => (
        <option key={id} value={id}>
          {id}
        </option>
      ))}
    </Select>
  );
}

/** Switches the provider off or on for AI features without touching its key. Saved at once. */
function AvailabilityToggle({ provider, nameId }) {
  const { workspace } = useWorkspace();
  const update = useUpdateAiProvider(workspace.id);
  const errorId = useId();
  const checked = update.isPending ? update.variables.enabled : provider.enabled;

  return (
    <div>
      <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 checkbox"
          checked={Boolean(checked)}
          aria-busy={update.isPending || undefined}
          aria-describedby={update.error ? `${nameId} ${errorId}` : nameId}
          onChange={(event) =>
            update.mutate({ slug: provider.slug, enabled: event.target.checked })
          }
        />
        <span>{AI_TEXT.available}</span>
      </label>
      {update.error && (
        <p
          id={errorId}
          role="alert"
          className="mt-1.5 pl-6.5 text-xs font-medium text-rose-600 dark:text-rose-400"
        >
          {requestErrorMessage(update.error)}
        </p>
      )}
    </div>
  );
}

/**
 * What the connection test started from this row said. Progress and a passed test share one
 * polite live region; a failed test or a refused request is an alert. The server's message is
 * shown as it is: it names the provider and never contains the key.
 */
function TestOutcome({ name, test }) {
  const result = test.data?.test;
  const passed = !test.isPending && !test.error && result?.ok === true;
  const failed = !test.isPending && !test.error && result?.ok === false;

  return (
    <>
      {(test.isPending || passed) && (
        <p
          role="status"
          className={cn(
            'mt-3 text-xs',
            test.isPending
              ? 'text-muted'
              : result.simulated
                ? 'font-medium text-violet-700 dark:text-violet-300'
                : 'font-medium text-emerald-700 dark:text-emerald-300',
          )}
        >
          {test.isPending ? AI_TEXT.testRunning : testPassedText(name, result)}
        </p>
      )}
      {failed && (
        <Callout tone={testFailureTone(result.kind)} size="sm" role="alert" className="mt-3">
          {testFailedText(result)}
        </Callout>
      )}
      {test.error && !test.isPending && (
        <Callout tone="danger" size="sm" role="alert" className="mt-3">
          {testRefusedText(test.error)}
        </Callout>
      )}
    </>
  );
}

/** A saved key: what is known about it, its default model, and what can be done with it. */
function SavedKey({ provider, nameId, onReplace, onRemove }) {
  const { workspace } = useWorkspace();
  // Whether the person asked for the model list. It starts again with every key (see the key
  // on this component), so a list is only ever read for the key the person asked about.
  const [asked, setAsked] = useState(false);
  const models = useAiModels(workspace.id, provider.slug, {
    enabled: asked,
    keyId: provider.keySetAt ?? null,
  });
  const test = useTestAiProvider(workspace.id);
  const needsModelId = useId();
  // The test runs on the default model, so normally there is nothing to test until one is
  // chosen. When the model list cannot be read there is nothing to choose from, and the test
  // is how the reason is found and recorded: it starts by asking the provider for that list.
  const canTest = Boolean(provider.defaultModel) || modelListFailed(asked, models);

  return (
    <>
      <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
        {keyEndingLine(provider.keyLast4)}
      </p>
      <p className="mt-0.5 text-xs text-muted" title={exactTime(provider.keySetAt) ?? undefined}>
        {savedLine(provider)}
      </p>
      {provider.lastTest && (
        <p
          className="mt-0.5 text-xs break-words text-muted"
          title={exactTime(provider.lastTest.at) ?? undefined}
        >
          {lastTestLine(provider.lastTest)}
        </p>
      )}

      <div className="mt-4 space-y-3">
        {/* Choosing another model makes what the last test said about the old one out of date. */}
        <DefaultModelField
          provider={provider}
          models={models}
          asked={asked}
          onAsk={() => setAsked(true)}
          nameId={nameId}
          onChange={test.reset}
        />
        <AvailabilityToggle provider={provider} nameId={nameId} />
      </div>

      {/* The buttons repeat for each provider: their description names the one they act on. */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          loading={test.isPending}
          disabled={!canTest}
          aria-describedby={canTest ? nameId : `${nameId} ${needsModelId}`}
          onClick={() => test.mutate({ slug: provider.slug })}
        >
          {AI_TEXT.testConnection}
        </Button>
        <Button variant="secondary" size="sm" aria-describedby={nameId} onClick={onReplace}>
          {AI_TEXT.replaceKey}
        </Button>
        <Button variant="danger-outline" size="sm" aria-describedby={nameId} onClick={onRemove}>
          {AI_TEXT.remove}
        </Button>
      </div>
      {/* Why the button is off, as text: a tooltip does not reach touch or keyboard users. */}
      {!canTest && (
        <p id={needsModelId} className="mt-2 text-xs text-muted">
          {AI_TEXT.testNeedsModel}
        </p>
      )}
      <TestOutcome name={provider.name} test={test} />
    </>
  );
}

/** An owner's or admin's row while AI is switched on: add a key, or work with the saved one. */
function ManagedProvider({ provider, simulated }) {
  const nameId = useId();
  const [dialog, setDialog] = useState(null);

  return (
    <li className="py-4 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <h3 id={nameId} className="text-sm font-semibold text-slate-900 dark:text-white">
          {provider.name}
        </h3>
        {provider.configured && (
          <Badge tone={providerStatusTone(provider.status, { simulated })} dot>
            {providerStatusLabel(provider.status, { simulated })}
          </Badge>
        )}
      </div>
      {provider.configured ? (
        // Keyed by when the key was saved: a replaced key starts as a new one, without the old
        // key's test result, its model list or a half-finished change.
        <SavedKey
          key={provider.keySetAt}
          provider={provider}
          nameId={nameId}
          onReplace={() => setDialog('key')}
          onRemove={() => setDialog('remove')}
        />
      ) : (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-sm text-muted">{AI_TEXT.noKey}</p>
          <Button
            variant="tonal"
            size="sm"
            aria-describedby={nameId}
            onClick={() => setDialog('key')}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {AI_TEXT.addKey}
          </Button>
        </div>
      )}
      {dialog === 'key' && <AiKeyDialog provider={provider} onClose={() => setDialog(null)} />}
      {dialog === 'remove' && (
        <AiRemoveKeyDialog provider={provider} onClose={() => setDialog(null)} />
      )}
    </li>
  );
}

/** A key that is saved while AI is switched off on the server: it can only be removed. */
function StoredKey({ provider }) {
  const lineId = useId();
  const [removing, setRemoving] = useState(false);

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 last:pb-0">
      <p id={lineId} className="text-sm text-slate-700 dark:text-slate-300">
        {storedUnusedLine(provider.name)}
      </p>
      <Button
        variant="danger-outline"
        size="sm"
        aria-describedby={lineId}
        onClick={() => setRemoving(true)}
      >
        {AI_TEXT.remove}
      </Button>
      {removing && <AiRemoveKeyDialog provider={provider} onClose={() => setRemoving(false)} />}
    </li>
  );
}

/**
 * One provider in the AI providers card, as a list item.
 *  - `manage`: an owner or admin while AI is switched on. `provider` is an entry of
 *    GET /ai/providers.
 *  - `stored`: an owner or admin while AI is switched off on the server. A saved key is not
 *    used and can only be removed. `provider` is an entry of GET /ai/status.
 *  - `readOnly`: a member who may use AI but not manage it. One line and no control;
 *    `provider` is an entry of GET /ai/status, which holds no key detail.
 * `simulated` is the server's AI mode: while it simulates, a test outcome is named as
 * simulated (the API never reports a real test's outcome in that mode, nor a simulated one
 * outside it).
 */
export function AiProviderRow({ provider, variant = 'readOnly', simulated = false }) {
  if (variant === 'manage') return <ManagedProvider provider={provider} simulated={simulated} />;
  if (variant === 'stored') return <StoredKey provider={provider} />;
  return <li>{readOnlyLine(provider, { simulated })}</li>;
}
