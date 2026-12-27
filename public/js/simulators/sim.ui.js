import { debounce, renderInBatches, renderStatus } from '../utils.js';
import { castInterval, computeBarrageStats, computeBeamStats, weaponCooldownSeconds } from './sim.weapon.stats.js';

export const SIM_GAME_COORDS = {
    totalArea: { minX: -120, minY: 30, maxX: 80, maxY: 85 },
    playerArea: { minX: -120, minY: 30, maxX: 15, maxY: 85 }
};

export const SIM_TARGET_FPS = 30;
export const SIM_DEFAULT_SPEED = 1;

const AMMO_TYPE_NAMES = {
    1: '철갑탄', 2: '고폭탄', 3: '통상탄', 4: '음향 유도', 5: '통상',
    6: '삼식탄', 7: '반철갑탄(SAP탄)', 8: '자성식', 9: '격발식', 10: '없음', 11: '미사일',
};

const NO_AMMO = 10;

const BULLET_TYPE_NAMES = {
    1: '포탄', 2: '폭탄', 3: '어뢰', 4: '직격', 5: '파편',
    6: '대공', 7: '대함', 9: '이펙트', 10: '빔', 11: '중력장',
    12: '전격', 13: '미사일', 14: '우주레이저', 15: '확장탄',
};

function createElement(tag, className, text = null) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== null) element.textContent = String(text);
    return element;
}

function registerDefaultBattleEntities(simEngine, elements, options = {}) {
    const { enemyCentered = false } = options;
    simEngine.registerEntities({
        vanguard: {
            element: elements.vanguard,
            baseWidth: 6.5,
            aspectRatio: 178 / 226,
            gamePos: { x: -36, y: 58 }
        },
        mainfleet: {
            element: elements.mainfleet,
            baseWidth: 6.5,
            aspectRatio: 195 / 253,
            gamePos: { x: -105, y: 58 }
        },
        // No static gamePos — position is derived from the `centered` state below.
        enemy: {
            element: elements.enemy,
            baseWidth: 7.0,
            aspectRatio: 369 / 300
        }
    });

    simEngine.registerEntityState('enemy', {
        getGamePos: (state) => ({ x: 15, y: state.centered ? 58 : 72 })
    });
    simEngine.setEntityState('enemy', 'centered', enemyCentered);
}

function setupSpeedControls(simEngine, buttons = document.querySelectorAll('.speed-btn')) {
    const speedButtons = Array.from(buttons);

    function setSpeedActive(button, isActive) {
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
    }

    function activate(button) {
        const speed = parseFloat(button.dataset.speed);
        for (const speedButton of speedButtons) {
            setSpeedActive(speedButton, speedButton === button);
        }
        // Paused (0) stays paused; the pause button reads the new speed when it resumes.
        if (Number.isFinite(speed) && simEngine.bulletEngine.gSpeed !== 0) {
            simEngine.bulletEngine.gSpeed = speed;
        }
    }

    for (const button of speedButtons) {
        button.type = 'button';
        setSpeedActive(button, button.classList.contains('is-active'));
        button.addEventListener('click', () => activate(button));
    }
}

function setupPauseButton(simEngine, pauseButton) {
    let isPaused = false;
    const icon = pauseButton?.querySelector('.material-symbols-outlined');

    function update() {
        if (icon) icon.textContent = isPaused ? 'play_arrow' : 'pause';
        pauseButton.title = isPaused ? '재생' : '일시정지';
        pauseButton.setAttribute('aria-label', pauseButton.title);
        pauseButton.setAttribute('aria-pressed', String(isPaused));
    }

    function getActiveSpeed() {
        const active = document.querySelector('.speed-btn.is-active');
        return active ? parseFloat(active.dataset.speed) || SIM_DEFAULT_SPEED : SIM_DEFAULT_SPEED;
    }

    pauseButton.type = 'button';
    update();
    pauseButton.addEventListener('click', () => {
        isPaused = !isPaused;
        simEngine.bulletEngine.gSpeed = isPaused ? 0 : getActiveSpeed();
        update();
    });
}

