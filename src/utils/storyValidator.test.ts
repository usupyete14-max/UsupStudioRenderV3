import test from 'node:test';
import assert from 'node:assert/strict';
import { didResolutionChange, parseAndValidateStory } from './storyValidator';
import { CONTOH_CERITA } from '../data/sampleStory';

test('parseAndValidateStory accepts valid sample story JSON', () => {
  const result = parseAndValidateStory(JSON.stringify(CONTOH_CERITA, null, 2));
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.story.fps, 24);
    assert.equal(result.story.shots.length, 5);
  }
});

test('parseAndValidateStory reports empty input cleanly', () => {
  const result = parseAndValidateStory('   ');
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error.location, /Baris 1/);
  }
});

test('parseAndValidateStory reports line and column for invalid JSON syntax', () => {
  const broken = `{
  "fps": 24,
  "shots": [
    { "angle": "drone", "durasi": 2, }
  ]
}`;
  const result = parseAndValidateStory(broken);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error.message, /Sintaks JSON/);
    assert.ok(result.error.location.length > 0);
  }
});

test('parseAndValidateStory rejects unknown camera angle with path', () => {
  const badAngle = JSON.stringify({
    fps: 24,
    shots: [{ angle: 'terbang', durasi: 2 }],
  });
  const result = parseAndValidateStory(badAngle);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error.location, /shots\[0\]\.angle/);
  }
});

test('parseAndValidateStory rejects bahu shot missing lihat actor', () => {
  const badBahu = JSON.stringify({
    fps: 24,
    shots: [
      {
        angle: 'bahu',
        durasi: 2,
        fokus: 'sari',
        aktor: { sari: { pos: [1, 1, 0] } },
      },
    ],
  });
  const result = parseAndValidateStory(badBahu);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error.location, /shots\[0\]\.lihat/);
  }
});

test('parseAndValidateStory rejects invalid ukuran and fps', () => {
  const badSize = JSON.stringify({
    ukuran: [50, 1280],
    fps: 24,
    shots: [{ angle: 'drone', durasi: 2 }],
  });
  const resSize = parseAndValidateStory(badSize);
  assert.equal(resSize.ok, false);
  if (!resSize.ok) {
    assert.match(resSize.error.location, /ukuran/);
  }

  const badFps = JSON.stringify({
    fps: 0,
    shots: [{ angle: 'drone', durasi: 2 }],
  });
  const resFps = parseAndValidateStory(badFps);
  assert.equal(resFps.ok, false);
  if (!resFps.ok) {
    assert.match(resFps.error.location, /fps/);
  }
});

test('didResolutionChange detects width or height updates', () => {
  assert.equal(didResolutionChange([720, 1280], [720, 1280]), false);
  assert.equal(didResolutionChange([720, 1280], [540, 960]), true);
  assert.equal(didResolutionChange([720, 1280], [720, 1080]), true);
});

test('parseAndValidateStory accepts full root gaya, per-shot overrides, and shot.pantulan', () => {
  const styled = JSON.stringify({
    ukuran: [720, 1280],
    fps: 24,
    gaya: {
      warna: { mode: 'satu_warna', gelap: '#140803', terang: '#e8a75a' },
      garis_tepi: { tebal: 1.5, warna: '#2a1408' },
      bayangan: 'datar',
      wajah: false,
      langit: { gradasi: ['#2a1206', '#e8a75a'] },
      air: { aktif: true, tinggi: 0, pantulan: 0.6, riak: 0.3 },
      filter: { vinyet: 0.6, butiran: 0.2, kontras: 1.2, saturasi: 0.8, cahaya_pendar: 0.7 },
      partikel: [{ jenis: 'bola', warna: '#ffd27a', jumlah: 40, arah: [0, 1, 0], kecepatan: 0.2 }],
      teks: { font: 'Montserrat', warna: '#ffffff', tepi: '#1b0d05', ukuran: 50, posisi_y: 0.7 },
    },
    shots: [
      {
        angle: 'hero_rendah',
        durasi: 2,
        fokus: 'karso',
        aktor: { karso: { pos: [1.8, 0.1, 0.35], aksi: 'diam' } },
        pantulan: { sari: { pos: [1.8, 0.1, 0.35], aksi: 'lambai', ke: [2.2, 0.1] } },
        gaya: {
          bayangan: 'mati',
          wajah: true,
          partikel: [],
        },
      },
    ],
  });
  const result = parseAndValidateStory(styled);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.story.gaya?.warna?.mode, 'satu_warna');
    assert.equal(result.story.gaya?.wajah, false);
    assert.equal(result.story.shots[0].gaya?.bayangan, 'mati');
    assert.equal(result.story.shots[0].gaya?.partikel?.length, 0);
    assert.ok(result.story.shots[0].pantulan?.sari);
  }
});

