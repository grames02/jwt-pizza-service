const request = require('supertest');
const app = require('../service');

const testUser = { name: 'pizza diner', email: 'reg@test.com', password: 'Passw0rd123' };
const newUser = { name: 'new pizza diner', email: 'newreg@test.com', password: 'Passw0rd123' };


beforeAll(async () => {
  testUser.email = Math.random().toString(36).substring(2, 12) + '@test.com';
  const registerRes = await request(app).post('/api/auth').send(testUser);
  testUserAuthToken = registerRes.body.token;
  expectValidJwt(testUserAuthToken);
});

test('login', async () => {
  const loginRes = await request(app).put('/api/auth').send(testUser);
  expect(loginRes.status).toBe(200);
  expectValidJwt(loginRes.body.token);

  const expectedUser = { ...testUser, roles: [{ role: 'diner' }] };
  delete expectedUser.password;
  expect(loginRes.body.user).toMatchObject(expectedUser);
});

test('register', async () => {
  const registerRes = await request(app).post('/api/auth').send(newUser);
  expect(registerRes.status).toBe(200);
  expectValidJwt(registerRes.body.token);

  const expectedUser = { ...newUser, roles: [{ role: 'diner' }] };
  delete expectedUser.password;
  expect(registerRes.body.user).toMatchObject(expectedUser);

});

test('logout', async () => {
  const logoutRes = await request(app)
    .delete('/api/auth')
    .set('Authorization', `Bearer ${testUserAuthToken}`);
  expect(logoutRes.status).toBe(200);

});

test('authToken', async () => {
  const authRes = await request(app)
    .delete('/api/auth')
    .set('Authorization', `Bearer ${testUserAuthToken}`);

  expect(authRes.status).toBe(401);
  expect(authRes.body.message).toBe('unauthorized');
});

test('register rejects weak password', async () => {
  const weakUser = { name: 'weak', email: Math.random().toString(36).substring(2, 12) + '@test.com', password: 'a' };
  const res = await request(app).post('/api/auth').send(weakUser);
  expect(res.status).toBe(400);

  const noDigit = await request(app).post('/api/auth').send({ ...weakUser, password: 'onlyletters' });
  expect(noDigit.status).toBe(400);
});

test('login locks out after repeated failures', async () => {
  const email = Math.random().toString(36).substring(2, 12) + '@test.com';
  for (let i = 0; i < 5; i++) {
    const res = await request(app).put('/api/auth').send({ email, password: 'wrongPass1' });
    expect(res.status).toBe(404);
  }
  const lockedRes = await request(app).put('/api/auth').send({ email, password: 'wrongPass1' });
  expect(lockedRes.status).toBe(429);
});

test('error responses do not include stack traces', async () => {
  const res = await request(app).put('/api/auth').send({ email: 'nobody@test.com', password: 'wrongPass1' });
  expect(res.body.stack).toBeUndefined();
});

function expectValidJwt(potentialJwt) {
  expect(potentialJwt).toMatch(/^[a-zA-Z0-9\-_]*\.[a-zA-Z0-9\-_]*\.[a-zA-Z0-9\-_]*$/);
}