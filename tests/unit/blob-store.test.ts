import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AtomicBlobStore } from '../../src/adapters/blob/atomic-blob-store.js';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { parseArtifactUri } from '../../src/contracts/sanitizers.js';

describe('AtomicBlobStore (AT-203, AT-204)', () => {
  it('writes atomically, deduplicates idempotently, and restores exact bytes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aether-blob-ok-'));
    try {
      const store = new AtomicBlobStore({ rootDir: dir });
      const payload = Buffer.from('pytest output payload\nexit_code: 1\n', 'utf8');

      const put1 = store.put(payload);
      expect(put1.deduplicated).toBe(false);
      expect(put1.artifact_uri).toMatch(/^artifact:\/\/sha256\/[0-9a-f]{64}$/);
      expect(put1.byte_size).toBe(payload.byteLength);

      const put2 = store.put(payload);
      expect(put2.deduplicated).toBe(true);
      expect(put2.sha256).toBe(put1.sha256);
      expect(put2.artifact_uri).toBe(put1.artifact_uri);

      const got = store.get(put1.artifact_uri);
      expect(got.sha256).toBe(put1.sha256);
      expect(got.content.equals(payload)).toBe(true);

      // Zero .tmp orphans left behind
      expect(readdirSync(join(dir, 'tmp'))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('recovers from transient EPERM/EBUSY via bounded retry and cleans up tmp on persistent failure', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aether-blob-retry-'));
    try {
      let attempts = 0;
      const transientStore = new AtomicBlobStore({
        rootDir: dir,
        maxRetries: 3,
        retryDelaysMs: [1, 1, 1],
        fsHooks: {
          sleepMs: () => {},
          renameSync: (oldPath, newPath) => {
            attempts += 1;
            if (attempts <= 2) {
              const err = Object.assign(
                new Error(attempts === 1 ? 'NTFS AV lock EPERM' : 'NTFS lock EBUSY'),
                { code: attempts === 1 ? 'EPERM' : 'EBUSY' },
              );
              throw err;
            }
            renameSync(oldPath, newPath);
          },
        },
      });
      const res = transientStore.put(Buffer.from('recoverable', 'utf8'));
      expect(attempts).toBe(3);
      expect(res.deduplicated).toBe(false);
      expect(readdirSync(join(dir, 'tmp'))).toEqual([]);

      let failAttempts = 0;
      const failingStore = new AtomicBlobStore({
        rootDir: dir,
        maxRetries: 2,
        retryDelaysMs: [1, 1],
        fsHooks: {
          sleepMs: () => {},
          renameSync: () => {
            failAttempts += 1;
            throw Object.assign(new Error('persistent EBUSY'), { code: 'EBUSY' });
          },
        },
      });
      expect(() => failingStore.put(Buffer.from('always-locked', 'utf8'))).toThrow(ProcessError);
      try {
        failingStore.put(Buffer.from('always-locked', 'utf8'));
      } catch (err: unknown) {
        expect((err as ProcessError).exitCode).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
      }
      expect(failAttempts).toBe(6);
      expect(readdirSync(join(dir, 'tmp'))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('AT-204: detects SHA-256 corruption on restore and cleans up orphan tmp files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aether-blob-corrupt-'));
    try {
      const store = new AtomicBlobStore({ rootDir: dir });
      const res = store.put(Buffer.from('original untampered bytes', 'utf8'));
      const blobPath = join(dir, res.blob_rel_path);
      expect(existsSync(blobPath)).toBe(true);

      // Tamper 1 byte on disk
      const tampered = Buffer.from(readFileSync(blobPath));
      tampered[0] = (tampered[0] ?? 0) ^ 0xff;
      writeFileSync(blobPath, tampered);

      expect(() => store.get(res.artifact_uri)).toThrow(ProcessError);
      try {
        store.get(res.artifact_uri);
      } catch (err: unknown) {
        expect((err as ProcessError).exitCode).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
        expect((err as ProcessError).message).toContain('Mismatch SHA-256');
      }

      // Orphan temp cleanup
      const orphanPath = join(dir, 'tmp', 'deadbeef.123.orphan.tmp');
      writeFileSync(orphanPath, 'stale', 'utf8');
      const oldTime = new Date(Date.now() - 120_000);
      utimesSync(orphanPath, oldTime, oldTime);
      expect(store.cleanupOrphanTemps(60_000)).toBe(1);
      expect(existsSync(orphanPath)).toBe(false);

      // Rejects invalid/traversal URIs
      expect(() => parseArtifactUri('artifact://sha256/../../etc/passwd')).toThrow(ProcessError);
      expect(() => new AtomicBlobStore({ rootDir: '\\\\server\\share\\blobs' })).toThrow(ProcessError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('GAP-11: rejects symlink/junction in objects/ directory and escaped shard targets', () => {
    const base = mkdtempSync(join(tmpdir(), 'aether-blob-symlink-'));
    try {
      const outside = join(base, 'outside');
      const storeRoot = join(base, 'store');
      mkdirSync(outside, { recursive: true });
      mkdirSync(storeRoot, { recursive: true });

      const linkObjects = join(storeRoot, 'objects');
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      symlinkSync(outside, linkObjects, linkType);

      const store = new AtomicBlobStore({ rootDir: storeRoot });
      expect(() => store.put(Buffer.from('blocked-by-symlink', 'utf8'))).toThrow(ProcessError);
      const fakeUri = `artifact://sha256/${'a'.repeat(64)}`;
      expect(() => store.get(fakeUri)).toThrow(ProcessError);

      // Escape via shard junction inside objects/
      const storeRoot2 = join(base, 'store2');
      const objs2 = join(storeRoot2, 'objects');
      mkdirSync(objs2, { recursive: true });
      const shard = 'aa';
      const escapedBlob = join(outside, `${'a'.repeat(64)}.blob`);
      writeFileSync(escapedBlob, 'escaped', 'utf8');
      symlinkSync(outside, join(objs2, shard), linkType);

      const store2 = new AtomicBlobStore({ rootDir: storeRoot2 });
      let err: ProcessError | undefined;
      try {
        store2.get(fakeUri);
      } catch (e: unknown) {
        err = e as ProcessError;
      }
      expect(err).toBeInstanceOf(ProcessError);
      expect(err?.exitCode).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
