import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { ChatGPTError } from '../devkit/packages/local/dist/index.js';
import { createWindowsEncryption } from '../dpapi.mjs';
import { registerRoutes } from '../routes.mjs';

async function fixture(t, methods = {}) {
    const app = express();
    const calls = [];
    let session = { sharing: true, status: 'connected', profileId: 'a', profileLabel: 'Connection A' };
    const client = {
        getSession: async () => session,
        listProfiles: async () => [{ id: 'a', status: session.status }],
        listModels: async () => [{ slug: 'available', displayName: 'Available' }],
        selectProfile: async (id) => { session = { ...session, profileId: id }; },
        disconnect: async () => { session = { ...session, status: 'disconnected', sharing: false }; },
        streamResponse: async (request) => {
            calls.push(request);
            request.onDelta?.('Hallo ');
            request.onDelta?.('世界');
            return { text: 'Hallo 世界' };
        },
        ...methods,
    };
    app.use(express.json(), (req, _res, next) => {
        req.user = { profile: {} };
        if (req.get('X-CSRF-Token') === 'fixture') req.session = { csrfToken: 'fixture' };
        next();
    });
    const router = express.Router();
    const shutdown = registerRoutes(router, { client, ChatGPTError, probeEncryption: async () => {} });
    app.use('/api/plugins/chatgpt-plan', router);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { shutdown(); server.closeAllConnections(); server.close(); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (path, body = {}, headers = {}, signal) => fetch(`${origin}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'fixture', 'Sec-Fetch-Site': 'same-origin', Origin: origin, ...headers },
        body: JSON.stringify(body), signal,
    });
    const request = (body = {}, signal) => post('/api/plugins/chatgpt-plan/generate', {
        profileId: 'a', model: 'available', stream: false, messages: [{ role: 'user', content: 'Hello' }], ...body,
    }, {}, signal);
    return { calls, post, request };
}

test('converts ordered SillyTavern prompts and history, and handles both display modes', async (t) => {
    const { calls, request } = await fixture(t);
    const messages = [
        { role: 'system', content: 'Character background' },
        { role: 'assistant', name: 'A', content: 'Example reply' },
        { role: 'system', content: 'In-chat author note' },
        { role: 'tool', content: 'old tool output' },
        { role: 'user', name: 'B', content: [{ type: 'text', text: 'Continue' }, { type: 'image_url', image_url: { url: 'https://example.test' } }] },
    ];
    const streamed = await request({ messages, stream: true });
    assert.match(streamed.headers.get('content-type'), /^text\/event-stream/);
    assert.deepEqual((await streamed.text()).trim().split('\n\n').map((line) => JSON.parse(line.slice(6))), [
        { delta: 'Hallo ' }, { delta: '世界' }, { completed: true },
    ]);
    assert.deepEqual(calls[0].input, [
        { role: 'developer', content: 'Character background' },
        { role: 'assistant', content: 'A: Example reply' },
        { role: 'developer', content: 'In-chat author note' },
        { role: 'user', content: 'B: Continue' },
    ]);
    assert.equal((await (await request()).json()).choices[0].message.content, 'Hallo 世界');
});

test('requires a local browser session and an account-specific model', async (t) => {
    const { calls, post, request } = await fixture(t);
    const base = '/api/plugins/chatgpt-plan';
    for (const headers of [{ Origin: 'https://example.test' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'X-CSRF-Token': '' }]) {
        assert.equal((await post(`${base}/connection`, {}, headers)).status, 403);
    }
    assert.equal((await post('/v1/responses')).status, 404);
    assert.equal((await request({ model: 'unavailable' })).status, 400);
    assert.equal((await request({ profileId: 'b' })).status, 409);
    assert.equal((await request({ baseURL: 'https://example.test' })).status, 400);
    assert.equal(calls.length, 0);
    assert.deepEqual((await (await post(`${base}/models`)).json()).models, [{ slug: 'available', displayName: 'Available' }]);
    assert.equal((await post(`${base}/sign-out`)).status, 200);
    assert.equal((await request()).status, 401);
});

test('passes late quota errors to SillyTavern, pauses new requests and never retries', async (t) => {
    let calls = 0;
    const { post, request } = await fixture(t, {
        streamResponse: async ({ onDelta }) => {
            calls++;
            onDelta?.('partial');
            throw new ChatGPTError('subscription_sharing_usage_limit_exceeded', 'Usage limit reached.', false, 200, { requestId: 'req_fixture' });
        },
    });
    const stream = await (await request({ stream: true })).text();
    assert.match(stream, /partial/);
    assert.match(stream, /subscription_sharing_usage_limit_exceeded/);
    assert.match(stream, /req_fixture/);
    assert.doesNotMatch(stream, /completed/);
    assert.equal((await request()).status, 429);
    assert.equal(calls, 1);
    await post('/api/plugins/chatgpt-plan/resume-usage');
    assert.equal((await request()).status, 429);
    assert.equal(calls, 2);
});

test('cancels the upstream generation when the browser disconnects', { timeout: 5000 }, async (t) => {
    const stopped = Promise.withResolvers();
    const { request } = await fixture(t, {
        streamResponse: ({ signal, onDelta }) => new Promise((resolve) => {
            signal.addEventListener('abort', () => { stopped.resolve(); resolve({ text: 'partial' }); }, { once: true });
            onDelta('partial');
        }),
    });
    const controller = new AbortController();
    const response = await request({ stream: true }, controller.signal);
    assert.equal(response.status, 200);
    controller.abort();
    await stopped.promise;
});

test('uses DPAPI CurrentUser for Unicode credentials', { skip: process.platform !== 'win32' }, async () => {
    const dpapi = createWindowsEncryption();
    const plaintext = 'test-only credential·凭据';
    const encrypted = await dpapi.encrypt(plaintext);
    assert.ok(encrypted.length > 0);
    assert.equal(encrypted.includes(Buffer.from(plaintext, 'utf8')), false);
    assert.equal(await dpapi.decrypt(encrypted), plaintext);
    await assert.rejects(dpapi.decrypt(Buffer.from('corrupt')));
});
