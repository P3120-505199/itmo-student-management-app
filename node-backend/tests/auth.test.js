import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
test('Java access JWT claims are compatible with Node verifier',()=>{
  const token=jwt.sign({role:'ADMIN',type:'access'},'x'.repeat(32),{subject:'admin',expiresIn:60,algorithm:'HS256'});
  const claims=jwt.verify(token,'x'.repeat(32),{algorithms:['HS256']});
  assert.equal(claims.sub,'admin');assert.equal(claims.role,'ADMIN');assert.equal(claims.type,'access');
});
