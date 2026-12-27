/** The skill list as 함순이 rows, and what the skill data's own words mean. No DOM. */

const plain = (text) => text.toLowerCase().replace(/\s+/g, '');

/** Skills that share a name on one 함순이 (안샨 전탄 발사III) get their id, or nobody could tell them apart. */
export function shipsFromSkills(skills, skillName) {
    const ships = new Map();
    for (const [id, skill] of Object.entries(skills)) {
        if (!ships.has(skill.name)) {
            ships.set(skill.name, {
                name: skill.name, position: skill.position, className: skill.class_name, shipyard: skill.shipyard, skills: [],
            });
        }
        ships.get(skill.name).skills.push({ id, name: skillName(id), icon: skill.icon, isSupport: !!skill.cross_fleet });
    }
    for (const ship of ships.values()) {
        const seen = ship.skills.map((skill) => skill.name);
        ship.skills.forEach((skill, i) => {
            if (seen.indexOf(seen[i]) !== seen.lastIndexOf(seen[i])) skill.name += ` #${skill.id}`;
        });
    }
    return [...ships.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

/** `skill` is the one the query found, when neither the 함순이's name nor her class matches. */
export function findShips(ships, { query = '', position = '' } = {}) {
    const q = plain(query);
    const found = [];
    for (const ship of ships) {
        if (position && ship.position !== position) continue;
        const isShip = [ship.name, ship.className || ''].some((text) => plain(text).includes(q));
        const skill = isShip ? null : ship.skills.find((s) => plain(s.name).includes(q));
        if (skill !== undefined) found.push({ ship, skill });
    }
    return found;
}

/** The 지원 탄막 catalog's rows; `type` is 'barrage' or 'buff'. */
export function findSupports(rows, { query = '', type = '' } = {}) {
    const q = plain(query);
    return rows.filter((row) => (!type || row.type === type)
        && [row.ship_name, row.skill_name, row.faction].some((text) => plain(text).includes(q)));
}

const REQUIREMENTS = [
    [/^Default$/, ''],
    [/^Limit Break (\d)$/, '한계돌파 $1'],
    [/^Retrofit$/, '개조'],
    [/^Devs (\d+)$/, '개발 레벨 $1'],
    [/^Fate Simulation (\d)$/, '운명 시뮬레이션 $1단계'],
];

/** '' for a skill she has from the start. */
export function requirementText(requirement = '') {
    const rule = REQUIREMENTS.find(([pattern]) => pattern.test(requirement));
    return rule ? requirement.replace(...rule) : requirement;
}
