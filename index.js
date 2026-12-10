import { main_api } from '/script.js';
import * as chatCompletion from '/scripts/openai.js';
import { createConnection } from './connection.js';

const source = 'chatgpt-plan';
const extensionPath = new URL('.', import.meta.url);
const name = extensionPath.pathname.slice('/scripts/extensions/'.length, -1);
let cleanup;

export async function activate() {
    if (cleanup) return;
    const { getRequestHeaders, renderExtensionTemplateAsync, Popup } = SillyTavern.getContext();
    const bridgeReady = typeof chatCompletion.registerChatGPTPlanSource === 'function';
    const html = await renderExtensionTemplateAsync(name, 'settings', {
        bridgeReady,
        buttonIcon: new URL('chatgpt-button-white-21.svg', extensionPath).pathname,
    });
    if (cleanup || document.getElementById('siwc_extension')) return;
    const elements = $(html);
    const settings = elements.filter('#siwc_extension')[0];
    const apiPanel = elements.filter('#siwc_connection_panel')[0];
    document.getElementById('extensions_settings2').append(settings);
    cleanup = () => settings.remove();

    if (!bridgeReady) return;

    const sourcePicker = document.getElementById('chat_completion_source');
    const option = new Option('ChatGPT Plan Usage', source);
    sourcePicker.querySelector('optgroup').append(option);
    sourcePicker.after(apiPanel);

    const connection = createConnection({
        settings, apiPanel, headers: getRequestHeaders,
        setModel: chatCompletion.setChatGPTPlanModel,
        reconnect: () => {
            if (main_api === 'openai' && sourcePicker.value === source) $('#api_button_openai').trigger('click');
        },
        useForChat: () => {
            if (main_api !== 'openai') $('#main_api').val('openai').trigger('change');
            $(sourcePicker).val(source).trigger('change');
            document.querySelector('#API-status-top.closedIcon')?.click();
        },
        showWelcome: () => Popup.show.text('正在使用 ChatGPT 订阅额度', '符合资格的酒馆文本请求将使用你的 ChatGPT 订阅额度或点数。你可以在 ChatGPT 设置中查看并管理用量。'),
    });
    apiPanel.querySelector('#siwc_open_extension').addEventListener('click', () => {
        document.querySelector('#extensions-settings-button .closedIcon')?.click();
        if (settings.querySelector('.inline-drawer-icon').classList.contains('down')) {
            settings.querySelector('.inline-drawer-toggle').click();
        }
    });

    const unregister = chatCompletion.registerChatGPTPlanSource(connection);
    cleanup = () => {
        connection.dispose();
        option.remove();
        apiPanel.remove();
        settings.remove();
        unregister();
    };
    if (main_api !== 'openai' || sourcePicker.value !== source) void connection.refresh();
}

export function deactivate() {
    cleanup?.();
    cleanup = undefined;
}
