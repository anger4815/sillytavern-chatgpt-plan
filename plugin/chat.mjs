const roles = new Map([
    ['system', 'developer'], ['developer', 'developer'], ['user', 'user'], ['assistant', 'assistant'],
]);

export function prepareChat(body) {
    if (typeof body?.model !== 'string' || !body.model || body.model.length > 200 ||
        typeof body.profileId !== 'string' || !body.profileId || typeof body.stream !== 'boolean' ||
        !Array.isArray(body.messages) || Object.keys(body).some((key) => !['profileId', 'model', 'stream', 'messages'].includes(key))) {
        throw new TypeError('Select a connected ChatGPT account and model, then send a SillyTavern chat.');
    }

    let bytes = 0;
    const input = [];
    for (const message of body.messages) {
        const role = roles.get(message?.role);
        if (message?.role === 'tool' || (message?.tool_calls && !message.content)) continue;
        if (!role) throw new TypeError('The chat contains an unsupported message role.');

        // Older chats can contain attachment metadata or historic tool calls. Keep only their visible text.
        let content = message.content;
        if (Array.isArray(content)) {
            content = content.filter((part) => part?.type === 'text' && typeof part.text === 'string')
                .map((part) => part.text).join('\n');
        }
        if (typeof content !== 'string') throw new TypeError('ChatGPT Plan Usage supports text messages.');
        if (!content.trim()) continue;
        if (typeof message.name === 'string' && message.name.trim()) content = `${message.name.trim()}: ${content}`;
        bytes += Buffer.byteLength(content);
        if (bytes > 2 * 1024 * 1024) throw new TypeError('The chat is too large. Reduce the context size in SillyTavern.');
        input.push({ role, content });
    }
    if (!input.length) throw new TypeError('The SillyTavern chat contains no text.');
    return { profileId: body.profileId, model: body.model, stream: body.stream, input };
}
