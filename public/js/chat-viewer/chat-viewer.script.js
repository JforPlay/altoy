import { normalizeRomanNumerals } from '../utils.js';

/** `option` is "" when a line has no choice. */
export function choiceOptions(line) {
    return Array.isArray(line?.option) && Array.isArray(line.option[0]) ? line.option : null;
}

/**
 * picks: script index → picked reply flag. full: an unpicked choice takes its first option and a `choice`
 * item follows its line; otherwise the walk stops at it (`pending`).
 */
export function visibleLines(scripts, picks = {}, { full = false } = {}) {
    const chosen = new Set();
    const items = [];
    for (let index = 0; index < scripts.length; index++) {
        const line = scripts[index];
        const flag = line.flag || 0;
        if (flag !== 0 && chosen.size && !chosen.has(flag)) continue;
        items.push({ type: 'line', index, line });
        const options = choiceOptions(line);
        if (!options) continue;
        const picked = picks[index] ?? (full ? options[0][0] : undefined);
        if (picked === undefined) return { items, pending: { index, options } };
        chosen.add(picked);
        if (full) items.push({ type: 'choice', index, options, picked });
    }
    return { items, pending: null };
}

export function picksToReach(scripts, index) {
    const picks = {};
    let at = index;
    let flag = scripts[at]?.flag || 0;
    while (flag !== 0) {
        const wanted = flag;
        const from = scripts.findLastIndex(
            (line, i) => i < at && choiceOptions(line)?.some(([f]) => f === wanted),
        );
        if (from < 0) break;
        picks[from] = wanted;
        at = from;
        flag = scripts[at].flag || 0;
    }
    return picks;
}

export function isGroupChat(story) {
    return !story?.icon;
}

export function addedOrder(stories) {
    return Math.max(...Object.values(stories).flatMap((story) => (story.scripts || []).map((line) => line.id)));
}

export const CHAT_SORTS = {
    new: (a, b) => b.added - a.added,
    old: (a, b) => a.added - b.added,
    name: (a, b) => a.name.localeCompare(b.name, 'ko'),
    'name-desc': (a, b) => b.name.localeCompare(a.name, 'ko'),
};

/**
 * usernames: flat `{gid: "handle"}` or the raw template `{gid: {name}}`. Dorm3D ships none, so its handle is
 * the story owner's ship_name.
 */
export function speakerHandle(line, story, usernames = {}) {
    const gid = line?.ship_group;
    if (!gid) return '';
    const entry = usernames[gid];
    const handle = typeof entry === 'string' ? entry : entry?.name;
    if (handle) return handle.trim();
    return gid === story.ship_group ? String(story.ship_name || '').trim() : '';
}

/** Dorm3D lines carry no kr_name/icon, so the story owner's fill in. */
export function speakerOf(line, story, usernames = {}) {
    const gid = line.ship_group;
    if (gid === 0) return { role: 'player', gid, name: '지휘관', handle: '', icon: null };
    const owner = gid === story.ship_group;
    const name = line.kr_name || (owner ? story.kr_name : '') || '';
    const icon = line.icon || (owner ? story.icon : null) || null;
    if (!icon) return { role: 'narrator', gid, name, handle: '', icon: null };
    return { role: 'character', gid, name, handle: speakerHandle(line, story, usernames), icon };
}

export function buildSpeakerIndex(allData, usernames = {}) {
    const byGid = new Map();
    const speaker = (gid, name, handle, icon) => {
        if (!byGid.has(gid)) byGid.set(gid, { gid, name, handle, icon, ownChat: null, appearances: [] });
        return byGid.get(gid);
    };
    for (const [chatKey, stories] of Object.entries(allData)) {
        for (const [storyId, story] of Object.entries(stories)) {
            if (!isGroupChat(story)) {
                const handle = speakerHandle({ ship_group: story.ship_group }, story, usernames);
                speaker(story.ship_group, story.kr_name, handle, story.icon).ownChat = chatKey;
            }
            const counts = new Map();
            for (const line of story.scripts || []) {
                const who = speakerOf(line, story, usernames);
                if (who.role !== 'character') continue;
                speaker(who.gid, who.name, who.handle, who.icon);
                if (who.gid !== story.ship_group) counts.set(who.gid, (counts.get(who.gid) || 0) + 1);
            }
            for (const [gid, count] of counts) byGid.get(gid).appearances.push({ chatKey, storyId, count });
        }
    }
    return [...byGid.values()];
}

export function searchSpeakers(speakers, query) {
    const q = String(query || '').trim().replace(/^@/, '');
    if (!q) return [];
    const nameQ = normalizeRomanNumerals(q);
    const handleQ = q.toLowerCase();
    const rank = (name) => (name === nameQ ? 0 : name.startsWith(nameQ) ? 1 : 2);
    return speakers
        .map((s, order) => ({ s, order, name: normalizeRomanNumerals(s.name || '') }))
        .filter(({ s, name }) => name.includes(nameQ) || (s.handle || '').toLowerCase().includes(handleQ))
        .sort((a, b) => rank(a.name) - rank(b.name) || a.order - b.order)
        .map(({ s }) => s);
}

// Unity rich text: the only tag the chat data uses (플뢰레's colored typing, group @mentions).
const COLOR_TAG = /<color=([^>]+)>([\s\S]*?)<\/color>/g;

export function colorRuns(text) {
    const value = String(text ?? '');
    const runs = [];
    let at = 0;
    for (const m of value.matchAll(COLOR_TAG)) {
        if (m.index > at) runs.push({ text: value.slice(at, m.index), color: null });
        runs.push({ text: m[2], color: m[1] });
        at = m.index + m[0].length;
    }
    if (at < value.length) runs.push({ text: value.slice(at), color: null });
    return runs;
}

export function plainText(text) {
    return String(text ?? '').replace(COLOR_TAG, '$2');
}

// Dialogue and system lines carry text; a sticker's param is an emoji id.
const TEXT_TYPES = new Set([1, 5]);

/**
 * [script index, matching text] in script order. An option label counts at its reply, which often words it
 * differently; opening the reply picks the option. A lone option has no tab in 전체 대본, so it does not count.
 */
function textHits(scripts, q) {
    const found = new Map();
    scripts.forEach((line, index) => {
        const text = TEXT_TYPES.has(line.type) ? plainText(line.param) : '';
        if (text.toLowerCase().includes(q)) found.set(index, text);
        const options = choiceOptions(line) ?? [];
        if (options.length < 2) return;
        for (const [flag, option] of options) {
            const label = plainText(option);
            if (!label.toLowerCase().includes(q)) continue;
            const reply = scripts.findIndex((l, i) => i > index && l.flag === flag);
            if (reply > 0) found.set(reply, label);
        }
    });
    return [...found].sort(([a], [b]) => a - b);
}

export function searchLines(allData, query, limit = 50) {
    const q = String(query || '').trim().toLowerCase();
    const hits = [];
    let total = 0;
    if (!q) return { total, hits };
    for (const [chatKey, stories] of Object.entries(allData)) {
        for (const [storyId, story] of Object.entries(stories)) {
            for (const [index, text] of textHits(story.scripts || [], q)) {
                total++;
                if (hits.length < limit) hits.push({ chatKey, storyId, index, text });
            }
        }
    }
    return { total, hits };
}

export function storyHits(scripts, { gid = null, query = '' } = {}) {
    const q = String(query || '').trim().toLowerCase();
    if (gid != null) return scripts.flatMap((line, index) => (line.ship_group === gid ? [index] : []));
    return q ? textHits(scripts, q).map(([index]) => index) : [];
}
