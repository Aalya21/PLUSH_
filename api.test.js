
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

test('PLUSH REST API scenarios', async (t) => {
    const suffix = randomBytes(5).toString('hex');
    const email = `user-${suffix}@example.test`;
    const username = `user_${suffix}`;
    const password = 'Password123';

    const server = createApp({
        adminEmail: `admin-${suffix}@example.test`,
        adminPassword: randomBytes(16).toString('hex')
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));

    const base = `http://127.0.0.1:${server.address().port}/api`;
    let cookie = '';

    async function call(path, method = 'GET', body, session = cookie) {
        const response = await fetch(base + path, {
            method,
            headers: {
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                ...(session ? { Cookie: session } : {})
            },
            body: body ? JSON.stringify(body) : undefined
        });

        const data = await response.json();

        return {
            status: response.status,
            ...data,
            cookie: response.headers.get('set-cookie')?.split(';')[0]
        };
    }

    await t.test('reject unauthorized access', async () => {
        const result = await call('/posts');
        assert.equal(result.status, 401);
    });

    await t.test('reject invalid registration', async () => {
        const result = await call('/auth/register', 'POST', {
            email: 'invalid-email',
            password: '123',
            username: 'ab'
        });

        assert.equal(result.status, 400);
    });

    await t.test('register and identify user', async () => {
        const result = await call('/auth/register', 'POST', {
            email,
            password,
            username,
            display_name: 'PLUSH User'
        });

        assert.equal(result.status, 201);
        assert.ok(result.cookie);
        cookie = result.cookie;

        const current = await call('/auth/me');
        assert.equal(current.status, 200);
    });

    await t.test('reject duplicate registration', async () => {
        const result = await call('/auth/register', 'POST', {
            email,
            password,
            username: `other_${suffix}`
        });

        assert.equal(result.status, 409);
    });

    await t.test('reject incorrect password', async () => {
        const result = await call('/auth/login', 'POST', {
            email,
            password: 'WrongPassword123'
        }, '');

        assert.equal(result.status, 401);
    });

    await t.test('reject empty publication', async () => {
        const result = await call('/posts', 'POST', {
            content: ''
        });

        assert.equal(result.status, 400);
    });

    await t.test('create publication', async () => {
        const result = await call('/posts', 'POST', {
            content: 'My first PLUSH publication!'
        });

        assert.equal(result.status, 201);
        assert.equal(result.data.content, 'My first PLUSH publication!');
    });

    await t.test('get publications feed', async () => {
        const result = await call('/posts');

        assert.equal(result.status, 200);
        assert.ok(Array.isArray(result.data));
    });

    await t.test('logout and revoke session', async () => {
        const logout = await call('/auth/logout', 'POST');
        assert.equal(logout.status, 200);

        const current = await call('/auth/me');
        assert.equal(current.status, 401);
    });
});
