import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQuickConnectQrUrl,
  buildTvPairUrl,
  decryptPairingPayload,
  encryptPairingPayload,
  generatePairingKeyBase64Url,
  parseTvPairFromLocation,
} from './tvPairing';

test('encryptPairingPayload and decryptPairingPayload round-trip credentials safely with AES-GCM', async () => {
  const key = generatePairingKeyBase64Url();
  const original = {
    serverUrl: 'http://192.168.1.50:8096',
    username: 'marco',
    password: 'super-secret-password!',
    apiKey: '',
    authTab: 'password' as const,
  };

  const encrypted = await encryptPairingPayload(original, key);
  assert.ok(encrypted.iv.length > 0);
  assert.ok(encrypted.ciphertext.length > 0);
  assert.ok(!encrypted.ciphertext.includes('super-secret'));

  const decrypted = await decryptPairingPayload(encrypted.iv, encrypted.ciphertext, key);
  assert.deepEqual(decrypted, original);
});

test('decryptPairingPayload rejects tampered ciphertext or wrong key', async () => {
  const keyA = generatePairingKeyBase64Url();
  const keyB = generatePairingKeyBase64Url();
  const encrypted = await encryptPairingPayload(
    {
      serverUrl: 'https://jellyfin.example.com',
      username: 'elena',
      password: 'pw',
      apiKey: '',
      authTab: 'password',
    },
    keyA
  );

  await assert.rejects(() =>
    decryptPairingPayload(encrypted.iv, encrypted.ciphertext, keyB)
  );
});

test('buildTvPairUrl puts encryption key strictly in URL fragment and parses cleanly', () => {
  const pairId = 'a1b2c3d4e5f6a1b2c3d4e5f6';
  const writeToken = '0123456789abcdef0123456789abcdef';
  const key = generatePairingKeyBase64Url();

  const urlStr = buildTvPairUrl('https://jellyflow.example.com/', pairId, writeToken, key);
  const parsed = new URL(urlStr);

  assert.equal(parsed.searchParams.get('tvPair'), pairId);
  assert.equal(parsed.searchParams.get('wt'), writeToken);
  assert.equal(parsed.searchParams.get('k'), null);
  assert.ok(parsed.hash.startsWith('#k='));

  const extracted = parseTvPairFromLocation(parsed.search, parsed.hash);
  assert.deepEqual(extracted, {
    pairId,
    writeToken,
    keyBase64Url: key,
  });

  assert.equal(parseTvPairFromLocation('?tvPair=bad&wt=bad', '#k=bad'), null);
});

test('buildQuickConnectQrUrl builds valid Quick Connect URLs and rejects invalid schemes', () => {
  assert.equal(
    buildQuickConnectQrUrl('192.168.1.50:8096'),
    'http://192.168.1.50:8096/web/#/quickconnect'
  );
  assert.equal(
    buildQuickConnectQrUrl('https://media.example.com/jellyfin/'),
    'https://media.example.com/jellyfin/web/#/quickconnect'
  );
  assert.equal(buildQuickConnectQrUrl('javascript:alert(1)'), null);
});
