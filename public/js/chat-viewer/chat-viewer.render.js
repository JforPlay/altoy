import { createImgElement, dataForToyUrl, IMG_FALLBACKS } from '../utils.js';
import { colorRuns } from './chat-viewer.script.js';

export function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

export function button(className, text) {
    const node = el('button', className, text);
    node.type = 'button';
    return node;
}

export function avatarNode(src, name, className = 'chat-avatar') {
    if (src) return createImgElement(src, name || '', { className, fallback: IMG_FALLBACKS.DEFAULT });
    const tile = el('span', `${className} chat-avatar--letter`, String(name || '?').trim().charAt(0));
    tile.setAttribute('aria-hidden', 'true');
    return tile;
}

export function handleNode(handle) {
    return el('span', 'chat-handle', `@${handle}`);
}

export function appendHighlighted(parent, text, query) {
    const value = String(text ?? '');
    const q = String(query || '').trim();
    if (!q) {
        parent.append(value);
        return;
    }
    const lower = value.toLowerCase();
    const needle = q.toLowerCase();
    let at = 0;
    for (let hit = lower.indexOf(needle); hit !== -1; hit = lower.indexOf(needle, at)) {
        parent.append(value.slice(at, hit), el('mark', '', value.slice(hit, hit + needle.length)));
        at = hit + needle.length;
    }
    parent.append(value.slice(at));
}

/**
 * ponytail: marks match within one color run, so a query spanning a tag edge gets no <mark> (the bubble still
 * takes the hit ring); match on plainText offsets if that ever matters.
 */
function appendRich(parent, text, query) {
    for (const run of colorRuns(text)) {
        if (!run.color) {
            appendHighlighted(parent, run.text, query);
            continue;
        }
        const span = el('span', 'chat-color');
        span.style.setProperty('--chat-ink', run.color);
        appendHighlighted(span, run.text, query);
        parent.append(span);
    }
}

export function chatRowNode(chat) {
    const row = button('chat-row');
    row.dataset.chat = chat.key;
    row.setAttribute('aria-pressed', 'false');
    const top = el('span', 'chat-row-top');
    top.append(el('b', 'chat-row-name', chat.name));
    if (chat.handle) top.append(handleNode(chat.handle));
    top.append(el('span', 'chat-row-count', `${chat.storyCount}화`));
    const body = el('span', 'chat-row-body');
    body.append(top, el('span', 'chat-row-preview', chat.preview));
    row.append(avatarNode(chat.icon, chat.name), body);
    return row;
}

export function storyTabNodes(stories, activeId) {
    return Object.entries(stories).map(([id, story]) => {
        const tab = button('chat-tab', story.name || `스토리 ${id}`);
        tab.dataset.story = id;
        tab.setAttribute('role', 'tab');
        const on = id === activeId;
        tab.classList.toggle('is-active', on);
        tab.setAttribute('aria-selected', String(on));
        return tab;
    });
}

export function unlockNode(story) {
    const p = el('p', 'chat-unlock');
    p.append(el('strong', '', '해금 조건'), ` ${story.unlock_desc || '-'}`);
    if (story.trigger_type === 2 && story.trigger_param) {
        p.append(' · ', el('strong', '', '요구 호감도'), ` ${story.trigger_param}`);
    }
    return p;
}

export function endNode() {
    return el('div', 'chat-end', '대화 종료');
}

export function lineNode(line, who, ctx) {
    switch (line.type) {
        case 1: return bubbleNode(line, who, ctx);
        case 3: return el('div', 'chat-envelope', '세뱃돈을 탭하여 확인');
        case 4: return stickerNode(line, who, ctx);
        case 5: {
            const node = el('div', 'chat-system');
            appendRich(node, line.param, ctx.query);
            return node;
        }
        default: return null;
    }
}

function textNode(line, query) {
    const p = el('p', 'chat-text');
    appendRich(p, line.param, query);
    return p;
}

function bubbleNode(line, who, ctx) {
    if (who.role === 'player') {
        const msg = el('div', 'chat-msg chat-msg--player');
        const bubble = el('div', 'chat-bubble');
        bubble.append(textNode(line, ctx.query));
        msg.append(bubble);
        return msg;
    }
    if (who.role === 'narrator') {
        const msg = el('div', 'chat-msg chat-msg--narrator');
        if (who.name) msg.append(el('p', 'chat-speaker', who.name));
        msg.append(textNode(line, ctx.query));
        return msg;
    }
    const msg = el('div', 'chat-msg chat-msg--character');
    if (ctx.continued) msg.classList.add('is-cont');
    const bubble = el('div', 'chat-bubble');
    if (!ctx.continued) {
        const speaker = el('p', 'chat-speaker', who.name);
        if (who.handle) speaker.append(handleNode(who.handle));
        bubble.append(speaker);
    }
    bubble.append(textNode(line, ctx.query));
    msg.append(avatarNode(who.icon, who.name), bubble);
    return msg;
}

function stickerNode(line, who, ctx) {
    const mine = who.role === 'player';
    const msg = el('div', `chat-msg ${mine ? 'chat-msg--player' : 'chat-msg--character'}`);
    if (ctx.continued && !mine) msg.classList.add('is-cont');
    const label = line.label || '이모티콘';
    const missing = () => el('span', 'chat-sticker chat-sticker--missing', label);
    const sticker = line.sticker
        ? createImgElement(dataForToyUrl(line.sticker), label, {
            className: 'chat-sticker',
            onError: () => sticker.replaceWith(missing()),
        })
        : missing();
    if (!mine) msg.append(avatarNode(who.icon, who.name));
    msg.append(sticker);
    return msg;
}

export function choiceNode(item) {
    const wrap = el('div', 'chat-choice');
    wrap.dataset.choice = String(item.index);
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', '선택지');
    const tabs = el('div', 'chat-choice-tabs');
    for (const [flag, label] of item.options) {
        const tab = button('chip chat-choice-tab', label);
        tab.dataset.flag = String(flag);
        const on = flag === item.picked;
        tab.classList.toggle('active', on);
        tab.setAttribute('aria-pressed', String(on));
        tabs.append(tab);
    }
    wrap.append(el('span', 'chat-choice-label', '선택지'), tabs);
    return wrap;
}

export function replyNodes(pending) {
    return [
        el('span', 'chat-reply-label', '답장 선택'),
        ...pending.options.map(([flag, label]) => {
            const btn = button('btn btn-outline chat-reply-btn', label);
            btn.dataset.flag = String(flag);
            return btn;
        }),
    ];
}
