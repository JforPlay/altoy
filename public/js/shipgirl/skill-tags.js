const ATTR_NAMES = {
    cannonPower: '화력',
    torpedoPower: '뇌장',
    airPower: '항공',
    antiAirPower: '대공',
    antiSubPower: '대잠',
    loadSpeed: '장전',
    dodgeRate: '회피',
    dodgeRateExtra: '회피율',
    attackRating: '명중',
    hitRate: '명중률',
    speed: '항속',
    luck: '운',
    cri: '치명타율',
    criDamage: '치명타 피해',
    perfectDodge: '완전 회피',
    isInvincible: '무적',
    injureRatio: '받는 피해',
    injureRatioByCannon: '받는 포격 피해',
    injureRatioByAir: '받는 항공 피해',
    injureRatioByBulletTorpedo: '받는 뇌격 피해',
    damageRatioBullet: '주는 피해',
    damageRatioAir: '주는 항공 피해',
    damageRatioTorpedo: '주는 뇌격 피해',
    damageRatioByCannon: '주는 포격 피해',
    igniteReduce: '받는 화재 피해',
    // "Shorten by N seconds" — a positive number is a longer reduction, so the
    // label has to carry the 단축 sense or the arrow reads backwards.
    igniteShorten: '화재 시간 단축',
    igniteEnhance: '화재 피해량',
    igniteResist: '화재 저항',
    ignite_accuracy: '화재 명중',
    oxyMax: '산소 최대치',
    oxyAtkDuration: '산소 소모 시간',
    torpedoSpeedExtra: '어뢰 속도',
    immuneDirectHit: '직격 무효',
    chargeBulletAccuracy: '충전 탄막 명중',
    hammerDamagePrevent: '피해 무효',
    cloakRecovery: '은폐 회복',
    cloakExposeExtra: '은폐 노출',
};

const ARMOR_NAMES = { 1: '경장갑', 2: '중형장갑', 3: '중장갑' };
const AMMO_NAMES = { 1: '철갑탄', 2: '고폭탄', 3: '대공탄', 4: '어뢰', 5: '폭탄' };

const ATTR_PATTERNS = [
    // _T_ suffixes index ship types, _N_ suffixes index nationalities.
    [/^DMG_TAG_EHC_T_(\d+)$/, (n, ctx) => `${shipType(n, ctx)}에게 주는 피해`],
    [/^DMG_TAG_EHC_N_(\d+)$/, (n, ctx) => `${nation(n, ctx)}에게 주는 피해`],
    [/^DMG_FROM_TAG_\d+_T_(\d+)$/, (n, ctx) => `${shipType(n, ctx)}에게서 받는 피해`],
    [/^DMG_FROM_TAG_\d+_N_(\d+)$/, (n, ctx) => `${nation(n, ctx)}에게서 받는 피해`],
    [/^damageToArmorRateEnhance_(\d+)$/, n => ARMOR_NAMES[n] && `${ARMOR_NAMES[n]} 피해`],
    [/^damageRatioByAmmoType_(\d+)$/, n => AMMO_NAMES[n] && `${AMMO_NAMES[n]} 피해`],
    [/^damageReduceFromAmmoType_(\d+)$/, n => AMMO_NAMES[n] && `받는 ${AMMO_NAMES[n]} 피해`],
    [/^accuracyToShipType_(\d+)$/, (n, ctx) => `${shipType(n, ctx)} 명중`],
];

// Enemy-only entries the shipped mappings don't carry, named from the skill descriptions that reference them
// (11080 "구축함, 수송선, 어뢰정, 자폭선"; 19000 "세이렌에게 입히는 대미지").
const EXTRA_SHIP_TYPES = { 14: '어뢰정', 15: '수송선', 16: '자폭선' };
const EXTRA_NATIONS = { 99: '세이렌' };

function shipType(id, ctx) {
    return ctx?.shipTypes?.[String(id)]?.type_name?.trim()
        || EXTRA_SHIP_TYPES[id] || `함종 ${id}`;
}

function nation(id, ctx) {
    return ctx?.nationalities?.[String(id)]?.name?.trim()
        || EXTRA_NATIONS[id] || `진영 ${id}`;
}

export function attrLabel(attr, ctx) {
    if (ATTR_NAMES[attr]) return ATTR_NAMES[attr];
    for (const [pattern, build] of ATTR_PATTERNS) {
        const match = pattern.exec(attr);
        if (match) {
            const label = build(Number(match[1]), ctx);
            if (label) return label;
        }
    }
    return null;
}

const TARGET_NAMES = {
    self: '자신',
    fleet: '아군 전체',
    vanguard: '선봉',
    main: '주력',
    flagship: '기함',
    ally: '아군',
    enemy: '적',
    enemy_all: '적 전체',
};

const TARGET_ORDER = ['self', 'vanguard', 'main', 'flagship', 'fleet', 'ally',
    'enemy', 'enemy_all'];

const targetRank = (codes) => Math.min(...(codes || []).map(
    c => (TARGET_ORDER.indexOf(c) + 1 || 99)), 99);

function targetNames(codes) {
    return (codes || [])
        .slice()
        .sort((a, b) => targetRank([a]) - targetRank([b]))
        .map(c => TARGET_NAMES[c])
        .filter(Boolean);
}

