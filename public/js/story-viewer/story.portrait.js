/** dialoguestep.lua:123 — these two sit small at the box's left, not as a bust. */
export const MINI_PORTRAITS = new Set(['zhihuiguan', 'tongxunqi']);

export function resolveStoryPortrait(line, baseUrl) {
    const raw = line?.portrait;
    if (typeof raw !== 'string') return null;
    const name = raw.trim().toLowerCase();
    if (!name) return null;
    return {
        name,
        url: `${baseUrl}storyicon/${name}.webp`,
        mini: MINI_PORTRAITS.has(name),
        noise: line.portraitNoise === true,
    };
}
