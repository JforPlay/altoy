/** The aircraft equipment as one entry per plane, with the grades it exists in. No DOM. */

const plain = (text) => text.toLowerCase().replace(/\s+/g, '');

/** Equipment of one name is one plane in several grades (F4F 와일드캣 N T1, R T2, SR T3), lowest first. */
export function planesFromEquips(equips) {
    const planes = new Map();
    for (const equip of equips) {
        if (!planes.has(equip.name)) {
            planes.set(equip.name, { name: equip.name, type: equip.type_name.trim(), nation: equip.nation_name || '', grades: [] });
        }
        planes.get(equip.name).grades.push({
            id: String(equip.id), icon: equip.icon, rarity: equip.rarity_name, rank: equip.rarity,
            label: equip.tech ? `${equip.rarity_name} T${equip.tech}` : equip.rarity_name,
        });
    }
    for (const plane of planes.values()) plane.grades.sort((a, b) => a.rank - b.rank || a.id - b.id);
    return [...planes.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

export const topGrade = (plane) => plane.grades[plane.grades.length - 1];

export function findPlanes(planes, { query = '', type = '' } = {}) {
    const q = plain(query);
    return planes.filter((plane) => (!type || plane.type === type)
        && [plane.name, plane.type, plane.nation].some((text) => plain(text).includes(q)));
}
