import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { decodeBase32, generateTotp } from '../src/totp.js';

const config = loadConfig();
const { subtle } = crypto;
const key = await subtle.importKey(
  'raw', decodeBase32('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'),
  { name: 'HMAC', hash: config.hash }, false, ['sign'],
);

function codeAt(timestampMs) {
  return generateTotp(subtle, key, timestampMs, config);
}

// RFC 6238 Appendix B publishes eight digits. Keep leading zeros in the last six.
for (const [seconds, expected] of [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
]) {
  test(`RFC 6238 SHA-1 at Unix second ${seconds}`, async () => {
    assert.equal(await codeAt(seconds * 1000), expected);
  });
}

test('30-second boundaries match RFC 4226 Appendix D counters 0, 1 and 2', async () => {
  assert.equal(await codeAt(29_999), '755224');
  assert.equal(await codeAt(30_000), '287082');
  assert.equal(await codeAt(59_999), '287082');
  assert.equal(await codeAt(60_000), '359152');
});

test('Base32 accepts mixed case, whitespace and optional padding', () => {
  for (const input of ['MZXW6===', 'MZXW6', ' mz Xw6\n']) {
    assert.deepEqual(decodeBase32(input), new TextEncoder().encode('foo'));
  }
});

test('nonstandard unpadded lengths retain only whole bytes', () => {
  for (const [input, text] of [['MY7', 'f'], ['MZXW67', 'foo'], ['MZXW6YTB7', 'fooba']]) {
    assert.deepEqual(decodeBase32(input), new TextEncoder().encode(text));
  }
});

test('Base32 rejects short input, invalid characters, bad padding and nonzero pad bits', () => {
  for (const input of ['', '  ', 'A', 'M0', 'M1', 'MY!', 'M=Y', 'MY=', 'MY7=====', 'MZ']) {
    assert.throws(() => decodeBase32(input), Error, JSON.stringify(input));
  }
});
