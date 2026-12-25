const NPC_MIN = 900000;
const NPC_MAX = 1000000;

const toArray = (value) => (
    Array.isArray(value) ? value
        : value && typeof value === 'object' ? Object.values(value)
            : []
);

export function characterKey(actorId, knownGids) {
    const gid = Math.floor(actorId / 10);
    const isNpc = actorId >= NPC_MIN && actorId < NPC_MAX && !knownGids?.has(gid);
    return isNpc ? `n${actorId}` : String(gid);
}

const isShipKey = (key) => !key.startsWith('n');

export function collectActorIds(scripts, isKnownActor = () => true) {
    const ids = new Set();

    for (const line of toArray(scripts)) {
        if (!line || typeof line !== 'object') continue;

        if (typeof line.actor === 'number' && line.actor > 0) ids.add(line.actor);

        // actorName doubles as a literal display name ('???', a Korean NPC name): only ids that resolve to a
        // real actor are characters.
        const override = Number.parseInt(line.actorName, 10);
        if (Number.isInteger(override) && override > 0 && isKnownActor(override)) ids.add(override);

        for (const sub of toArray(line.subActors)) {
            if (sub && sub.actor > 0) ids.add(sub.actor);
        }
    }

    return ids;
}

/**
 * Prefers the base skin (`gid * 10`) so the plain name wins over 「(수영복)」 variants.
 * Trim HERE, not in shipgirl_data.json: the WSL name → skin-id lookup matches story text against the
 * untrimmed form.
 */
export function baseNames(actorTable, knownGids) {
    const names = {};

    for (const [actorId, entry] of Object.entries(actorTable)) {
        const id = Number(actorId);
        if (!Number.isInteger(id)) continue;
        const key = characterKey(id, knownGids);
        if (!isShipKey(key) || id % 10 === 0 || !(key in names)) names[key] = entry?.name?.trim() || '';
    }

    return names;
}

export function buildActorIndex(sources, actorTable, shipInfo = {}) {
    const knownGids = new Set(Object.keys(shipInfo).map(Number));
    const names = baseNames(actorTable, knownGids);
    const isKnownActor = (actorId) => Object.hasOwn(actorTable, actorId);

    const memories = [];
    const byKey = new Map();

    for (const source of sources) {
        for (const memory of source.memories || []) {
            const actorIds = collectActorIds(memory.scripts, isKnownActor);
            if (actorIds.size === 0) continue;

            const row = memories.length;
            // 6th slot = the event's own E.X./S.P./데일리 subtype, event rows only.
            const tuple = [source.src, source.id, memory.id, memory.title || '', source.name || ''];
            if (source.subtype) tuple.push(source.subtype);
            memories.push(tuple);

            for (const actorId of actorIds) {
                const key = characterKey(actorId, knownGids);
                if (!byKey.has(key)) byKey.set(key, new Set());
                byKey.get(key).add(row);
            }
        }
    }

    return { v: 1, memories, ...mergeByName(byKey, names, shipInfo) };
}

/** An empty name is missing data, not a match. */
function mergeByName(byKey, names, shipInfo) {
    const characters = new Map();

    for (const [key, rows] of byKey) {
        const name = names[key] || '';
        const groupId = name ? `name:${name}` : `key:${key}`;
        const existing = characters.get(groupId);

        if (!existing) {
            characters.set(groupId, { key, name: name || `#${key}`, rows: new Set(rows) });
            continue;
        }
        for (const row of rows) existing.rows.add(row);
        if ((isShipKey(key) && !isShipKey(existing.key))
            || (isShipKey(key) === isShipKey(existing.key) && key.localeCompare(existing.key, 'en', { numeric: true }) < 0)) {
            existing.key = key;
        }
    }

    const ships = {};
    const outNames = {};
    const info = {};
    for (const character of [...characters.values()].sort((a, b) => b.rows.size - a.rows.size)) {
        ships[character.key] = [...character.rows].sort((a, b) => a - b);
        outNames[character.key] = character.name;
        const entry = shipInfo[character.key];
        if (entry) info[character.key] = [entry.rarity || '', entry.faction || ''];
    }

    return { ships, names: outNames, info };
}
