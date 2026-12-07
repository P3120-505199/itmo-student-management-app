import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'j'.repeat(32);
process.env.INTERNAL_SERVICE_TOKEN = 'i'.repeat(32);
const { requireUser, extractAccessToken } = await import('../../src/auth.js');

const sign = (claims = {}) => jwt.sign({ role: 'ADMIN', type: 'access', ...claims }, process.env.JWT_SECRET,
  { subject: 'admin', expiresIn: 60, algorithm: 'HS256' });

test('accepts the access JWT issued by Java (Bearer and cookie)', async () => {
  const token = sign();
  const viaHeader = await requireUser({ headers: { authorization: `Bearer ${token}` } }, ['ADMIN']);
  assert.equal(viaHeader.user.username, 'admin');
  const viaCookie = await requireUser({ headers: { cookie: `a=b; access_token=${encodeURIComponent(token)}` } });
  assert.equal(viaCookie.user.role, 'ADMIN');
  assert.equal(extractAccessToken({ headers: {} }.headers), '');
});

test('rejects refresh tokens, wrong secret and insufficient role', async () => {
  await assert.rejects(requireUser({ headers: { authorization: `Bearer ${sign({ type: 'refresh' })}` } }), { status: 401 });
  const forged = jwt.sign({ role: 'ADMIN', type: 'access' }, 'x'.repeat(32), { subject: 'a', expiresIn: 60 });
  await assert.rejects(requireUser({ headers: { authorization: `Bearer ${forged}` } }), { status: 401 });
  await assert.rejects(requireUser({ headers: {} }), { status: 401 });
  await assert.rejects(requireUser({ headers: { authorization: `Bearer ${sign({ role: 'USER' })}` } }, ['ADMIN']), { status: 403 });
});
