import { describe, expect, it } from 'vitest';
import { fbPage, igAccount } from '../test/fixtures.js';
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
import { canBeReel, onlyVideos, reelChosen, videoReelIssues } from './reel.js';
import {
  fromContentPackage,
  fromLocalDraft,
  toContentPackageInput,
  toLocalDraft,
} from './serialize.js';
import { validateComposer } from './validation.js';

const [FB_PAGE, IG_ACCOUNT] = normalizeAccounts([fbPage(), igAccount()]);

const file = (id, kind, patch = {}) => ({
  ...createMediaItem({
    id,
    kind,
    fileName: `${id}.${kind === MEDIA_KINDS.VIDEO ? 'mp4' : 'jpg'}`,
    mimeType: kind === MEDIA_KINDS.VIDEO ? 'video/mp4' : 'image/jpeg',
    sizeBytes: 2_000_000,
  }),
  width: 1080,
  height: kind === MEDIA_KINDS.VIDEO ? 1920 : 1080,
  durationSec: kind === MEDIA_KINDS.VIDEO ? 20 : null,
  inspection: INSPECTION_STATUS.DONE,
  upload: {
    status: UPLOAD_STATUS.UPLOADED,
    progress: 1,
    mediaId: `med_${id}`,
    error: null,
  },
  ...patch,
});
const video = (id, patch) => file(id, MEDIA_KINDS.VIDEO, patch);
const photo = (id, patch) => file(id, MEDIA_KINDS.IMAGE, patch);
const composer = (patch = {}) => ({ ...createInitialComposerState(), ...patch });

describe('when a post can be a Reel', () => {
  it('needs files that are all videos, and a Facebook Page among the accounts', () => {
    expect(onlyVideos([])).toBe(false);
    expect(onlyVideos([video('v1'), video('v2')])).toBe(true);
    expect(onlyVideos([video('v1'), photo('p1')])).toBe(false);

    const videos = composer({ media: [video('v1')] });
    expect(canBeReel(videos, [FB_PAGE])).toBe(true);
    expect(canBeReel(videos, [IG_ACCOUNT])).toBe(false);
    expect(canBeReel(videos, [])).toBe(false);
    expect(canBeReel(composer({ media: [video('v1'), photo('p1')] }), [FB_PAGE])).toBe(false);
  });

  it('counts the choice only while every file is a video', () => {
    expect(reelChosen(composer({ facebookReel: true, media: [video('v1')] }))).toBe(true);
    expect(reelChosen(composer({ facebookReel: true, media: [video('v1'), photo('p1')] }))).toBe(
      false,
    );
    expect(reelChosen(composer({ facebookReel: true, media: [] }))).toBe(false);
    expect(reelChosen(composer({ facebookReel: false, media: [video('v1')] }))).toBe(false);
  });

  it("checks a video's shape and length once the browser has read them", () => {
    expect(videoReelIssues(video('v1'))).toEqual([]);
    expect(videoReelIssues(video('v1', { width: 1920, height: 1080 }))[0]).toMatch(
      /1920×1080.*9:16.*choose Tall 9:16/,
    );
    expect(videoReelIssues(video('v1', { width: 360, height: 640 }))[0]).toMatch(
      /at least 540×960/,
    );
    expect(videoReelIssues(video('v1', { durationSec: 2 }))[0]).toMatch(/shorter than 3 seconds/);
    expect(videoReelIssues(video('v1', { durationSec: 120 }))[0]).toMatch(/longer than 90 seconds/);
    // Not read yet, or a photo: nothing to say.
    expect(
      videoReelIssues(
        video('v1', { width: 10, height: 10, inspection: INSPECTION_STATUS.PENDING }),
      ),
    ).toEqual([]);
    expect(videoReelIssues(photo('p1'))).toEqual([]);
  });
});

