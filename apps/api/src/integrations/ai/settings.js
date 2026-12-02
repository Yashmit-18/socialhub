import { AI_MODES } from '@socialhub/shared';
import { config } from '../../config/env.js';

/**
 * AI settings (config.ai), read through here so tests can change them.
 *
 * AI_MODE is the server operator's switch and it is off by default:
 *   DISABLED   every AI route answers 503 AI_DISABLED and no AI provider is contacted;
 *   SIMULATED  a built-in fake provider answers, labelled as simulated (development only:
 *              the configuration refuses it in production);
 *   LIVE       workspaces can save their own provider keys, and those providers are called.
 * No provider key is ever part of these settings: keys belong to workspaces and are stored
 * encrypted. The override is refused outside NODE_ENV=test.
 */
let override;

export function aiSettings() {
  return override ?? config.ai;
}

/** Pass a partial object (e.g. `{ mode: 'LIVE' }`); pass nothing to reset. */
export function setAiSettingsForTests(partial) {
  if (!config.isTest) throw new Error('AI settings can only be overridden in tests');
  override = partial ? { ...config.ai, ...partial } : undefined;
}

export const isAiEnabled = () => aiSettings().mode !== AI_MODES.DISABLED;

/** True when answers come from the built-in fake provider, so nothing may be shown as real. */
export const isAiSimulated = () => aiSettings().mode === AI_MODES.SIMULATED;
