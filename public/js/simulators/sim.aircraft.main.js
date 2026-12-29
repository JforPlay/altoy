import { createImgElement, DATA_FOR_TOY_BASE, getUrlParam, loadPageData, resolveUrl, setUrlParams, showElement } from '../utils.js';
import { AircraftSimData } from './sim.aircraft.data.js';
import { findPlanes, planesFromEquips, topGrade } from './sim.aircraft.list.js';
import { SimulationEngine } from './sim.engine.common.js';
import {
    SIM_DEFAULT_SPEED, SIM_GAME_COORDS, SIM_TARGET_FPS,
    createElement, markChoice, registerDefaultBattleEntities, renderFactLine, renderWeaponRows, setupPicker, stageElements, startStage,
} from './sim.ui.js';
import { launchPlanes } from './sim.weapon.fire.js';

const planeIconUrl = (grade) => `${DATA_FOR_TOY_BASE}/equips/${grade.icon}.webp`;

/** The plane on the game's own rarity tile, as in the equipment viewer (rarity 2 = N = bg1). */
function setPlaneIcon(img, grade) {
    img.src = planeIconUrl(grade);
    img.style.backgroundImage = `url("${DATA_FOR_TOY_BASE}/weaponframes/bg${grade.rank - 1}.webp")`;
}

document.addEventListener('DOMContentLoaded', async () => {
    const byId = (id) => document.getElementById(id);
    const { container, entities, visualLog, fireButton } = stageElements();
    const gradeBox = byId('plane-grades');
    const slider = byId('plane-level');
    const weaponBox = byId('weapon-cards-container');

    const simEngine = new SimulationEngine({
        container, gameCoords: SIM_GAME_COORDS, targetFps: SIM_TARGET_FPS, gSpeed: SIM_DEFAULT_SPEED, visualLog,
    });
    const data = new AircraftSimData(simEngine);
    // `level` is what was picked; a plane that stops earlier shows its last one.
    const state = { plane: null, grade: null, level: 0 };
    const shownLevel = () => Math.min(state.level, data.getMaxLevelIndex(state.grade.id));
    const launchers = () => data.getWeaponIdsForLevel(state.grade.id, shownLevel());
    let flying = [];
    let weaponToken = 0;
    let fireToken = 0;

    registerDefaultBattleEntities(simEngine, entities);
    startStage(simEngine);
    await loadPageData(() => data.loadData(), byId('detail-status'), {
        loadingMessage: '함재기 데이터를 불러오는 중...',
        errorMessage: '함재기 데이터를 불러올 수 없습니다.',
        contextLabel: 'Aircraft simulator',
    });

    const planes = planesFromEquips(data.equipList);
    const linkedId = getUrlParam('equip');
    const linkedPlane = planes.find((plane) => plane.grades.some((grade) => grade.id === linkedId));
    selectPlane(linkedPlane || planes[0], linkedPlane && linkedId);
    setupPicker({
        find: ({ query, filter }) => findPlanes(planes, { query, type: filter }),
        rowParts: (plane) => {
            const grade = topGrade(plane);
            const icon = createImgElement('', '', { className: 'sim-frame' });
            setPlaneIcon(icon, grade);
            return {
                icon,
                name: plane.name,
                sub: `${plane.type} · ${plane.nation}`,
                badge: createElement('span', `badge rarity-badge rarity-${grade.rarity}`, grade.rarity),
            };
        },
        countText: (n) => `함재기 ${n}종`,
        isPicked: (plane) => plane === state.plane,
        onPick: (plane) => selectPlane(plane),
    });
    showElement('plane-detail');
    fireButton.disabled = false;

    gradeBox.addEventListener('click', (event) => {
        const button = event.target.closest('[data-value]');
        if (button) selectGrade(button.dataset.value);
    });
    slider.addEventListener('input', () => {
        state.level = Number(slider.value);
        renderLevel();
    });
    fireButton.addEventListener('click', fire);

    function selectPlane(plane, gradeId) {
        state.plane = plane;
        byId('plane-name').textContent = plane.name;
        byId('plane-origin').textContent = `${plane.type} · ${plane.nation}`;
        gradeBox.parentElement.classList.toggle('hidden', plane.grades.length < 2);
        gradeBox.replaceChildren(...plane.grades.map((grade) => {
            const button = createElement('button', 'btn btn-secondary btn-sm', grade.label);
            button.type = 'button';
            button.dataset.value = grade.id;
            return button;
        }));
        selectGrade(gradeId || topGrade(plane).id);
    }

    function selectGrade(gradeId) {
        const grade = state.plane.grades.find(({ id }) => id === gradeId);
        state.grade = grade;
        setUrlParams({ equip: grade.id }, { replace: true });
        markChoice(gradeBox, grade.id);

        setPlaneIcon(byId('plane-art'), grade);
        byId('plane-rarity').textContent = grade.rarity;
        byId('plane-rarity').className = `badge rarity-badge rarity-${grade.rarity}`;
        byId('plane-link').href = resolveUrl(`equip/equip-viewer?equip=${grade.id}`);
        slider.max = data.getMaxLevelIndex(grade.id);
        slider.value = shownLevel();
        renderLevel();
    }

    async function renderLevel() {
        byId('plane-level-value').textContent = `+${shownLevel()}`;
        slider.style.setProperty('--level', shownLevel() / (Number(slider.max) || 1));

        const token = ++weaponToken;
        weaponBox.setAttribute('aria-busy', 'true');
        let failed = false;
        try {
            await data.ensureAircraftWeaponsLoaded(state.grade.id, shownLevel());
        } catch (error) {
            console.error('Weapon data load failed', error);
            failed = true;
        }
        if (token !== weaponToken) return;
        weaponBox.removeAttribute('aria-busy');

        const squads = failed ? [] : launchers().map((id) => data.getAircraftTemplate(id)).filter(Boolean);
        renderFactLine(byId('plane-facts'), [
            ['항속', squads[0]?.speed], ['회피', squads[0]?.dodge], ['회피 한계', squads[0]?.dodge_limit], ['충돌 데미지', squads[0]?.crash_DMG],
        ].filter(([, value]) => value != null));
        // The interceptors of a plane carry the same guns as its strike.
        const carried = [...new Set(squads.flatMap((squad) => squad.weapon_ID || []))];
        renderWeaponRows(weaponBox, byId('weapon-title'), carried.map((id) => ({ weaponId: String(id) })), {
            failed,
            bulletData: simEngine.allBulletData,
            barrageData: simEngine.allBarrageData,
            getWeapon: (id) => data.getWeaponById(id),
        });
    }

    async function fire() {
        flying.forEach((plane) => plane.destroy());
        flying = [];
        simEngine.clearBullets();

        const token = ++fireToken;
        const ids = launchers();
        try {
            await data.ensureAircraftWeaponsLoaded(state.grade.id, shownLevel());
        } catch {
            return; // the panel already says so
        }
        if (token !== fireToken) return;

        const armed = ids.map((id) => {
            const aircraftData = data.getAircraftTemplate(id);
            return aircraftData?.weapon_ID && launchPlanes(simEngine, {
                aircraftData,
                launcher: data.getWeaponById(id),
                from: () => simEngine.getEntityGamePos('mainfleet'),
                getWeapon: (weaponId) => data.getWeaponById(weaponId),
                onLaunch: (plane) => flying.push(plane),
                fallbackIcon: planeIconUrl(state.grade),
            });
        });
        if (!armed.some(Boolean)) simEngine.logToScreen('대공 무장만 있는 함재기라 수상 목표에는 발사하지 않습니다.');
    }
});