describe('the composer choice', () => {
  it('starts off, is set and cleared, and counts as an edit', () => {
    const start = composer();
    expect(start.facebookReel).toBe(false);
    const on = composerReducer(start, composerActions.setFacebookReel(true));
    expect(on.facebookReel).toBe(true);
    expect(on.revision).toBe(start.revision + 1);
    expect(composerReducer(on, composerActions.setFacebookReel(true))).toBe(on);
    expect(composerReducer(on, composerActions.setFacebookReel(false)).facebookReel).toBe(false);
    // Only a real true turns it on.
    expect(composerReducer(start, composerActions.setFacebookReel('yes'))).toBe(start);
  });

  it('is loaded with a draft, and only as true or false', () => {
    const loaded = composerReducer(composer(), composerActions.load({ facebookReel: true }));
    expect(loaded.facebookReel).toBe(true);
    const odd = composerReducer(composer(), composerActions.load({ facebookReel: 'true' }));
    expect(odd.facebookReel).toBe(false);
  });
});

describe('saving the choice', () => {
  it('is sent to the server while the post is videos only', () => {
    const reel = composer({ facebookReel: true, media: [video('v1')] });
    expect(toContentPackageInput(reel).input.facebookReel).toBe(true);
    const mixed = composer({ facebookReel: true, media: [video('v1'), photo('p1')] });
    expect(toContentPackageInput(mixed).input.facebookReel).toBe(false);
    expect(toContentPackageInput(composer()).input.facebookReel).toBe(false);
  });

  it('comes back from a team draft', () => {
    const pkg = {
      caption: 'Tour',
      facebookReel: true,
      media: [
        {
          mediaId: 'med_v1',
          altText: '',
          media: { id: 'med_v1', kind: 'VIDEO', fileName: 'tour.mp4', mimeType: 'video/mp4' },
        },
      ],
      targetAccountIds: [FB_PAGE.id],
    };
    expect(fromContentPackage(pkg).facebookReel).toBe(true);
    expect(fromContentPackage({ ...pkg, facebookReel: undefined }).facebookReel).toBe(false);
  });

  it('is kept in a device draft', () => {
    const state = composer({ facebookReel: true, media: [video('v1')] });
    const saved = JSON.parse(JSON.stringify(toLocalDraft(state)));
    expect(saved.facebookReel).toBe(true);
    expect(fromLocalDraft(saved).state.facebookReel).toBe(true);
    expect(fromLocalDraft({}).state.facebookReel).toBe(false);
  });
});

describe('checks before publishing', () => {
  const reelChecks = (result) => result.issues.filter((issue) => issue.id.includes(':reel:'));

  it('reports a wide video as an error for the Facebook Page only', () => {
    const wide = video('v1', { width: 1920, height: 1080 });
    const result = validateComposer(
      composer({
        facebookReel: true,
        media: [wide],
        selectedAccountIds: [FB_PAGE.id, IG_ACCOUNT.id],
      }),
      [FB_PAGE, IG_ACCOUNT],
    );
    const [issue] = reelChecks(result);
    expect(issue).toMatchObject({
      severity: 'error',
      platform: 'FACEBOOK_PAGE',
      mediaId: 'v1',
    });
    expect(issue.message).toMatch(/^v1\.mp4 \(Facebook Reel\): The video is 1920×1080/);
    expect(reelChecks(result)).toHaveLength(1);
  });

  it('says nothing about Reels without the choice, or for Instagram alone', () => {
    const wide = video('v1', { width: 1920, height: 1080 });
    const off = validateComposer(composer({ media: [wide], selectedAccountIds: [FB_PAGE.id] }), [
      FB_PAGE,
      IG_ACCOUNT,
    ]);
    expect(reelChecks(off)).toEqual([]);
    const instagramOnly = validateComposer(
      composer({ facebookReel: true, media: [wide], selectedAccountIds: [IG_ACCOUNT.id] }),
      [FB_PAGE, IG_ACCOUNT],
    );
    expect(reelChecks(instagramOnly)).toEqual([]);
  });

  it('says each of several videos becomes its own Reel', () => {
    const result = validateComposer(
      composer({
        facebookReel: true,
        media: [video('v1'), video('v2')],
        selectedAccountIds: [FB_PAGE.id],
      }),
      [FB_PAGE],
    );
    const info = result.issues.find((issue) => issue.id === 'FACEBOOK_PAGE:video-posts');
    expect(info.message).toMatch(/each of the 2 videos is published as its own Reel/);
  });
});
