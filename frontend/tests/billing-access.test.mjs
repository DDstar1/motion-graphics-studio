import test from 'node:test';
import assert from 'node:assert/strict';
import { isPaidGenerationEnabled, isPlatformAdmin } from '../src/lib/server/billing-access.ts';
test('admin render access uses the designated verified email claim', () => {
  assert.equal(isPlatformAdmin({email:'abhuluimendestiny@gmail.com'}),true);
  assert.equal(isPlatformAdmin({email:'ABHULUIMENDESTINY@GMAIL.COM'}),true);
  assert.equal(isPlatformAdmin({email:'other@gmail.com'}),false);
  assert.equal(isPlatformAdmin({}),false);
  assert.equal(isPlatformAdmin({email:'other@gmail.com',user_metadata:{role:'admin',email:'abhuluimendestiny@gmail.com'}}),false);
});

test('billing is off by default and can be restored independently of admin access', (t) => {
  assert.equal(isPaidGenerationEnabled(), process.env.CLIPWEAVE_PAID_GENERATION === 'true');
  const prior = process.env.CLIPWEAVE_PAID_GENERATION;
  t.after(() => {
    if (prior === undefined) delete process.env.CLIPWEAVE_PAID_GENERATION;
    else process.env.CLIPWEAVE_PAID_GENERATION = prior;
  });
  delete process.env.CLIPWEAVE_PAID_GENERATION;
  assert.equal(isPaidGenerationEnabled(), false);
  process.env.CLIPWEAVE_PAID_GENERATION = 'false';
  assert.equal(isPaidGenerationEnabled(), false);
  process.env.CLIPWEAVE_PAID_GENERATION = 'true';
  assert.equal(isPaidGenerationEnabled(), true);
  assert.equal(isPlatformAdmin({ email: 'user@example.com' }), false);
});
