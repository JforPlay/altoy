/**
 * dialoguestep.lua:14-32: the raw configs carry CN-era colors, which the KR build remaps for readability on
 * its dialogue panel. Keys are lowercase 6-digit hex.
 */
export const KR_NAME_COLOR_MAP = {
    '#a9f548': '#5CE6FF',
    '#ff5c5c': '#FF9B93',
    '#ffa500': '#FFC960',
    '#ffff4d': '#FEF15E',
    '#696969': '#BDBDBD',
    '#a020f0': '#C3ABFF',
    '#ffffff': '#FFFFFF',
};

/** Tolerates 8-digit hex with a trailing alpha pair, as the Lua does. */
export function correctKrNameColor(color) {
    if (typeof color !== 'string') return color;
    let key = color.trim().toLowerCase();
    if (/^#[0-9a-f]{8}$/.test(key)) key = key.slice(0, 7);
    if (!/^#[0-9a-f]{6}$/.test(key)) return color;
    return KR_NAME_COLOR_MAP[key] || color;
}
