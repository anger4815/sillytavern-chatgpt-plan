import { getEventSourceStream } from '/scripts/sse-stream.js';

const api = '/api/plugins/chatgpt-plan';
const title = 'ChatGPT 订阅额度';
const usageLimit = 'subscription_sharing_usage_limit_exceeded';
const reconnectErrors = new Set([usageLimit, 'subscription_sharing_usage_unavailable', 'sign_in_required', 'account_changed']);

function planError(detail) {
    const message = detail?.message || 'ChatGPT 订阅额度请求失败。';
    const error = new Error(detail?.requestId ? `${message} 请求 ID ${detail.requestId}` : message);
    error.code = detail?.code;
    return error;
}

export function createConnection({ settings, apiPanel, headers, setModel, reconnect, useForChat, showWelcome }) {
    const lifetime = new AbortController();
    const picker = settings.querySelector('#siwc_account');
    const statusText = settings.querySelector('#siwc_status');
    const modelPicker = apiPanel.querySelector('#model_siwc_select');
    const button = (name) => settings.querySelector(`#siwc_${name}`);
    let connection;
    let busy = false;

    const withLifetime = (signal) => signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;

    async function post(path, body = {}, signal = lifetime.signal) {
        const response = await fetch(`${api}${path}`, {
            method: 'POST', headers: headers(), body: JSON.stringify(body), signal,
            credentials: 'same-origin', mode: 'same-origin', cache: 'no-store',
        });
        if (response.ok) return response;
        const data = await response.json().catch(() => ({}));
        if (response.status === 404) throw new Error('本地 SIWC 后端未加载。请运行 Install.ps1，启用 enableServerPlugins 后重启酒馆。');
        if (response.status === 403 && !data.error) throw new Error('本地 SIWC 后端拒绝了连接。请通过本机回环地址打开酒馆。');
        throw planError(data.error);
    }

    function showError(error) {
        if (lifetime.signal.aborted || error.name === 'AbortError' || error.code === 'cancelled') return;
        statusText.textContent = error.message;
        toastr.error(error.message, title, { escapeHtml: true });
    }

    function updateButtons() {
        const profile = connection?.profiles.find((item) => item.id === picker.value);
        const session = connection?.session;
        const locked = !connection || busy || connection.signingIn;
        picker.disabled = locked;
        button('signin').disabled = Boolean(locked || profile?.requiresNewRegistration);
        button('select').disabled = Boolean(locked || !profile || profile.pending || profile.id === session?.profileId);
        button('consent').disabled = Boolean(locked || !profile || profile.sharing || profile.requiresNewRegistration);
        button('signout').disabled = locked || session?.status !== 'connected';
        button('use_for_chat').disabled = locked || !session?.sharing;
        button('resume').disabled = locked;
    }

    function render(status) {
        const { session, profiles, signingIn, signInError, restriction } = status;
        const selected = connection?.session.profileId === session.profileId ? picker.value : session.profileId;
        connection = status;
        picker.replaceChildren(new Option('添加 ChatGPT 账户', ''));
        for (const profile of profiles) {
            const label = profile.identity?.email ? `${profile.identity.email} · ${profile.label}` : profile.label;
            picker.add(new Option(label, profile.id));
        }
        picker.value = selected === '' || profiles.some((profile) => profile.id === selected) ? selected : session.profileId || '';
        button('cancel').hidden = !signingIn;
        button('resume').hidden = restriction?.code !== usageLimit;
        apiPanel.querySelector('#siwc_using').hidden = !session.sharing;
        const identity = [session.identity?.name, session.identity?.email, session.profileLabel].filter(Boolean).join(' · ');
        const descriptions = {
            disconnected: '尚未登录 ChatGPT。',
            connecting: '请在系统浏览器中完成授权。',
            connected: session.sharing ? `已连接 ${identity}` : `已连接 ${identity}。请授权使用订阅额度。`,
            reauth_required: '请重新登录以恢复 ChatGPT 连接。',
        };
        const notice = signingIn ? descriptions.connecting : descriptions[session.status];
        statusText.textContent = [notice, (signInError || restriction || session.error)?.message].filter(Boolean).join(' ');
        updateButtons();
    }

    async function readStatus(signal = lifetime.signal) {
        const status = await (await post('/connection', {}, signal)).json();
        signal.throwIfAborted();
        render(status);
        return status;
    }

    async function signIn(profileId, reconsent = false) {
        await post('/sign-in', { ...(profileId && { profileId }), reconsent }, AbortSignal.timeout(10_000));
        try {
            let status = await readStatus();
            while (status.signingIn) {
                await new Promise((resolve) => setTimeout(resolve, 1200));
                status = await readStatus();
            }
            if (status.signInError) throw planError(status.signInError);
            if (status.session.sharing && !localStorage.getItem('sillytavern.siwc.welcomed')) {
                localStorage.setItem('sillytavern.siwc.welcomed', 'true');
                await showWelcome();
            }
            if (!lifetime.signal.aborted) reconnect();
        } finally {
            if (lifetime.signal.aborted) {
                await post('/cancel-sign-in', {}, AbortSignal.timeout(3000)).catch(() => {});
            }
        }
    }

    function bind(name, handler) {
        const element = button(name);
        element.addEventListener('click', async (event) => {
            const cancel = name === 'cancel';
            if (!event.isTrusted || element.disabled || (busy && !cancel)) return;
            if (!cancel) busy = true;
            updateButtons();
            try {
                await handler(picker.value);
            } catch (error) {
                showError(error);
            } finally {
                if (!cancel) busy = false;
                updateButtons();
            }
        }, { signal: lifetime.signal });
    }

    picker.addEventListener('change', updateButtons, { signal: lifetime.signal });
    modelPicker.addEventListener('change', () => setModel(modelPicker.value), { signal: lifetime.signal });
    bind('signin', signIn);
    bind('consent', (id) => signIn(id, true));
    bind('cancel', async () => { await post('/cancel-sign-in'); });
    bind('select', async (profileId) => {
        await post('/select-account', { profileId });
        await readStatus();
        reconnect();
    });
    bind('signout', async () => {
        try {
            await post('/sign-out');
        } finally {
            await readStatus();
            reconnect();
        }
    });
    bind('resume', async () => {
        await post('/resume-usage');
        await readStatus();
        reconnect();
    });
    bind('use_for_chat', useForChat);

    async function refresh() {
        try {
            await readStatus();
        } catch (error) {
            if (!lifetime.signal.aborted) statusText.textContent = error.message;
        }
    }

    async function checkConnection({ signal, preferredModel }) {
        const requestSignal = withLifetime(signal);
        modelPicker.replaceChildren(new Option('选择模型', ''));
        try {
            const status = await readStatus(requestSignal);
            if (!status.session.sharing || status.signingIn) return false;
            const { models, profileId } = await (await post('/models', { refresh: true }, requestSignal)).json();
            requestSignal.throwIfAborted();
            if (profileId !== connection?.session.profileId) throw new Error('ChatGPT 账户已切换，请重新连接后选择模型。');
            for (const model of models) modelPicker.add(new Option(model.displayName, model.slug));
            const model = models.find((entry) => entry.slug === preferredModel) ?? models[0];
            modelPicker.value = model?.slug || '';
            setModel(modelPicker.value);
            if (!model) statusText.textContent = '此账户没有可用模型。';
            return Boolean(model);
        } catch (error) {
            if (!requestSignal.aborted) statusText.textContent = error.message;
            return false;
        }
    }

    async function generate({ messages, model, stream, signal, refreshStatus }) {
        const requestSignal = withLifetime(signal);
        const fail = (error) => {
            if (!requestSignal.aborted) {
                showError(error);
                if (reconnectErrors.has(error.code)) refreshStatus();
            }
            throw error;
        };

        try {
            const session = connection?.session;
            if (!session?.sharing || !session.profileId || !model) throw new Error('请连接 ChatGPT 账户，并在 API 连接中选择可用模型。');
            const response = await post('/generate', { messages, model, stream, profileId: session.profileId }, requestSignal);
            if (!stream) return await response.json();
            const reader = response.body.pipeThrough(getEventSourceStream()).getReader();
            return async function* streamData() {
                let text = '';
                const state = { reasoning: '', images: [], signature: '', toolSignatures: {} };
                try {
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) throw new Error('ChatGPT 的流式回复提前结束。');
                        const event = JSON.parse(value.data);
                        if (event.error) throw planError(event.error);
                        if (event.completed) {
                            if (!text && event.text) yield { text: event.text, swipes: [], toolCalls: [], state };
                            return;
                        }
                        text += event.delta;
                        yield { text, swipes: [], toolCalls: [], state };
                    }
                } catch (error) {
                    if (!requestSignal.aborted) fail(error);
                } finally {
                    await reader.cancel().catch(() => {});
                }
            };
        } catch (error) {
            return fail(error);
        }
    }

    return { checkConnection, generate, refresh, dispose: () => lifetime.abort() };
}
