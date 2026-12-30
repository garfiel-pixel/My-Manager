import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeApi } from '../src/router.js';

test('landing selection is coarse, independent of user headers and not cached', async () => {
  const url = new URL('https://example.org/api/landing-region');
  for (const country of ['JM', 'CA', 'US', undefined]) {
    const req = new Request(url, { headers: { 'CF-IPCountry': 'JM' } });
    if (country) {
      req.cf = { country };
    }
    const res = await routeApi(req, {}, url);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await res.json(), { region: country === 'JM' ? 'jm' : 'intl' });
  }
});
