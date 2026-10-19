const test = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimit } = require('../rate-limit');
function attempt(limiter, ip = '127.0.0.1') {
  const result = {};
  const res = { set(key, value) { result[key] = value; }, status(code) { result.status = code; return this; }, render() {} };
  limiter({ ip }, res, () => { result.allowed = true; });
  return result;
}
test('rate limiting blocks repeated attempts, isolates addresses and expires', () => {
  let time = 0;
  const limiter = createRateLimit({ limit: 2, windowMs: 1000, now: () => time });
  assert.ok(attempt(limiter).allowed);
  assert.ok(attempt(limiter).allowed);
  assert.equal(attempt(limiter).status, 429);
  assert.equal(attempt(limiter)['Retry-After'], '1');
  assert.ok(attempt(limiter, 'other').allowed);
  time = 1000;
  assert.ok(attempt(limiter).allowed);
});
test('limiter bounds memory without evicting active blocked addresses', () => {
  let time = 0;
  const limiter = createRateLimit({ limit: 1, windowMs: 1000, maxKeys: 1, now: () => time });
  assert.ok(attempt(limiter).allowed);
  assert.equal(attempt(limiter, 'other').status, 429);
  assert.equal(attempt(limiter).status, 429);
  time = 1000;
  assert.ok(attempt(limiter, 'other').allowed);
});
