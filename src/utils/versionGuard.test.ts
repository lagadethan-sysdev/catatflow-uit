import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fetchLatestBuild, getCurrentBuildId, isStaleBuild } from './versionGuard.ts';

// Deteksi build basi: hanya True bila kedua stempel ada dan memang berbeda.
// (Akar penyebab request App Check "invalid" — tab lama menjalankan bundle usang.)

describe('isStaleBuild', () => {
  test('stempel sama → bukan basi', () => {
    assert.equal(isStaleBuild('a-123', 'a-123'), false);
  });

  test('stempel beda → basi', () => {
    assert.equal(isStaleBuild('a-111', 'a-222'), true);
  });

  test('salah satu kosong → bukan basi (jangan menuduh tanpa bukti)', () => {
    assert.equal(isStaleBuild(null, 'a-222'), false);
    assert.equal(isStaleBuild('a-111', null), false);
    assert.equal(isStaleBuild(null, null), false);
    assert.equal(isStaleBuild('', 'a-222'), false);
  });
});

describe('getCurrentBuildId', () => {
  test('membaca meta x-build dari dokumen', () => {
    const doc = { querySelector: () => ({ getAttribute: () => 'abc-999' }) } as unknown as Document;
    assert.equal(getCurrentBuildId(doc), 'abc-999');
  });

  test('meta tidak ada → null', () => {
    const doc = { querySelector: () => null } as unknown as Document;
    assert.equal(getCurrentBuildId(doc), null);
  });
});

describe('fetchLatestBuild', () => {
  const originalFetch = globalThis.fetch;

  function mockFetch(handler: () => Promise<Response>): void {
    globalThis.fetch = handler as unknown as typeof fetch;
  }

  test('version.json valid → mengembalikan stempel', async () => {
    mockFetch(async () => new Response(JSON.stringify({ v: 'baru-1' }), { status: 200 }));
    const latest = await fetchLatestBuild();
    assert.equal(latest?.v, 'baru-1');
    globalThis.fetch = originalFetch;
  });

  test('404 / jaringan putus / JSON buruk → null (tetap diam)', async () => {
    mockFetch(async () => new Response('tidak ada', { status: 404 }));
    assert.equal(await fetchLatestBuild(), null);
    mockFetch(async () => {
      throw new Error('offline');
    });
    assert.equal(await fetchLatestBuild(), null);
    mockFetch(async () => new Response('{{buruk', { status: 200 }));
    assert.equal(await fetchLatestBuild(), null);
    mockFetch(async () => new Response(JSON.stringify({}), { status: 200 }));
    assert.equal(await fetchLatestBuild(), null);
    globalThis.fetch = originalFetch;
  });
});
