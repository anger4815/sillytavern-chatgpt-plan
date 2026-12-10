import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createChatGPT } from '../devkit/packages/local/dist/index.js';
import { createWindowsEncryption } from '../dpapi.mjs';

test('registers SillyTavern with PKCE, persists the host and reuses the issued client ID', {
    skip: process.platform !== 'win32', timeout: 20_000,
}, async (t) => {
    const storageDir = await mkdtemp(join(tmpdir(), 'sillytavern-siwc-test-'));
    t.after(async () => {
        for (const filename of await readdir(storageDir)) await unlink(join(storageDir, filename));
        await rmdir(storageDir);
    });
    const auth = 'https://auth.openai.com';
    const issuedClient = 'oaiapp_fixture';
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const kid = 'fixture-key';
    const jwk = { ...await exportJWK(publicKey), kid, alg: 'RS256', use: 'sig' };
    const realFetch = globalThis.fetch;
    const attempts = [];
    const exchanges = [];

    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const address = String(url);
        if (address.startsWith('http://127.0.0.1:')) return realFetch(url, options);
        if (address === `${auth}/.well-known/openid-configuration`) {
            return Response.json({ issuer: auth, authorization_endpoint: `${auth}/fixture-authorize`,
                jwks_uri: `${auth}/fixture-keys`, token_endpoint: `${auth}/fixture-token` });
        }
        if (address === `${auth}/fixture-keys`) return Response.json({ keys: [jwk] });
        if (address === `${auth}/fixture-token`) {
            const params = options.body;
            const attempt = attempts.at(-1);
            exchanges.push(params.get('client_id'));
            assert.equal(params.get('client_id'), issuedClient);
            assert.equal(params.get('redirect_uri'), attempt.get('redirect_uri'));
            assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('base64url'), attempt.get('code_challenge'));
            const id = await new SignJWT({ email: 'fixture@example.invalid', nonce: attempt.get('nonce') })
                .setProtectedHeader({ alg: 'RS256', kid }).setIssuer(auth).setAudience(issuedClient)
                .setSubject('fixture-subject').setIssuedAt().setExpirationTime('1h').sign(privateKey);
            return Response.json({ id_token: id, access_token: 'mock-access-secret', refresh_token: 'mock-refresh-secret',
                scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', token_type: 'Bearer', expires_in: 3600 });
        }
        assert.fail(`Unexpected SDK request to ${address}`);
    });

    const config = {
        appName: 'SillyTavern', appId: 'sillytavern', sendHostId: true, redirectPort: 0,
        credentialEncryption: createWindowsEncryption(), storageDir,
        openBrowser: async (url) => {
            const authorize = new URL(url);
            assert.equal(authorize.origin, auth);
            const params = authorize.searchParams;
            attempts.push(params);
            const callback = new URL(params.get('redirect_uri'));
            assert.equal(callback.hostname, '127.0.0.1');
            assert.equal(callback.pathname, '/auth/callback');
            assert.equal(params.get('code_challenge_method'), 'S256');
            assert.match(params.get('ext_agent_host_id'), /^urn:uuid:/);
            assert.ok(params.get('scope').split(' ').includes('chatgpt.tokens.use.direct'));
            assert.equal(params.get('resource'), 'https://api.openai.com/v1');
            callback.searchParams.set('state', params.get('state'));
            callback.searchParams.set('code', 'fixture-code');
            if (attempts.length === 1) callback.searchParams.set('client_id', issuedClient);
            assert.equal((await realFetch(callback)).status, 200);
        },
    };

    const first = await createChatGPT(config).signIn();
    assert.equal(first.sharing, true);
    assert.equal(first.identity.email, 'fixture@example.invalid');
    assert.equal(attempts[0].get('client_id'), 'dynamic_agent_client');
    assert.equal(attempts[0].get('agent_name_hint'), 'SillyTavern');
    const restarted = createChatGPT(config);
    assert.equal((await restarted.getSession()).profileId, first.profileId);
    await restarted.signIn({ profileId: first.profileId });
    assert.equal(attempts[1].get('client_id'), issuedClient);
    assert.equal(attempts[1].has('agent_name_hint'), false);
    assert.equal(attempts[1].get('ext_agent_host_id'), attempts[0].get('ext_agent_host_id'));
    assert.notEqual(attempts[1].get('state'), attempts[0].get('state'));
    assert.deepEqual(exchanges, [issuedClient, issuedClient]);
    for (const file of await readdir(storageDir)) {
        assert.doesNotMatch(await readFile(join(storageDir, file), 'utf8'), /mock-(access|refresh)-secret/);
    }
});
