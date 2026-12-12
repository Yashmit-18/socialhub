import { describe, expect, it } from 'vitest';
import { normalizeAccounts } from './accounts.js';
import {
  INSPECTION_STATUS,
  MEDIA_KINDS,
  UPLOAD_STATUS,
  composerActions,
  composerReducer,
  createInitialComposerState,
  createMediaItem,
} from './composerState.js';
import {
  fromContentPackage,
  fromLocalDraft,
  toContentPackageInput,
  toLocalDraft,
} from './serialize.js';
import {
  canBeStory,
  oneFile,
  storyChosen,
  storyFileProblems,
  storyProblems,
  storyWhere,
} from './story.js';
import { validateComposer } from './validation.js';
import { fbPage, igAccount } from '../test/fixtures.js';

const [FB_PAGE, IG_ACCOUNT] = normalizeAccounts([fbPage(), igAccount()]);

const file = (id, kind, patch = {}) => ({
  ...createMediaItem({
    id,
    kind,
    fileName: `${id}.${kind === MEDIA_KINDS.VIDEO ? 'mp4' : 'jpg'}`,
    mimeType: kind === MEDIA_KINDS.VIDEO ? 'video/mp4' : 'image/jpeg',
    sizeBytes: 1000,
  }),
  width: 1080,
  height: 1920,
  durationSec: 15,
  inspection: INSPECTION_STATUS.DONE,
  upload: { status: UPLOAD_STATUS.UPLOADED, progress: 1, mediaId: `media-${id}`, error: null },
  ...patch,
});
const photo = (id, patch) => file(id, MEDIA_KINDS.IMAGE, patch);
const video = (id, patch) => file(id, MEDIA_KINDS.VIDEO, patch);
const composer = (patch) => ({
  ...createInitialComposerState(),
  selectedAccountIds: [FB_PAGE.id, IG_ACCOUNT.id],
  ...patch,
});

describe('what can be a story', () => {
  it('is one photo or one video, going to a Facebook Page or Instagram', () => {
    expect(oneFile([photo('a')])).toBe(true);
    expect(oneFile([video('a')])).toBe(true);
    expect(oneFile([])).toBe(false);
    expect(oneFile([photo('a'), photo('b')])).toBe(false);
    expect(canBeStory(composer({ media: [photo('a')] }), [FB_PAGE])).toBe(true);
    expect(canBeStory(composer({ media: [photo('a')] }), [IG_ACCOUNT])).toBe(true);
    expect(canBeStory(composer({ media: [photo('a')] }), [])).toBe(false);
    expect(canBeStory(composer({ media: [photo('a'), video('b')] }), [FB_PAGE])).toBe(false);
  });

  it('says where it goes', () => {
    expect(storyWhere([FB_PAGE])).toBe('Facebook');
    expect(storyWhere([IG_ACCOUNT])).toBe('Instagram');
    expect(storyWhere([IG_ACCOUNT, FB_PAGE])).toBe('Facebook and Instagram');
  });

  it('only counts the choice while the post has one file', () => {
    expect(storyChosen(composer({ story: true, media: [photo('a')] }))).toBe(true);
    expect(storyChosen(composer({ story: true, media: [photo('a'), photo('b')] }))).toBe(false);
    expect(storyChosen(composer({ story: false, media: [photo('a')] }))).toBe(false);
  });

  it('checks the file against each platform once the browser has read it', () => {
    const wide = video('w', { width: 1920, height: 1080 });
    expect(storyFileProblems(wide, 'FACEBOOK_PAGE')[0]).toMatch(/must be tall, 9:16/);
    expect(storyFileProblems(wide, 'INSTAGRAM_ACCOUNT')).toEqual([]);
    // Not read yet: its size and length are not held against it.
    const reading = { ...wide, inspection: INSPECTION_STATUS.PENDING };
    expect(storyFileProblems(reading, 'FACEBOOK_PAGE')).toEqual([]);
    const png = photo('p', { mimeType: 'image/png' });
    expect(storyProblems(composer({ media: [png] }), [FB_PAGE, IG_ACCOUNT])).toEqual([
      {
        platform: 'INSTAGRAM_ACCOUNT',
        label: 'Instagram',
        message: expect.stringMatching(/An Instagram story takes JPEG/),
      },
    ]);
  });
});

describe('the story choice in the composer state', () => {
  it('is off at first, and a Reel or a story, never both', () => {
    let state = createInitialComposerState();
    expect(state.story).toBe(false);
    state = composerReducer(state, composerActions.setFacebookReel(true));
    state = composerReducer(state, composerActions.setStory(true));
    expect(state).toMatchObject({ story: true, facebookReel: false });
    state = composerReducer(state, composerActions.setFacebookReel(true));
    expect(state).toMatchObject({ story: false, facebookReel: true });
    const same = composerReducer(state, composerActions.setStory(false));
    expect(same).toBe(state);
  });

  it('is kept in device drafts and team drafts, and sent only with one file', () => {
    const state = composer({ story: true, media: [photo('a')] });
    expect(toLocalDraft(state).story).toBe(true);
    expect(fromLocalDraft(toLocalDraft(state)).state.story).toBe(true);
    const { input } = toContentPackageInput(state);
    expect(input.story).toBe(true);
    const two = composer({ story: true, media: [photo('a'), photo('b')] });
    expect(toContentPackageInput(two).input.story).toBe(false);
    expect(fromContentPackage({ ...input, id: 'p1', version: 1 }).story).toBe(true);
  });
});

describe('composer checks for a story', () => {
  const check = (patch, accounts = [FB_PAGE, IG_ACCOUNT]) =>
    validateComposer(composer(patch), accounts);

  it('uses the story rules instead of the post rules: a tall photo is fine on Instagram', () => {
    const tall = photo('tall', { width: 1080, height: 1920 });
    const asPost = check({ media: [tall] });
    expect(asPost.errors.some((e) => /aspect ratio|4:5/.test(e.message))).toBe(true);
    const asStory = check({ story: true, media: [tall] });
    expect(asStory.errors).toEqual([]);
  });

  it('reports a file a story cannot take, per platform', () => {
    const long = video('long', { durationSec: 75 });
    const result = check({ story: true, media: [long] });
    expect(result.errors.map((e) => e.message)).toEqual([
      'long.mp4 (Facebook story): The video is longer than 60 seconds, the maximum for a story.',
      'long.mp4 (Instagram story): The video is longer than 60 seconds, the maximum for a story.',
    ]);
  });

  it('says the text is not posted, and asks for no alt text', () => {
    const result = check({ story: true, caption: 'Lovely villa', media: [photo('a')] });
    expect(result.warnings.map((w) => w.message)).toContain(
      'A story shows only the photo or video: the caption, hashtags and first comment are not posted.',
    );
    expect(result.infos.some((i) => i.id === 'alt-text')).toBe(false);
    const quiet = check({ story: true, media: [photo('a')] });
    expect(quiet.warnings.some((w) => w.id === 'story-text')).toBe(false);
  });
});
