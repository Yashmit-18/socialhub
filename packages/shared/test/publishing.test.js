import { describe, expect, it } from 'vitest';
import {
  ACTIVE_DESTINATION_STATES,
  DESTINATION_STATES,
  DESTINATION_TRANSITIONS,
  PUBLISH_JOB_STATUS,
  canTransitionDestination,
  composeCaption,
  createPublishJobSchema,
  deriveJobStatus,
  emptyDestinationCounts,
  publishIssues,
  publishJobQuerySchema,
  rescheduleJobSchema,
} from '../src/index.js';

const D = DESTINATION_STATES;
const counts = (partial) => ({ ...emptyDestinationCounts(), ...partial });

describe('destination transitions', () => {
  it('defines a rule for every state, and final states allow nothing', () => {
    expect(Object.keys(DESTINATION_TRANSITIONS).sort()).toEqual(Object.values(D).sort());
    expect(DESTINATION_TRANSITIONS[D.PUBLISHED]).toEqual([]);
    expect(DESTINATION_TRANSITIONS[D.CANCELLED]).toEqual([]);
  });

  it('allows only the legal moves', () => {
    expect(canTransitionDestination(D.QUEUED, D.PROCESSING)).toBe(true);
    expect(canTransitionDestination(D.PROCESSING, D.PUBLISHED)).toBe(true);
    expect(canTransitionDestination(D.PROCESSING, D.RETRY_SCHEDULED)).toBe(true);
    expect(canTransitionDestination(D.FAILED, D.QUEUED)).toBe(true);
    // No shortcut to published, no cancelling mid-publish, nothing after a final state.
    expect(canTransitionDestination(D.QUEUED, D.PUBLISHED)).toBe(false);
    expect(canTransitionDestination(D.PROCESSING, D.CANCELLED)).toBe(false);
    expect(canTransitionDestination(D.PUBLISHED, D.QUEUED)).toBe(false);
    expect(canTransitionDestination(D.PUBLISHED, D.PUBLISHED)).toBe(false);
    expect(canTransitionDestination(D.CANCELLED, D.QUEUED)).toBe(false);
    expect(canTransitionDestination('NOPE', D.QUEUED)).toBe(false);
  });

  it('active states are exactly those that are not final or failed', () => {
    expect([...ACTIVE_DESTINATION_STATES].sort()).toEqual(
      [D.SCHEDULED, D.QUEUED, D.PROCESSING, D.RETRY_SCHEDULED].sort(),
    );
  });
});

describe('deriveJobStatus', () => {
  const J = PUBLISH_JOB_STATUS;
  it.each([
    [{ SCHEDULED: 3 }, J.SCHEDULED],
    [{ QUEUED: 3 }, J.QUEUED],
    [{ QUEUED: 1, SCHEDULED: 2 }, J.QUEUED],
    [{ QUEUED: 2, PROCESSING: 1 }, J.PROCESSING],
    [{ RETRY_SCHEDULED: 1 }, J.PROCESSING],
    [{ QUEUED: 1, PUBLISHED: 2 }, J.PROCESSING],
    [{ QUEUED: 1, FAILED: 2 }, J.PROCESSING],
    // A scheduled post with an account cancelled is still a scheduled post.
    [{ SCHEDULED: 2, CANCELLED: 1 }, J.SCHEDULED],
    [{ SCHEDULED: 1, QUEUED: 1, CANCELLED: 1 }, J.PROCESSING],
    [{ SCHEDULED: 1, RETRY_SCHEDULED: 1 }, J.PROCESSING],
    [{ PUBLISHED: 3 }, J.PUBLISHED],
    [{ PUBLISHED: 2, FAILED: 1 }, J.PARTIALLY_PUBLISHED],
    [{ PUBLISHED: 1, CANCELLED: 2 }, J.PARTIALLY_PUBLISHED],
    [{ FAILED: 3 }, J.FAILED],
    [{ FAILED: 1, CANCELLED: 2 }, J.FAILED],
    [{ CANCELLED: 3 }, J.CANCELLED],
  ])('%j → %s', (partial, expected) => {
    expect(deriveJobStatus(counts(partial))).toBe(expected);
  });

  it('one failure never turns published destinations into a failed job', () => {
    expect(deriveJobStatus(counts({ PUBLISHED: 99, FAILED: 1 }))).not.toBe(J.FAILED);
  });
});