/** Fills in the picked button of a `.btn-group` whose buttons carry `data-value`. */
function markChoice(group, value) {
    for (const button of group.querySelectorAll('[data-value]')) {
        const isOn = button.dataset.value === String(value);
        button.classList.toggle('is-active', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    }
}

const LIST_BATCH = 60;

/**
 * The list of SimPicker.astro. find({ query, filter }) gives the entries, rowParts(entry) what a row shows. Call it once
 * something is picked: the list opens on that row. Returns search(text), which empties the filter too.
 */
function setupPicker({ find, rowParts, countText, isPicked, onPick }) {
    const [panel, search, filters, count, list] = ['panel', 'search', 'filter', 'count', 'list']
        .map((part) => document.getElementById(`pick-${part}`));
    const entryOf = new WeakMap();
    let filter = '';

    function markRow(row) {
        const isOn = isPicked(entryOf.get(row));
        row.classList.toggle('active', isOn);
        row.setAttribute('aria-pressed', String(isOn));
    }

    function buildRow(entry) {
        const { icon, name, sub, badge } = rowParts(entry);
        const row = createElement('button', 'isl-row');
        row.type = 'button';
        icon.classList.add('isl-row-icon');
        const meta = createElement('span', 'isl-row-meta');
        meta.append(createElement('span', 'isl-row-sub', sub), badge);
        row.append(icon, createElement('span', 'isl-row-name', name), meta);
        entryOf.set(row, entry);
        markRow(row);
        return row;
    }

    function scrollToPicked() {
        const row = list.querySelector('.active');
        list.scrollTop = row ? row.offsetTop - list.offsetTop - list.clientHeight / 3 : 0;
    }

    function render() {
        const found = find({ query: search.value, filter });
        count.textContent = found.length ? countText(found.length) : '검색 결과가 없습니다.';
        renderInBatches(list, found, (entry) => list.append(buildRow(entry)), {
            root: list, batch: Math.max(LIST_BATCH, found.findIndex(isPicked) + 10),
        });
        scrollToPicked();
    }

    function setFilter(value) {
        filter = value;
        markChoice(filters, filter);
        render();
    }

    // An open sheet would stay on top of the page when a turned phone or tablet gets the two columns.
    const isSheet = window.matchMedia('(max-width: 1024px)');
    isSheet.addEventListener('change', () => panel.hidePopover());
    panel.addEventListener('toggle', scrollToPicked); // a closed sheet has no height to scroll
    search.addEventListener('input', debounce(render, 150));
    filters.addEventListener('click', (event) => {
        const button = event.target.closest('[data-value]');
        if (button) setFilter(button.dataset.value);
    });
    list.addEventListener('click', (event) => {
        const row = event.target.closest('.isl-row');
        if (!row) return;
        onPick(entryOf.get(row));
        list.querySelectorAll('.isl-row').forEach(markRow);
        panel.hidePopover();
    });
    render();

    return {
        search(text) {
            search.value = text;
            setFilter('');
            if (isSheet.matches) panel.showPopover();
        },
    };
}

/** [label, value] pairs as one line of facts. */
function renderFactLine(box, facts) {
    box.replaceChildren(...facts.flatMap(([label, value], i) => {
        const fact = createElement('span', '', `${label} `);
        fact.append(createElement('b', '', value));
        return i ? [createElement('span', 'sep'), fact] : [fact];
    }));
}

/** `infos` as numbered rows, or one line that says why there are none. */
function renderWeaponRows(box, title, infos, { bulletData, barrageData, failed, getWeapon }) {
    const weapons = failed ? [] : infos.map((info) => ({ info, weapon: getWeapon(info.weaponId) })).filter(({ weapon }) => weapon);
    title.textContent = weapons.length ? `무기 ${weapons.length}종` : '무기';
    if (!weapons.length) {
        renderStatus(box, failed ? '무기 데이터를 불러올 수 없습니다. 다시 선택하세요.' : '무기 데이터가 없습니다.', failed ? 'error' : 'empty', { compact: true });
        return;
    }
    const rows = createElement('ol', 'sim-weapons');
    rows.append(...weapons.map(({ weapon, info }, i) => buildWeaponRow(weapon, info, i + 1, { bulletData, barrageData })));
    box.replaceChildren(rows);
}

function setupEnemyPosition(simEngine, group, playerAreaElement) {
    const sync = () => markChoice(group, simEngine.getEntityState('enemy', 'centered') ? 'center' : 'top');
    sync();
    group.addEventListener('click', (event) => {
        const button = event.target.closest('[data-value]');
        if (!button) return;
        simEngine.setEntityState('enemy', 'centered', button.dataset.value === 'center');
        sync();
        simEngine.updateLayoutAndScale(playerAreaElement);
    });
}

/** [label, value, note?, 'good' | 'bad'?] */
function buildFigure([label, value, note, tone]) {
    const item = createElement('div', `sim-figure${tone ? ` is-${tone}` : ''}`);
    const amount = createElement('dd', '', value);
    if (note) amount.append(' ', createElement('small', '', note));
    item.append(createElement('dt', '', label), amount);
    return item;
}

/** [label, value] pairs under a weapon's figures. */
function buildWeaponFacts(facts) {
    const line = createElement('p', 'sim-weapon-facts');
    line.append(...facts.filter(Boolean).map(([label, value]) => {
        const fact = createElement('span', '', `${label} `);
        fact.append(createElement('b', '', value));
        return fact;
    }));
    return line;
}

/**
 * One weapon as one row: what it is, its figures, how it fires, and how many shells or beams come out in all.
 * `casts`, `planes` and `unarmed` come from skillWeaponRows.
 */
function buildWeaponRow(weapon, weaponInfo, index, { bulletData, barrageData }) {
    const bullet = bulletData[weapon.bullet_ID?.[0]] || {};
    const beam = weaponInfo.mounted && computeBeamStats(weapon, { barrageData, bulletData }, weaponInfo.buffTime);
    const barrage = beam ? null : computeBarrageStats(weapon, { barrageData });
    const wait = (weaponInfo.delay || 0) + (beam?.wait || 0);
    const { casts = [0], planes } = weaponInfo;
    const interval = castInterval(casts);
    const rhythm = interval ? ` (${interval}s 간격)` : interval === 0 ? ' (동시)' : '';
    const repeatFacts = [
        planes && ['함재기', `${planes}기`],
        casts.length > 1 && ['반복', `${casts.length}회${rhythm}`],
    ];
    const row = createElement('li', 'sim-weapon');

    const head = createElement('div', 'sim-weapon-head');
    head.append(createElement('span', 'sim-weapon-no', index), createElement('b', '', weaponInfo.unarmed ? '함재기' : BULLET_TYPE_NAMES[bullet.type] || '일반'));
    if (weaponInfo.unarmed) {
        head.append(createElement('small', '', `#${weaponInfo.weaponId}`));
        row.append(head, buildWeaponFacts([['무장', '없음'], ...repeatFacts]));
        return row;
    }
    if (AMMO_TYPE_NAMES[bullet.ammo_type] && Number(bullet.ammo_type) !== NO_AMMO) {
        const ammo = createElement('span', 'badge ammo-badge', AMMO_TYPE_NAMES[bullet.ammo_type]);
        ammo.style.background = `var(--ammo-color-${bullet.ammo_type})`;
        head.append(ammo);
    }
    head.append(createElement('small', '', `#${weaponInfo.weaponId}`));

    // The weapon's own reload, not how often the skill fires: a skill's weapon does not wait for it.
    const reload = weaponCooldownSeconds(weapon.reload_max);
    const range = weapon.range || bullet.range;
    const figures = createElement('dl', 'sim-figures');
    figures.append(...[
        ['데미지', weapon.damage || '-', weapon.corrected && weapon.corrected !== 100 ? `×${weapon.corrected}%` : ''],
        // Damage multipliers (1.25, 0.85) per armor.
        ...['경장', '중장', '중장갑'].map((label, i) => {
            const rate = bullet.damage_type?.[i];
            return rate != null && [label, `${Math.round(rate * 100)}%`, '', rate > 1 ? 'good' : rate < 1 ? 'bad' : ''];
        }),
        range && ['사거리', range],
        bullet.pierce_count && ['관통', bullet.pierce_count],
        reload != null && ['장전', `${reload.toFixed(2)}s`],
    ].filter(Boolean).map(buildFigure));

    const facts = beam ? [
        ['지속', `${beam.duration}s`],
        ['타격 간격', `${beam.interval}s`],
        wait && ['발동 딜레이', `${wait.toFixed(2)}s`],
    ] : barrage && [
        ['연사', `${barrage.waves}회 × ${barrage.bulletsPerWave}발`],
        barrage.delay && ['탄 간격', `${barrage.delay}s`],
        barrage.seniorDelay && ['연사 간격', `${barrage.seniorDelay}s`],
        barrage.scatterAngle && ['산포각', `${barrage.scatterAngle}°`],
        barrage.patternCount > 1 && ['탄막 패턴', `${barrage.patternCount}개`],
        wait && ['발동 딜레이', `${wait.toFixed(2)}s`],
    ];

    row.append(head, figures);
    if (facts) {
        const times = casts.length * (planes || 1);
        const total = createElement('p', 'sim-weapon-total', beam ? '빔 ' : '총 ');
        total.append(createElement('b', '', beam ? `${beam.count * times}개` : `${barrage.totalBullets * times}발`));
        row.append(buildWeaponFacts([...facts, ...repeatFacts]), total);
    }
    return row;
}

function stageElements() {
    const byId = (id) => document.getElementById(id);
    return {
        container: byId('simulation-container'),
        entities: { vanguard: byId('vanguard'), mainfleet: byId('mainfleet'), enemy: byId('enemy') },
        visualLog: byId('visual-log'),
        fireButton: byId('fire-button'),
    };
}

function startStage(simEngine) {
    const playerArea = document.getElementById('player-area');
    const layout = () => simEngine.updateLayoutAndScale(playerArea);
    layout();
    window.addEventListener('resize', debounce(layout, 150));
    setupSpeedControls(simEngine);
    setupPauseButton(simEngine, document.getElementById('pause-button'));
    setupEnemyPosition(simEngine, document.getElementById('enemy-position'), playerArea);
}

export {
    createElement,
    buildWeaponRow,
    markChoice,
    registerDefaultBattleEntities,
    renderFactLine,
    renderWeaponRows,
    setupPicker,
    stageElements,
    startStage
};
