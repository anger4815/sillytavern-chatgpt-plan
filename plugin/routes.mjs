import { prepareChat } from './chat.mjs';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const usageLimit = 'subscription_sharing_usage_limit_exceeded';
const catalogLifetime = 5 * 60_000;

export function isLocalBrowser(request) {
    if (!loopback.has(request.socket.remoteAddress) || request.get('sec-fetch-site') !== 'same-origin' ||
        !request.session?.csrfToken || !request.user?.profile || !request.is('application/json')) return false;
    const scheme = request.socket.encrypted ? 'https:' : 'http:';
    try {
        const host = request.get('host');
        const url = new URL(`${scheme}//${host}`);
        const port = Number(url.port || (scheme === 'https:' ? 443 : 80));
        return localHosts.has(url.hostname) && url.host === host.toLowerCase() &&
            port === request.socket.localPort && request.get('origin') === url.origin;
    } catch {
        return false;
    }
}

export function registerRoutes(router, { client, ChatGPTError, probeEncryption }) {
    let signingIn;
    let cancelSignIn;
    let accountChange = false;
    let signInError;
    let generation;
    let catalog;
    let accountRevision = 0;
    const restrictions = new Map();
    const error = (code, message, status) => new ChatGPTError(code, message, false, status);

    function asPublicError(cause) {
        return cause instanceof ChatGPTError ? cause.toJSON() : {
            code: 'local_connection_error', message: 'The local ChatGPT connection failed.', status: 500,
        };
    }

    function statusCode(detail) {
        if (detail.code === usageLimit) return 429;
        if (detail.code === 'subscription_sharing_usage_unavailable') return 503;
        if (detail.status >= 400 && detail.status < 600) return detail.status;
        if (detail.code === 'subscription_sharing_user_not_eligible' || detail.code === 'sharing_not_enabled') return 403;
        if (detail.code === 'sign_in_required') return 401;
        if (detail.code === 'connection_busy') return 409;
        return 502;
    }

    function route(path, handler) {
        router.post(path, async (req, res) => {
            res.set('Cache-Control', 'no-store');
            if (!isLocalBrowser(req)) return res.sendStatus(403);
            try {
                await handler(req, res);
            } catch (cause) {
                const detail = asPublicError(cause);
                if (!res.destroyed && !res.writableEnded) res.status(statusCode(detail)).json({ error: detail });
            }
        });
    }

    function invalidateAccount() {
        accountRevision++;
        catalog = undefined;
        signInError = undefined;
        generation?.abort();
    }

    function requireIdle() {
        if (signingIn || accountChange) throw error('connection_busy', 'Finish changing the ChatGPT connection first.', 409);
    }

    async function withAccountChange(operation, res) {
        requireIdle();
        accountChange = true;
        invalidateAccount();
        try {
            await operation();
            res.json({ ok: true });
        } finally {
            accountChange = false;
        }
    }

    async function getModels(session, { refresh = false, signal, revision } = {}) {
        if (!session.sharing) throw error('sign_in_required', 'Sign in and allow ChatGPT plan usage first.', 401);
        if (!refresh && catalog?.profileId === session.profileId && catalog.expiresAt > Date.now()) return catalog.models;
        const models = await client.listModels({ signal });
        if (revision !== accountRevision) throw error('account_changed', 'The active account changed. Reconnect to load its models.', 409);
        catalog = { profileId: session.profileId, models, expiresAt: Date.now() + catalogLifetime };
        return models;
    }

    function currentRestriction(profileId) {
        const detail = restrictions.get(profileId);
        if (detail && detail.until > Date.now()) return detail;
        restrictions.delete(profileId);
    }

    route('/connection', async (_req, res) => {
        const session = await client.getSession();
        const profiles = await client.listProfiles();
        const restriction = currentRestriction(session.profileId);
        // Identity and stable profile labels are safe SDK views. Never return storage records.
        res.json({ session, profiles, signingIn: Boolean(signingIn), ...(signInError && { signInError }), ...(restriction && { restriction: restriction.error }) });
    });

    route('/sign-in', async (req, res) => {
        requireIdle();
        const { profileId, reconsent = false } = req.body || {};
        if ((profileId !== undefined && (typeof profileId !== 'string' || !profileId || profileId.length > 100)) ||
            typeof reconsent !== 'boolean' || (reconsent && !profileId)) {
            throw error('invalid_request', 'Choose a saved account or add a ChatGPT account.', 400);
        }
        invalidateAccount();
        const controller = new AbortController();
        signingIn = (async () => {
            await probeEncryption();
            controller.signal.throwIfAborted();
            await client.signIn({ ...(profileId ? { profileId, reconsent } : { newProfile: true }), signal: controller.signal });
        })().catch((cause) => {
            signInError = controller.signal.aborted ? { code: 'cancelled', message: 'Sign-in cancelled.' } : asPublicError(cause);
        }).finally(() => {
            signingIn = undefined;
            cancelSignIn = undefined;
        });
        cancelSignIn = () => controller.abort();
        res.status(202).json({ ok: true });
    });

    route('/cancel-sign-in', async (_req, res) => {
        cancelSignIn?.();
        res.json({ ok: true });
    });

    route('/select-account', async (req, res) => {
        if (typeof req.body?.profileId !== 'string' || !req.body.profileId) throw error('invalid_request', 'Choose a saved account.', 400);
        await withAccountChange(() => client.selectProfile(req.body.profileId), res);
    });

    route('/sign-out', async (_req, res) => {
        await withAccountChange(() => client.disconnect(), res);
    });

    route('/models', async (req, res) => {
        requireIdle();
        const revision = accountRevision;
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        const session = await client.getSession();
        if (revision !== accountRevision) throw error('account_changed', 'The active account changed. Reconnect to load its models.', 409);
        const models = await getModels(session, { refresh: req.body?.refresh === true, signal: controller.signal, revision });
        res.json({ profileId: session.profileId, models });
    });

    route('/resume-usage', async (_req, res) => {
        const session = await client.getSession();
        if (currentRestriction(session.profileId)?.error.code === usageLimit) restrictions.delete(session.profileId);
        res.json({ ok: true });
    });

    route('/generate', async (req, res) => {
        requireIdle();
        if (generation) throw error('connection_busy', 'Wait for the current SillyTavern reply to finish.', 409);
        let chat;
        try {
            chat = prepareChat(req.body);
        } catch (cause) {
            throw error('invalid_request', cause.message, 400);
        }

        const controller = new AbortController();
        const revision = accountRevision;
        generation = controller;
        res.once('close', () => controller.abort());
        const { profileId, model, input, stream } = chat;
        const send = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
        try {
            const session = await client.getSession();
            controller.signal.throwIfAborted();
            if (!session.sharing) throw error('sign_in_required', 'Sign in and allow ChatGPT plan usage first.', 401);
            if (session.profileId !== profileId) throw error('account_changed', 'The active account changed. Reconnect before sending this chat.', 409);
            const restriction = currentRestriction(profileId);
            if (restriction) return res.status(statusCode(restriction.error)).json({ error: restriction.error });
            const models = await getModels(session, { signal: controller.signal, revision });
            controller.signal.throwIfAborted();
            if (!models.some((entry) => entry.slug === model)) throw error('model_not_found', 'Select a model available to this ChatGPT account.', 400);
            const result = await client.streamResponse({
                model, input, signal: controller.signal,
                onDelta: stream ? (delta) => {
                    if (controller.signal.aborted) return;
                    if (!res.headersSent) {
                        res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' });
                        res.flushHeaders();
                    }
                    send({ delta });
                    res.flush?.();
                } : undefined,
            });
            if (controller.signal.aborted) return;
            if (!result.text.trim()) throw error('no_reply_text', 'ChatGPT finished without a text reply.', 502);
            if (stream) {
                if (!res.headersSent) res.set('Content-Type', 'text/event-stream; charset=utf-8');
                send({ completed: true, ...(res.headersSent ? {} : { text: result.text }) });
                res.end();
            } else {
                res.json({ choices: [{ message: { role: 'assistant', content: result.text } }] });
            }
        } catch (cause) {
            if (controller.signal.aborted) return;
            const detail = asPublicError(cause);
            if (detail.code === usageLimit) restrictions.set(profileId, { error: detail, until: Infinity });
            else if ([429, 503].includes(statusCode(detail))) restrictions.set(profileId, { error: detail, until: Date.now() + 30_000 });
            if (!res.headersSent) return res.status(statusCode(detail)).json({ error: detail });
            send({ error: detail });
            res.end();
        } finally {
            generation = undefined;
        }
    });

    return () => {
        generation?.abort();
        cancelSignIn?.();
    };
}