describe('request schemas', () => {
  const valid = { contentPackageId: 'a'.repeat(24), idempotencyKey: 'k'.repeat(20) };

  it('accepts a minimal request and applies defaults', () => {
    expect(createPublishJobSchema.parse(valid)).toEqual({
      ...valid,
      republish: false,
      // Not confirmed unless the request says so (a real post then gets refused by the API).
      confirmRealPost: false,
    });
  });

  it('takes the real-post confirmation only as a boolean', () => {
    expect(createPublishJobSchema.parse({ ...valid, confirmRealPost: true }).confirmRealPost).toBe(
      true,
    );
    for (const value of ['true', 1, 'yes', null]) {
      expect(createPublishJobSchema.safeParse({ ...valid, confirmRealPost: value }).success).toBe(
        false,
      );
    }
  });

  it('requires a well-formed idempotency key', () => {
    expect(
      createPublishJobSchema.safeParse({ contentPackageId: valid.contentPackageId }).success,
    ).toBe(false);
    expect(createPublishJobSchema.safeParse({ ...valid, idempotencyKey: 'short' }).success).toBe(
      false,
    );
    expect(
      createPublishJobSchema.safeParse({ ...valid, idempotencyKey: 'has spaces in the key!!' })
        .success,
    ).toBe(false);
  });

  it('rejects unknown fields, duplicate accounts and empty account lists', () => {
    expect(createPublishJobSchema.safeParse({ ...valid, accessToken: 'x' }).success).toBe(false);
    const id = 'b'.repeat(24);
    expect(
      createPublishJobSchema.safeParse({ ...valid, socialAccountIds: [id, id.toUpperCase()] })
        .success,
    ).toBe(false);
    expect(createPublishJobSchema.safeParse({ ...valid, socialAccountIds: [] }).success).toBe(
      false,
    );
    expect(
      createPublishJobSchema.safeParse({ ...valid, socialAccountIds: [{ $ne: null }] }).success,
    ).toBe(false);
  });

  it('accepts only real date-times for scheduling', () => {
    expect(
      createPublishJobSchema.safeParse({ ...valid, scheduledAt: '2027-01-01T10:00:00Z' }).success,
    ).toBe(true);
    expect(createPublishJobSchema.safeParse({ ...valid, scheduledAt: 'tomorrow' }).success).toBe(
      false,
    );
  });

  it('validates list queries', () => {
    expect(publishJobQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(publishJobQuerySchema.safeParse({ status: 'DRAFT' }).success).toBe(false);
    expect(publishJobQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(publishJobQuerySchema.parse({ order: 'scheduled' }).order).toBe('scheduled');
    expect(publishJobQuerySchema.safeParse({ order: 'oldest' }).success).toBe(false);
    // Opaque page links: base64url for the schedule order, an id for the default order.
    expect(publishJobQuerySchema.safeParse({ cursor: 'MTc5NzUuYWJj_-' }).success).toBe(true);
    expect(publishJobQuerySchema.safeParse({ cursor: '{"$gt":""}' }).success).toBe(false);
    expect(publishJobQuerySchema.safeParse({ cursor: 'a'.repeat(101) }).success).toBe(false);
  });

  it('validates a new scheduled time', () => {
    expect(rescheduleJobSchema.parse({ scheduledAt: '2026-12-01T09:30:00+05:30' })).toEqual({
      scheduledAt: '2026-12-01T09:30:00+05:30',
    });
    for (const scheduledAt of [undefined, '', 'tomorrow', '2026-12-01T09:30:00', 1764560000000]) {
      expect(rescheduleJobSchema.safeParse({ scheduledAt }).success).toBe(false);
    }
    expect(
      rescheduleJobSchema.safeParse({ scheduledAt: '2026-12-01T09:30:00Z', extra: 1 }).success,
    ).toBe(false);
  });
});

describe('content rules', () => {
  const base = {
    caption: 'Hi',
    platformCaptions: {},
    hashtags: ['a', 'b'],
    hashtagPlacement: 'CAPTION',
    media: [],
  };

  it('composes the caption per platform', () => {
    expect(composeCaption(base, 'FACEBOOK_PAGE')).toBe('Hi\n\n#a #b');
    expect(
      composeCaption(
        { ...base, platformCaptions: { INSTAGRAM_ACCOUNT: 'IG' } },
        'INSTAGRAM_ACCOUNT',
      ),
    ).toBe('IG\n\n#a #b');
    expect(composeCaption({ ...base, hashtagPlacement: 'FIRST_COMMENT' }, 'FACEBOOK_PAGE')).toBe(
      'Hi',
    );
    expect(composeCaption({ ...base, caption: '', hashtags: [] }, 'FACEBOOK_PAGE')).toBe('');
    expect(composeCaption({ ...base, caption: '' }, 'FACEBOOK_PAGE')).toBe('#a #b');
  });

  it('does not repeat hashtags already written in the caption, as the composer previews it', () => {
    expect(composeCaption({ ...base, caption: 'Hi #A' }, 'FACEBOOK_PAGE')).toBe('Hi #A\n\n#b');
    expect(composeCaption({ ...base, caption: 'Hi #a and #b' }, 'FACEBOOK_PAGE')).toBe(
      'Hi #a and #b',
    );
    // Not a hashtag: part of a URL or a word.
    expect(composeCaption({ ...base, caption: 'see x.com/#a' }, 'FACEBOOK_PAGE')).toBe(
      'see x.com/#a\n\n#a #b',
    );
  });

  it('counts every hashtag in an Instagram caption, typed ones too', () => {
    const image = { kind: 'IMAGE' };
    const typed = Array.from({ length: 29 }, (_, i) => `#t${i}`).join(' ');
    const post = { ...base, caption: typed, hashtags: ['x', 'y'], media: [image] };
    expect(publishIssues(post, 'INSTAGRAM_ACCOUNT')[0]).toMatch(/at most 30 hashtags/);
    // The same tags typed and listed count once.
    expect(publishIssues({ ...post, hashtags: ['t0', 't1'] }, 'INSTAGRAM_ACCOUNT')).toEqual([]);
  });

  it('applies Instagram and Facebook rules', () => {
    expect(publishIssues(base, 'FACEBOOK_PAGE')).toEqual([]);
    expect(publishIssues(base, 'INSTAGRAM_ACCOUNT')[0]).toMatch(/at least one image or video/);
    const image = { kind: 'IMAGE' };
    const video = { kind: 'VIDEO' };
    expect(publishIssues({ ...base, media: [image] }, 'INSTAGRAM_ACCOUNT')).toEqual([]);
    expect(
      publishIssues({ ...base, media: Array(11).fill(image) }, 'INSTAGRAM_ACCOUNT')[0],
    ).toMatch(/at most 10/);
    expect(
      publishIssues(
        { ...base, caption: 'x'.repeat(2201), hashtags: [], media: [image] },
        'INSTAGRAM_ACCOUNT',
      )[0],
    ).toMatch(/2,200/);
    expect(publishIssues({ ...base, caption: '', hashtags: [] }, 'FACEBOOK_PAGE')[0]).toMatch(
      /need text/,
    );
    expect(publishIssues({ ...base, media: [video, image] }, 'FACEBOOK_PAGE')[0]).toMatch(
      /one video, or images/,
    );
    expect(publishIssues({ ...base, media: [video] }, 'FACEBOOK_PAGE')).toEqual([]);
  });

  it('a Facebook Reel needs one video and nothing else; Instagram ignores the choice', () => {
    const image = { kind: 'IMAGE' };
    const video = { kind: 'VIDEO' };
    const reel = { ...base, facebookReel: true };
    expect(publishIssues({ ...reel, media: [video] }, 'FACEBOOK_PAGE')).toEqual([]);
    for (const media of [[], [image], [image, image]]) {
      expect(publishIssues({ ...reel, media }, 'FACEBOOK_PAGE')).toEqual([
        'A Facebook Reel needs one video and nothing else.',
      ]);
    }
    // Mixed files already have their own message; it is not said twice.
    expect(publishIssues({ ...reel, media: [video, image] }, 'FACEBOOK_PAGE')).toHaveLength(1);
    expect(publishIssues({ ...reel, media: [image] }, 'INSTAGRAM_ACCOUNT')).toEqual([]);
  });
});

describe('Facebook Reel files', () => {
  const tall = {
    kind: 'VIDEO',
    mimeType: 'video/mp4',
    sizeBytes: 9_000_000,
    width: 1080,
    height: 1920,
    durationSec: 12,
  };

  it('takes a tall 9:16 video of 3 to 90 seconds', async () => {
    const { mediaIssues, reelIssues } = await import('../src/index.js');
    expect(reelIssues(tall)).toEqual([]);
    expect(reelIssues({ ...tall, width: 1080, height: 1918 })).toEqual([]);
    expect(reelIssues({ ...tall, width: 720, height: 1280 })).toEqual([]);
    expect(reelIssues({ ...tall, durationSec: 3 })).toEqual([]);
    expect(reelIssues({ ...tall, durationSec: 90 })).toEqual([]);
    expect(mediaIssues([tall], 'FACEBOOK_PAGE', { facebookReel: true })).toEqual([]);
  });

  it('says what is wrong with other videos, and holds nothing unknown against them', async () => {
    const { mediaIssues, reelIssues } = await import('../src/index.js');
    expect(reelIssues({ ...tall, width: 1080, height: 1350 })[0]).toMatch(
      /1080×1350; a Facebook Reel must be tall, 9:16.*choose Tall 9:16/,
    );
    expect(reelIssues({ ...tall, width: 360, height: 640 })[0]).toMatch(/at least 540×960/);
    expect(reelIssues({ ...tall, durationSec: 2.5 })[0]).toMatch(/shorter than 3 seconds/);
    expect(reelIssues({ ...tall, durationSec: 91 })[0]).toMatch(/longer than 90 seconds/);
    expect(reelIssues({ kind: 'VIDEO' })).toEqual([]);
    // Only for a Reel to a Facebook Page; a normal video post may be any shape.
    const square = { ...tall, width: 1080, height: 1080 };
    expect(mediaIssues([square], 'FACEBOOK_PAGE')).toEqual([]);
    expect(mediaIssues([square], 'FACEBOOK_PAGE', { facebookReel: true })).toHaveLength(1);
    expect(mediaIssues([square], 'INSTAGRAM_ACCOUNT', { facebookReel: true })).toEqual([]);
  });
});

describe('stories', () => {
  const photo = { kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: 2_000_000 };
  const tall = {
    kind: 'VIDEO',
    mimeType: 'video/mp4',
    sizeBytes: 20_000_000,
    width: 1080,
    height: 1920,
    durationSec: 15,
  };

  it('a story is one photo or one video, and its text is not checked', () => {
    const story = { caption: 'x'.repeat(3000), hashtags: [], story: true };
    for (const platform of ['FACEBOOK_PAGE', 'INSTAGRAM_ACCOUNT']) {
      expect(publishIssues({ ...story, media: [photo] }, platform)).toEqual([]);
      expect(publishIssues({ ...story, media: [tall] }, platform)).toEqual([]);
      for (const media of [[], [photo, photo], [photo, tall]]) {
        expect(publishIssues({ ...story, media }, platform)).toEqual([
          'A story needs one photo or one video.',
        ]);
      }
    }
    expect(publishIssues({ ...story, facebookReel: true, media: [tall] }, 'FACEBOOK_PAGE')).toEqual(
      ['A post can be a Reel or a story, not both.'],
    );
  });

  it('takes the files Meta documents for Facebook Page stories', async () => {
    const { mediaIssues, storyFileIssues } = await import('../src/index.js');
    const fb = (file) => storyFileIssues(file, 'FACEBOOK_PAGE');
    expect(fb(photo)).toEqual([]);
    expect(fb({ ...photo, mimeType: 'image/png' })).toEqual([]);
    expect(fb({ ...photo, mimeType: 'image/webp' })[0]).toMatch(
      /The photo is WEBP; A Facebook story takes JPEG, PNG/,
    );
    expect(fb({ ...photo, sizeBytes: 11 * 1024 * 1024 })[0]).toMatch(/larger than 10 MB/);
    expect(fb(tall)).toEqual([]);
    expect(fb({ ...tall, width: 1080, height: 1918 })).toEqual([]);
    expect(fb({ ...tall, width: 1080, height: 1350 })[0]).toMatch(
      /1080×1350; A Facebook story must be tall, 9:16.*choose Tall 9:16/,
    );
    expect(fb({ ...tall, width: 360, height: 640 })[0]).toMatch(/at least 540×960/);
    expect(fb({ ...tall, durationSec: 2 })[0]).toMatch(/shorter than 3 seconds/);
    expect(fb({ ...tall, durationSec: 61 })[0]).toMatch(/longer than 60 seconds/);
    expect(fb({ ...tall, durationSec: 60 })).toEqual([]);
    // What the browser has not read yet is not held against the file.
    expect(fb({ kind: 'VIDEO' })).toEqual([]);
    expect(mediaIssues([{ ...tall, durationSec: 75 }], 'FACEBOOK_PAGE', { story: true })).toEqual([
      'The video is longer than 60 seconds, the maximum for a story.',
    ]);
    // A normal video post may be any shape and longer.
    expect(mediaIssues([{ ...tall, durationSec: 75, height: 1080 }], 'FACEBOOK_PAGE')).toEqual([]);
  });

  it('takes the files Meta documents for Instagram stories, any shape', async () => {
    const { mediaIssues, storyFileIssues } = await import('../src/index.js');
    const ig = (file) => storyFileIssues(file, 'INSTAGRAM_ACCOUNT');
    expect(ig(photo)).toEqual([]);
    expect(ig({ ...photo, mimeType: 'image/png' })[0]).toMatch(/An Instagram story takes JPEG/);
    expect(ig({ ...photo, sizeBytes: 9 * 1024 * 1024 })[0]).toMatch(/larger than 8 MB/);
    expect(ig({ ...tall, width: 1080, height: 1080 })).toEqual([]);
    expect(ig({ ...tall, sizeBytes: 101 * 1024 * 1024 })[0]).toMatch(/larger than 100 MB/);
    expect(ig({ ...tall, durationSec: 61 })[0]).toMatch(/longer than 60 seconds/);
    // A tall photo is fine in a story although an Instagram post refuses it.
    const tallPhoto = { ...photo, width: 1080, height: 1920 };
    expect(mediaIssues([tallPhoto], 'INSTAGRAM_ACCOUNT', { story: true })).toEqual([]);
    expect(mediaIssues([tallPhoto], 'INSTAGRAM_ACCOUNT')).toHaveLength(1);
    expect(storyFileIssues({ kind: 'AUDIO' }, 'INSTAGRAM_ACCOUNT')).toEqual([
      'A story needs a photo or a video.',
    ]);
  });
});

describe('live publishing rules', () => {
  it('a workspace is live only when the server offers it and the workspace chose it', async () => {
    const { effectivePublishingMode: mode } = await import('../src/index.js');
    expect(mode('DISABLED', 'LIVE')).toBe('DISABLED');
    expect(mode(undefined, 'LIVE')).toBe('DISABLED');
    expect(mode('SIMULATED', 'LIVE')).toBe('SIMULATED');
    expect(mode('LIVE', 'SIMULATED')).toBe('SIMULATED');
    expect(mode('LIVE', undefined)).toBe('SIMULATED');
    expect(mode('LIVE', 'live')).toBe('SIMULATED');
    expect(mode('LIVE', 'LIVE')).toBe('LIVE');
  });

  it('checks files against the documented Facebook and Instagram requirements', async () => {
    const { mediaIssues } = await import('../src/index.js');
    const jpeg = {
      kind: 'IMAGE',
      mimeType: 'image/jpeg',
      sizeBytes: 500_000,
      width: 1080,
      height: 1350,
    };
    const reel = { kind: 'VIDEO', mimeType: 'video/mp4', sizeBytes: 20_000_000, durationSec: 30 };
    expect(mediaIssues([jpeg, reel], 'INSTAGRAM_ACCOUNT')).toEqual([]);
    expect(mediaIssues([jpeg, reel], 'FACEBOOK_PAGE')).toEqual([]);

    const png = { ...jpeg, mimeType: 'image/png' };
    expect(mediaIssues([png], 'FACEBOOK_PAGE')).toEqual([]);
    expect(mediaIssues([png], 'INSTAGRAM_ACCOUNT')).toEqual([
      'The file is PNG; Instagram accepts JPEG images.',
    ]);
    expect(mediaIssues([{ ...jpeg, sizeBytes: 9 * 1024 * 1024 }], 'INSTAGRAM_ACCOUNT')[0]).toMatch(
      /8 MB limit/,
    );
    expect(mediaIssues([{ ...jpeg, sizeBytes: 11 * 1024 * 1024 }], 'FACEBOOK_PAGE')[0]).toMatch(
      /10 MB limit/,
    );
    // 4:5 and 1.91:1 are allowed; 9:16 and 2:1 are not. Unknown sizes are not held against a file.
    expect(mediaIssues([{ ...jpeg, width: 1080, height: 566 }], 'INSTAGRAM_ACCOUNT')).toEqual([]);
    expect(mediaIssues([{ ...jpeg, width: 1080, height: 1920 }], 'INSTAGRAM_ACCOUNT')[0]).toMatch(
      /aspect ratio/,
    );
    expect(mediaIssues([{ ...jpeg, width: 2000, height: 1000 }], 'INSTAGRAM_ACCOUNT')).toHaveLength(
      1,
    );
    expect(mediaIssues([{ ...jpeg, width: undefined }], 'INSTAGRAM_ACCOUNT')).toEqual([]);
    expect(mediaIssues([{ ...jpeg, width: 1080, height: 1920 }], 'FACEBOOK_PAGE')).toEqual([]);

    expect(mediaIssues([{ ...reel, durationSec: 2 }], 'INSTAGRAM_ACCOUNT')[0]).toMatch(
      /shorter than 3/,
    );
    expect(mediaIssues([{ ...reel, durationSec: 16 * 60 }], 'INSTAGRAM_ACCOUNT')[0]).toMatch(
      /longer than 15 minutes/,
    );
    expect(
      mediaIssues([{ ...reel, sizeBytes: 301 * 1024 * 1024 }], 'INSTAGRAM_ACCOUNT')[0],
    ).toMatch(/300 MB/);
    expect(mediaIssues([{ ...reel, mimeType: 'video/webm' }], 'FACEBOOK_PAGE')[0]).toMatch(
      /MP4 and MOV/,
    );
    expect(mediaIssues([jpeg, png], 'INSTAGRAM_ACCOUNT')[0]).toMatch(/^File 2 \(image\)/);
  });

  it('limits Instagram captions to 20 @mentions, and does not count email addresses', async () => {
    const { mentionsInText, publishIssues } = await import('../src/index.js');
    expect(mentionsInText('Thanks @ada and @bob.smith, mail me at x@example.com')).toEqual([
      'ada',
      'bob.smith',
    ]);
    const media = [{ kind: 'IMAGE' }];
    const many = Array.from({ length: 21 }, (_, i) => `@user${i}`).join(' ');
    expect(publishIssues({ caption: many, media }, 'INSTAGRAM_ACCOUNT')).toEqual([
      'Instagram allows at most 20 @mentions in a caption.',
    ]);
    expect(publishIssues({ caption: many, media }, 'FACEBOOK_PAGE')).toEqual([]);
  });

  it('switching to live needs a password and an acknowledgement; switching back needs neither', async () => {
    const { updatePublishingModeSchema: schema } = await import('../src/index.js');
    expect(schema.safeParse({ mode: 'SIMULATED' }).success).toBe(true);
    const missing = schema.safeParse({ mode: 'LIVE' });
    expect(missing.success).toBe(false);
    expect(missing.error.issues.map((i) => i.path[0]).sort()).toEqual([
      'acknowledgeRealPublishing',
      'password',
    ]);
    expect(
      schema.safeParse({ mode: 'LIVE', password: 'pw', acknowledgeRealPublishing: true }).success,
    ).toBe(true);
    expect(schema.safeParse({ mode: 'DISABLED' }).success).toBe(false);
    expect(schema.safeParse({ mode: 'SIMULATED', extra: 1 }).success).toBe(false);
  });
});
