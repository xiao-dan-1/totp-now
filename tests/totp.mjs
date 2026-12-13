import assert from 'node:assert/strict';
import test from 'node:test';
import { clockAt } from '../src/clock.js';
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

test('the countdown keeps the last second visible until the exact boundary', () => {
  const last = clockAt(29_999, 30);
  assert.equal(last.counter, 0);
  assert.equal(last.secondsLeft, 1);
  assert.equal(last.fraction, 1 / 30_000);
  assert.equal(last.step, 1 / 30);

  const next = clockAt(30_000, 30, last, true);
  assert.equal(next.counter, 1);
  assert.equal(next.secondsLeft, 30);
  assert.equal(next.fraction, 1);
  assert.equal(next.step, 1);
  assert.equal(next.continuous, false);
  assert.equal(next.rollover, true);
});

test('only regular timer ticks animate a continuous countdown', () => {
  const previous = clockAt(1_900, 30);
  assert.equal(clockAt(2_100, 30, previous, true).continuous, true);
  assert.equal(clockAt(2_100, 30, previous).continuous, false);
  assert.equal(clockAt(5_000, 30, previous, true).continuous, false);
});

test('late ticks, manual refreshes and skipped periods do not animate a rollover', () => {
  const previous = clockAt(29_900, 30);
  assert.equal(clockAt(30_399, 30, previous, true).rollover, true);
  assert.equal(clockAt(30_400, 30, previous, true).rollover, false);
  assert.equal(clockAt(30_000, 30, previous).rollover, false);
  const resumed = clockAt(90_000, 30, previous, true);
  assert.equal(resumed.counter, 3);
  assert.equal(resumed.rollover, false);
  assert.equal(resumed.continuous, false);
});

test('a custom period keeps the countdown and code on the same counter', async () => {
  const custom = loadConfig({ periodSeconds: 15 });
  const time = clockAt(15_000, custom.periodSeconds);
  assert.equal(time.counter, 1);
  assert.equal(time.secondsLeft, 15);
  assert.equal(await generateTotp(subtle, key, 15_000, custom), '287082');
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