test('parseAndValidateStory rejects invalid gaya fields and invalid pantulan actor', () => {
  const badMode = parseAndValidateStory(
    JSON.stringify({
      fps: 24,
      gaya: { warna: { mode: 'neon' } },
      shots: [{ angle: 'drone', durasi: 2 }],
    }),
  );
  assert.equal(badMode.ok, false);
  if (!badMode.ok) assert.match(badMode.error.location, /gaya\.warna\.mode/);

  const badHex = parseAndValidateStory(
    JSON.stringify({
      fps: 24,
      gaya: { garis_tepi: { warna: 'merah' } },
      shots: [{ angle: 'drone', durasi: 2 }],
    }),
  );
  assert.equal(badHex.ok, false);
  if (!badHex.ok) assert.match(badHex.error.location, /gaya\.garis_tepi\.warna/);

  const badShadow = parseAndValidateStory(
    JSON.stringify({
      fps: 24,
      shots: [{ angle: 'drone', durasi: 2, gaya: { bayangan: 'kabur' } }],
    }),
  );
  assert.equal(badShadow.ok, false);
  if (!badShadow.ok) assert.match(badShadow.error.location, /shots\[0\]\.gaya\.bayangan/);

  const badParticle = parseAndValidateStory(
    JSON.stringify({
      fps: 24,
      gaya: { partikel: [{ jenis: 'bintang', warna: '#fff', jumlah: 10, arah: [0, 1, 0], kecepatan: 1 }] },
      shots: [{ angle: 'drone', durasi: 2 }],
    }),
  );
  assert.equal(badParticle.ok, false);
  if (!badParticle.ok) assert.match(badParticle.error.location, /gaya\.partikel\[0\]\.jenis/);

  const badPantulan = parseAndValidateStory(
    JSON.stringify({
      fps: 24,
      shots: [{ angle: 'drone', durasi: 2, pantulan: { hantu: { pos: [0, 0, 0] } } }],
    }),
  );
  assert.equal(badPantulan.ok, false);
  if (!badPantulan.ok) assert.match(badPantulan.error.location, /shots\[0\]\.pantulan\.hantu/);
});

test('parseAndValidateStory accepts valid root latar and per-shot latar override', () => {
  const valid = parseAndValidateStory(
    JSON.stringify({
      fps: 24,
      latar: 'dapur',
      shots: [
        { angle: 'drone', durasi: 2 },
        { angle: 'sejajar', durasi: 2, latar: 'hutan' },
        { angle: 'hero_rendah', durasi: 2, latar: 'pantai' },
        { angle: 'miring', durasi: 2, latar: 'kota' },
        { angle: 'atas', durasi: 2, latar: 'dalam_rumah' },
        { angle: 'naik', durasi: 2, latar: 'rumah' },
        { angle: 'sejajar', durasi: 2, latar: 'kosong' },
        { angle: 'drone', durasi: 2, latar: 'sawah' },
      ],
    }),
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.story.latar, 'dapur');
    assert.equal(valid.story.shots[1].latar, 'hutan');
    assert.equal(valid.story.shots[6].latar, 'kosong');
  }
});

test('parseAndValidateStory rejects unknown latar at root and shot level', () => {
  const badRoot = parseAndValidateStory(
    JSON.stringify({
      fps: 24,
      latar: 'planet_mars',
      shots: [{ angle: 'drone', durasi: 2 }],
    }),
  );
  assert.equal(badRoot.ok, false);
  if (!badRoot.ok) {
    assert.match(badRoot.error.location, /^latar/);
  }

  const badShot = parseAndValidateStory(
    JSON.stringify({
      fps: 24,
      latar: 'dapur',
      shots: [
        { angle: 'drone', durasi: 2 },
        { angle: 'sejajar', durasi: 2, latar: 'gua_gelap' },
      ],
    }),
  );
  assert.equal(badShot.ok, false);
  if (!badShot.ok) {
    assert.match(badShot.error.location, /shots\[1\]\.latar/);
  }
});