// ship_tag_list is absent on purpose: its internal tags (A2_skill1, Shizuku_fox, hololive) have no
// user-facing names, so it raises the 미표시 marker instead.
const CONDITION_BUILDERS = {
    nationality: (v, ctx) => ctx?.nationalities?.[String(v)]?.name || null,
    ship_type_list: (v, ctx) => list(v).map(t => shipType(t, ctx)).join('·') || null,
    armor_type: (v) => list(v).map(a => ARMOR_NAMES[a]).filter(Boolean).join('·') || null,
    hpUpperBound: (v) => `내구 ${pct(v)} 이하`,
    hpLowerBound: (v) => `내구 ${pct(v)} 이상`,
    minWeaponNumber: (v) => `장비 ${v}개 이상`,
    check_weapon: () => '특정 장비 필요',
};

const list = (v) => (Array.isArray(v) ? v : [v]).filter(x => x != null);
const pct = (v) => `${Math.round((v <= 1 ? v * 100 : v))}%`;

const chanceLabel = (ch) => `확률 ${Number((ch / 100).toFixed(2))}%`;

function formatValue(values, isPercent) {
    const one = (n) => (isPercent ? `${n.toFixed(1)}%` : String(n));
    const [lo, hi] = values;
    return hi === undefined ? one(lo) : `${one(lo)}→${one(hi)}`;
}

export function buildSkillTagRows(entry, ctx = {}, opts = {}) {
    const rows = {
        groups: [], targets: [], conditions: [], tags: [],
        hiddenEffects: 0, hiddenConditions: 0,
    };
    if (opts.isBarrage) rows.tags.push('탄막');
    if (!entry) return rows;

    const byRecipient = new Map();
    const groupFor = (codes, side, chance) => {
        const names = targetNames(codes);
        const key = `${side}|${names.join('/')}|${chance || ''}`;
        let group = byRecipient.get(key);
        if (!group) {
            group = {
                targets: names, side, effects: [], tags: [],
                chance: chance ? chanceLabel(chance) : '',
                rank: targetRank(codes),
            };
            byRecipient.set(key, group);
            rows.groups.push(group);
        }
        return group;
    };

    for (const effect of (entry.e || [])) {
        const label = attrLabel(effect.a, ctx);
        if (!label) {
            rows.hiddenEffects += 1;
            continue;
        }
        const group = groupFor(effect.g, effect.s, effect.ch);
        // Flag attrs (무적, 완전 회피) are always 1 — the label IS the effect, and
        // a value would read as "무적 ▲ 100.0%".
        if (effect.f) {
            group.effects.push({ label, direction: 'up', value: '' });
            continue;
        }
        const values = Array.isArray(effect.v) ? effect.v : [effect.v];
        const up = values[values.length - 1] > 0;
        group.effects.push({
            label,
            direction: up ? 'up' : 'down',
            value: formatValue(values.map(Math.abs), Boolean(effect.p)),
        });
    }

    for (const tag of (entry.t || [])) {
        const name = EFFECT_TAG_NAMES[tag.n];
        if (!name) {
            rows.hiddenEffects += 1;
            continue;
        }
        const base = HP_BASE_NAMES[tag.b];
        const text = tag.v
            ? `${name} ${formatValue(tag.v, true)}${base ? ` (${base})` : ''}`
            : name;
        const group = groupFor(tag.g, tag.s, tag.ch);
        if (!group.tags.includes(text)) group.tags.push(text);
    }

    rows.groups.sort((a, b) => a.rank - b.rank);
    rows.targets = targetNames(entry.g);

    const thresholds = (entry.c || [])
        .filter(c => c.k === 'minTargetNumber' && c.v > 0)
        .map(c => c.v);
    if (thresholds.length) rows.conditions.push(`${Math.min(...thresholds)}척 이상`);

    for (const condition of (entry.c || [])) {
        if (condition.k === 'minTargetNumber' || condition.k === 'maxTargetNumber') continue;
        const build = CONDITION_BUILDERS[condition.k];
        const text = build ? build(condition.v, ctx) : null;
        if (text) {
            if (!rows.conditions.includes(text)) rows.conditions.push(text);
        } else {
            rows.hiddenConditions += 1;
        }
    }

    return rows;
}

const EFFECT_TAG_NAMES = {
    heal: '회복',
    hot: '지속 회복',
    hpcost: '내구 소모',
    shield: '실드',
    guard: '보호',
    lockhp: '내구 고정',
    reflect: '피해 반사',
    cleanseignite: '점화 해제',
    cleanseammo: '탄약 부족 무시',
    summon: '소환',
    slow: '감속',
    stun: '스턴',
    zone: '장판',
    dot: '지속 피해',
    proficiency: '숙련도',
    weapon: '무장 추가',
    aircraft: '함재기',
    bullet: '탄 속성',
    sonar: '소나',
    cloak: '은폐',
};

const HP_BASE_NAMES = {
    c: '시전자 내구 기준',
    n: '현재 내구 기준',
};

export function isEmptyTagRows(rows) {
    return !rows.groups.length && !rows.targets.length
        && !rows.conditions.length && !rows.tags.length;
}
