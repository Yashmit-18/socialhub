import { createHmac } from 'node:crypto';
import { Router } from 'express';
import mongoose from 'mongoose';
import { ERROR_CODES } from '@socialhub/shared';
import { AppError, notFound } from '../lib/errors.js';
import { randomToken, safeEqual } from '../lib/crypto.js';
import { DOWNLOAD_LINK_TTL_SECONDS, isPublicHttpsUrl } from './localStorage.js';

/**
 * Media files kept INSIDE SocialHub's MongoDB database (GridFS), for servers without a disk
 * that lasts (Render's free plan wipes its disk on every deploy and restart) and without paid
 * object storage. STORAGE_DRIVER=database.
 *
 * It behaves like the local driver, only the bytes live in the `media.files` / `media.chunks`
 * collections instead of a folder:
 *  - the browser uploads through this API with a short-lived link signed for one key, one type
 *    and one size, and one link writes one file, once;
 *  - files are never public by name: every download link is signed for one file and expires
 *    (a wrong signature is answered like an unknown file, 404; an expired one with 403);
 *  - Meta downloads through API_PUBLIC_URL, so `publicUrls` is true only when that address is
 *    public HTTPS.
 *
 * The database has limited space (512 MB on MongoDB Atlas's free cluster, shared with all
 * other data), so files above `maxFileBytes` are refused before any upload starts.
 */

const KEY_PATTERN = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*$/;
const TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
};
const BUCKET = 'media';
/** 255 KB, GridFS's default: small enough for Atlas, large enough to keep reads few. */
const CHUNK_BYTES = 255 * 1024;

const storageError = (status, code, message) => new AppError(status, code, message);

const checkKey = (key) => {
  if (!KEY_PATTERN.test(key) || key.includes('..')) throw notFound('File not found');
  return key;
};
const typeOf = (key) => TYPES[key.split('.').pop()?.toLowerCase()] ?? 'application/octet-stream';

/** Collects a GridFS read stream into one Buffer. */
function collect(stream) {
  return new Promise((resolve, reject) => {
    const parts = [];
    stream.on('data', (chunk) => parts.push(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(parts)));
  });
}

/** Writes `body` (a Buffer) under `filename`; resolves to the new file's id. */
function upload(bucket, filename, body, contentType) {
  return new Promise((resolve, reject) => {
    const out = bucket.openUploadStream(filename, {
      chunkSizeBytes: CHUNK_BYTES,
      metadata: { contentType },
    });
    out.on('error', reject);
    out.on('finish', () => resolve(out.id));
    out.end(body);
  });
}

