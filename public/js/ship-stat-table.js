'use strict';

/** Own-ladder rungs, indexed by `key - sid` — never by array position. */
export const LIMIT_BREAK_NAMES = ['기본', '한계돌파 1', '한계돌파 2', '한계돌파 3'];

/** Device equip types — equiptype.lua DeviceEquipTypes (설비, 소나, 대잠 장비, 헬기, 화물). */
export const DEVICE_EQUIP_TYPES = new Set([10, 14, 15, 17, 18]);

export const LB_BONUS_TEXT = {
    GNR: '전탄 발사/특수 탄막 발동에 필요한 주포 사격 횟수 반감',
    TORP: '자신이 장비한 어뢰 살포각 축소',
    AUX: '설비가 제공하는 기본 속성 30% 추가 상승',
};

export function statTableKey(ship, useRetrofit) {
    const base = ship && ship.base;
    if (!base) return null;

    if (useRetrofit && ship.retrofit && base[ship.retrofit.id]) {
        return String(ship.retrofit.id);
    }

    const mlbKey = String(ship.sid + 3);
    if (base[mlbKey]) return mlbKey;

    const baseKeys = Object.keys(base);
    return baseKeys[baseKeys.length - 1] ?? null;
}

/**
 * The record lists BOTH forms' 전탄 발사 rungs, so each row drops the other's and re-points the `upgrade` that
 * named it; otherwise the superseded base rung comes back to life.
 */
export function rowForm(ship, main) {
    const rear = ship?.retrofit?.rear;
    if (!rear) return ship;

    const skill = { ...ship.skill };
    for (const [front, back] of rear.skill_swap) {
        const [drop, keep] = main ? [front, back] : [back, front];
        delete skill[drop];
        for (const [id, sk] of Object.entries(skill)) {
            if (sk.upgrade === drop) skill[id] = { ...sk, upgrade: keep };
        }
    }
    if (!main) return { ...ship, skill };
    return {
        ...ship, skill,
        type: rear.type,
        preload_count: rear.preload_count,
        tag_list: rear.tag_list,
        lb_bonus: rear.lb_bonus,
        retrofit: { ...ship.retrofit, id: rear.id, type: rear.type },
    };
}

export function limitBreakSteps(ship, table) {
    const keys = Object.keys((table || (ship && ship.base)) || {});
    const own = [];
    const retro = [];

    for (const key of keys) {
        const rung = Number(key) - (ship && ship.sid);
        if (rung >= 0 && rung < LIMIT_BREAK_NAMES.length) own.push({ key, rung });
        else retro.push(key);
    }
    own.sort((a, b) => a.rung - b.rung);

    const retroId = String((ship && ship.retrofit && ship.retrofit.id) ?? '');
    retro.sort((a, b) => (a === retroId ? -1 : b === retroId ? 1 : 0));
    const pair = retro.length === 2;

    return [
        ...own.map(({ key, rung }) => ({ key, label: LIMIT_BREAK_NAMES[rung] })),
        ...retro.map((key) => ({
            key,
            label: pair ? (key === retroId ? '개조 · 전열' : '개조 · 후열') : '개조',
        })),
    ];
}
