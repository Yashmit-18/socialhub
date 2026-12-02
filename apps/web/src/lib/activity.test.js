import { KeyRound, Settings, Trash2 } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { describeActivity } from './activity.js';
import { slugPreview, timeAgo } from './utils.js';

describe('describeActivity', () => {
  it('renders role changes with labels', () => {
    const d = describeActivity({
      action: 'member.role_changed',
      actorName: 'Olivia',
      target: { label: 'Eddie' },
      metadata: { from: 'EDITOR', to: 'ADMIN' },
    });
    expect(`${d.actor} ${d.text}`).toBe("Olivia changed Eddie's role from Editor to Admin");
  });

  it('summarises account access changes', () => {
    const selected = describeActivity({
      action: 'member.account_access_updated',
      actorName: 'A',
      target: { label: 'B' },
      metadata: { mode: 'SELECTED', accountCount: 1 },
    });
    const all = describeActivity({
      action: 'member.account_access_updated',
      actorName: 'A',
      target: { label: 'B' },
      metadata: { mode: 'ALL', accountCount: 0 },
    });
    expect(selected.text).toBe("set B's account access to 1 selected account");
    expect(all.text).toBe("set B's account access to all accounts");
  });

  it('lists changed workspace fields', () => {
    const d = describeActivity({
      action: 'workspace.updated',
      actorName: 'A',
      metadata: { after: { name: 'X', timezone: 'UTC' } },
    });
    expect(d.text).toBe('updated the workspace name, time zone');
  });

  it('explains a post SocialHub did not send because its author lost permission', () => {
    const d = describeActivity({
      action: 'publish_destination.blocked',
      target: { type: 'publish_job', label: 'Acme Store' },
      metadata: { reason: 'NO_ACCOUNT_ACCESS', simulated: true },
    });
    expect(d.actor).toBe('SocialHub');
    expect(d.tone).toBe('danger');
    expect(d.text).toBe(
      'did not send a simulated post to Acme Store: the person who scheduled it may no longer use this account',
    );
  });

  it('says so when the author of a post has been suspended', () => {
    const d = describeActivity({
      action: 'publish_destination.blocked',
      target: { type: 'publish_job', label: 'Acme Store' },
      metadata: { reason: 'AUTHOR_SUSPENDED', simulated: false },
    });
    expect(`${d.actor} ${d.text}`).toBe(
      'SocialHub did not send a post to Acme Store: the account of the person who scheduled it is suspended',
    );
  });

  it('falls back gracefully for unknown actions', () => {
    expect(describeActivity({ action: 'future.thing' }).text).toBe('future.thing');
  });

  it('describes AI provider key and default-model changes without showing a key', () => {
    const say = (action, metadata, label = 'Anthropic') =>
      describeActivity({
        action,
        actorName: 'Olivia',
        target: { type: 'ai_provider', id: 'c1', label },
        metadata,
      });

    const saved = say('ai_provider.key_saved', { provider: 'ANTHROPIC' });
    expect(`${saved.actor} ${saved.text}`).toBe('Olivia saved an API key for Anthropic');
    expect(saved).toMatchObject({ icon: KeyRound, tone: 'brand' });
    expect(say('ai_provider.key_replaced', { provider: 'OPENAI' }, 'OpenAI')).toMatchObject({
      icon: KeyRound,
      tone: 'neutral',
      text: 'replaced the API key for OpenAI',
    });
    expect(say('ai_provider.key_removed', { provider: 'GEMINI' }, 'Google Gemini')).toMatchObject({
      icon: Trash2,
      tone: 'danger',
      text: 'removed the API key for Google Gemini',
    });

    const model = (from, to) =>
      say('ai_provider.default_model_changed', { provider: 'ANTHROPIC', from, to });
    expect(model(null, 'test-model-a')).toMatchObject({
      icon: Settings,
      tone: 'neutral',
      text: 'set the default Anthropic model to test-model-a',
    });
    expect(model('test-model-a', null).text).toBe('cleared the default Anthropic model');
    const switched = (enabled) =>
      say('ai_provider.enabled_changed', { provider: 'OPENAI', enabled }, 'OpenAI');
    expect(switched(false)).toMatchObject({
      icon: Settings,
      tone: 'neutral',
      text: 'switched OpenAI off for AI features',
    });
    expect(switched(true).text).toBe('switched OpenAI on for AI features');

    // The provider is named by its own name, else as the entry was labelled, else in general.
    expect(say('ai_provider.key_saved', {}, 'Some provider').text).toBe(
      'saved an API key for Some provider',
    );
    expect(describeActivity({ action: 'ai_provider.key_saved' }).text).toBe(
      'saved an API key for an AI provider',
    );

    // Nothing of a key is printed, not even if an entry carried it.
    const actions = [
      'ai_provider.key_saved',
      'ai_provider.key_replaced',
      'ai_provider.key_removed',
      'ai_provider.default_model_changed',
      'ai_provider.enabled_changed',
    ];
    for (const action of actions) {
      const { text } = say(action, {
        provider: 'ANTHROPIC',
        apiKey: 'sk-ant-test-SECRET-0123456789',
        keyLast4: '6789',
      });
      expect(text).not.toMatch(/SECRET|6789/);
      // Each action has its own words: none falls through to the raw action name.
      expect(text).not.toContain('ai_provider.');
    }
  });
});

describe('utils', () => {
  it('formats relative times', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(timeAgo('2026-01-01T11:59:50Z', now)).toBe('just now');
    expect(timeAgo('2026-01-01T09:00:00Z', now)).toBe('3 hours ago');
    expect(timeAgo('2026-01-08T12:00:00Z', now)).toBe('next week');
  });

  it('previews slugs like the API', () => {
    expect(slugPreview('  Café Société  ')).toBe('cafe-societe');
  });
});