export function createDatabaseStorage({
  baseUrl,
  secret,
  maxFileBytes,
  connection = mongoose.connection,
}) {
  const sign = (payload) => createHmac('sha256', secret).update(payload).digest('base64url');
  const basePath = new URL(baseUrl).pathname.replace(/\/+$/, '');
  const downloadSignature = (key, expires) => sign(`download:${key}:${expires}`);
  function downloadPath(
    key,
    { expiresInSeconds = DOWNLOAD_LINK_TTL_SECONDS, now = Date.now() } = {},
  ) {
    const expires = Math.floor(Number(now) / 1000) + expiresInSeconds;
    return `/storage/objects/${key}?expires=${expires}&signature=${downloadSignature(key, expires)}`;
  }
  function readToken(token) {
    const [payload, signature] = String(token).split('.');
    if (!payload || !signature || !safeEqual(sign(payload), signature)) return null;
    try {
      return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
  }

  // Made on first use: the database connection is open by then.
  let cached;
  const bucket = () => {
    if (!connection.db) {
      throw storageError(
        502,
        ERROR_CODES.STORAGE_UNAVAILABLE,
        'Media storage could not be reached. Try again in a moment.',
      );
    }
    cached ??= new mongoose.mongo.GridFSBucket(connection.db, { bucketName: BUCKET });
    return cached;
  };
  const filesOf = (key) =>
    bucket()
      .find({ filename: checkKey(key) })
      .sort({ uploadDate: -1 })
      .toArray();
  const newest = async (key) => (await filesOf(key))[0] ?? null;
  async function removeAll(key) {
    for (const file of await filesOf(key)) {
      await bucket()
        .delete(file._id)
        .catch((err) => {
          if (!/not found/i.test(String(err?.message))) throw err;
        });
    }
  }
  /** Replaces whatever is stored under `key` with `body`: the new file first, then the old. */
  async function replace(key, body, contentType) {
    const before = await filesOf(key);
    await upload(bucket(), checkKey(key), body, contentType);
    for (const file of before)
      await bucket()
        .delete(file._id)
        .catch(() => {});
  }

  const storage = {
    name: 'database',
    publicUrls: isPublicHttpsUrl(baseUrl),
    uploadOrigin: null,
    /** Larger files are refused before an upload slot is issued (see media.service). */
    maxFileBytes,

    createUpload({ key, contentType, sizeBytes, expiresInSeconds, now = new Date() }) {
      const expires = now.getTime() + expiresInSeconds * 1000;
      const payload = Buffer.from(
        JSON.stringify({ k: key, t: contentType, s: sizeBytes, e: expires }),
      ).toString('base64url');
      return {
        url: `${basePath}/storage/uploads/${payload}.${sign(payload)}`,
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        expiresAt: new Date(expires).toISOString(),
      };
    },

    async stat(key) {
      const file = await newest(key);
      return file ? { sizeBytes: file.length } : null;
    },

    async read(key, start, length) {
      const file = await newest(key);
      if (!file || start >= file.length) return Buffer.alloc(0);
      const end = Math.min(file.length, start + length);
      return collect(bucket().openDownloadStream(file._id, { start, end }));
    },

    /** Copies a file to a key no upload link was issued for. False if it is missing. */
    async copy(fromKey, toKey) {
      const file = await newest(fromKey);
      if (!file) return false;
      const body = await collect(bucket().openDownloadStream(file._id));
      await replace(toKey, body, file.metadata?.contentType ?? typeOf(toKey));
      return true;
    },

    /** Saves bytes the API made itself (an image created with AI). */
    async write(key, body, contentType) {
      await replace(key, body, contentType ?? typeOf(key));
    },

    /**
     * Keeps an empty file under the upload key, so its link stays "already used" (409) until
     * the clean-up removes it after the link has expired.
     */
    async retireUpload(key) {
      if (await newest(key)) await replace(key, Buffer.alloc(0), typeOf(key));
    },

    async remove(key) {
      await removeAll(key);
    },

    /** Signed, expiring download link on API_PUBLIC_URL, for Meta to fetch. */
    publicUrl: (key, options) => `${baseUrl}${downloadPath(key, options)}`,
    /** Signed, expiring same-origin link, for showing the file in SocialHub itself. */
    viewUrl: (key, options) => `${basePath}${downloadPath(key, options)}`,

    router() {
      const router = Router();

      router.put('/uploads/:token', async (req, res) => {
        const grant = readToken(req.params.token);
        if (!grant) {
          throw storageError(403, ERROR_CODES.FORBIDDEN, 'This upload link is not valid.');
        }
        if (Date.now() > grant.e) {
          throw storageError(403, ERROR_CODES.FORBIDDEN, 'This upload link has expired.');
        }
        const type = String(req.get('content-type') ?? '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const declared = req.get('content-length');
        if (type !== grant.t || (declared !== undefined && Number(declared) !== grant.s)) {
          throw storageError(
            400,
            ERROR_CODES.BAD_REQUEST,
            'The file does not match the upload that was requested.',
          );
        }
        checkKey(grant.k);
        if (await newest(grant.k)) {
          throw storageError(409, ERROR_CODES.CONFLICT, 'This file has already been uploaded.');
        }
        // Written under a temporary name and renamed only when complete, so an interrupted
        // upload never becomes the object.
        const partial = `${grant.k}.${randomToken(6)}.part`;
        const out = bucket().openUploadStream(partial, {
          chunkSizeBytes: CHUNK_BYTES,
          metadata: { contentType: type },
        });
        let received = 0;
        try {
          await new Promise((resolve, reject) => {
            req.on('data', (chunk) => {
              received += chunk.length;
              if (received > grant.s) req.destroy(new Error('too large'));
            });
            req.on('error', reject);
            req.on('aborted', () => reject(new Error('aborted')));
            out.on('error', reject);
            out.on('finish', resolve);
            req.pipe(out);
          });
          if (received !== grant.s) throw new Error('incomplete');
          await bucket().rename(out.id, grant.k);
        } catch {
          await bucket()
            .delete(out.id)
            .catch(() => {});
          throw storageError(400, ERROR_CODES.BAD_REQUEST, 'The upload was interrupted.');
        }
        res.status(200).end();
      });

      router.get('/objects/*key', async (req, res) => {
        const key = [].concat(req.params.key).join('/');
        const expires = Number(req.query.expires);
        const signature = typeof req.query.signature === 'string' ? req.query.signature : '';
        if (
          !Number.isInteger(expires) ||
          !signature ||
          !safeEqual(downloadSignature(key, expires), signature)
        ) {
          throw notFound('File not found');
        }
        const remaining = expires - Math.floor(Date.now() / 1000);
        if (remaining <= 0) {
          throw storageError(403, ERROR_CODES.FORBIDDEN, 'This file link has expired.');
        }
        const file = await newest(key);
        if (!file || file.length === 0) throw notFound('File not found');

        res.setHeader('Content-Type', typeOf(key));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Cache-Control', `private, max-age=${Math.min(3600, remaining)}`);
        res.setHeader('Accept-Ranges', 'bytes');

        // One byte range (what video players ask for), or the whole file.
        let start = 0;
        let end = file.length;
        const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.get('range') ?? ''));
        if (range && (range[1] || range[2])) {
          if (range[1]) {
            start = Number(range[1]);
            end = range[2] ? Math.min(file.length, Number(range[2]) + 1) : file.length;
          } else {
            start = Math.max(0, file.length - Number(range[2]));
          }
          if (start >= file.length || start >= end) {
            res.setHeader('Content-Range', `bytes */${file.length}`);
            res.status(416).end();
            return;
          }
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end - 1}/${file.length}`);
        }
        res.setHeader('Content-Length', String(end - start));
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = bucket().openDownloadStream(file._id, { start, end });
        stream.on('error', () => res.destroy());
        stream.pipe(res);
      });

      return router;
    },
  };
  return storage;
}
