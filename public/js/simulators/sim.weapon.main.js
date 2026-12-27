import { createImgElement, getUrlParam, loadPageData, setUrlParams, shipgirlInfoUrl, shipIconUrl, showElement } from '../utils.js';
import { createWeaponSim } from './sim.weapon.controller.js';
import { findShips, requirementText, shipsFromSkills } from './sim.weapon.list.js';
import { formatSkillDesc } from './sim.weapon.stats.js';
import { createElement, markChoice, renderFactLine, renderWeaponRows, setupPicker, stageElements, startStage } from './sim.ui.js';

document.addEventListener('DOMContentLoaded', async () => {
    const byId = (id) => document.getElementById(id);
    const { fireButton, ...stage } = stageElements();
    const skillTabs = byId('skill-tabs');
    const weaponBox = byId('weapon-cards-container');

    const sim = createWeaponSim(stage);
    const { simEngine, data } = sim;
    const state = { ship: null, skillId: null, level: '1' };
    let weaponToken = 0;

    startStage(simEngine);
    await loadPageData(() => data.loadData(), byId('detail-status'), {
        loadingMessage: '스킬 데이터를 불러오는 중...',
        errorMessage: '스킬 데이터를 불러올 수 없습니다.',
        contextLabel: 'Weapon simulator',
    });

    const ships = shipsFromSkills(data.getAllSkills(), (id) => data.getSkillName(id));
    const urlSkillId = getUrlParam('skill_id');
    const linkedShip = ships.find((ship) => ship.skills.some((skill) => skill.id === urlSkillId));
    selectShip(linkedShip || ships[0], linkedShip && urlSkillId);
    markChoice(byId('skill-level'), state.level);
    showElement('ship-detail');
    fireButton.disabled = false;

    const picker = setupPicker({
        find: ({ query, filter }) => findShips(ships, { query, position: filter }),
        rowParts: ({ ship, skill }) => ({
            icon: createImgElement(shipIconUrl(ship.shipyard), ''),
            name: ship.name,
            sub: skill?.name || [ship.position, ship.className].filter(Boolean).join(' · '),
            badge: createElement('span', 'badge badge--neutral', `스킬 ${ship.skills.length}`),
        }),
        countText: (n) => `함순이 ${n}명`,
        isPicked: ({ ship }) => ship === state.ship,
        onPick: ({ ship, skill }) => selectShip(ship, skill?.id),
    });
    skillTabs.addEventListener('click', (event) => {
        const tab = event.target.closest('[data-value]');
        if (tab) selectSkill(tab.dataset.value);
    });
    byId('skill-level').addEventListener('click', (event) => {
        const button = event.target.closest('[data-value]');
        if (!button) return;
        state.level = button.dataset.value;
        markChoice(event.currentTarget, state.level);
        renderWeapons();
    });
    byId('ship-class').addEventListener('click', () => picker.search(state.ship.className));
    fireButton.addEventListener('click', () => {
        sim.clearActiveFire();
        // The panel already says so when the weapons did not load.
        sim.fireSkill(state.skillId, state.level).catch(() => {});
    });

    function selectShip(ship, skillId) {
        state.ship = ship;
        byId('ship-art').src = ship.shipyard;
        byId('ship-name').textContent = ship.name;
        byId('ship-position').textContent = ship.position;
        byId('ship-class').textContent = ship.className || '';
        byId('ship-class').hidden = !ship.className;
        byId('ship-link').href = shipgirlInfoUrl(ship.name);
        skillTabs.replaceChildren(...ship.skills.map(buildSkillTab));
        selectSkill(skillId || ship.skills[0].id);
    }

    function buildSkillTab(skill) {
        const tab = createElement('button', 'sim-skill');
        tab.type = 'button';
        tab.dataset.value = skill.id;
        const text = createElement('span', 'sim-skill-text');
        text.append(createElement('b', '', skill.name));
        const note = [requirementText(data.getSkillById(skill.id).requirement), skill.isSupport && '지원 탄막'].filter(Boolean).join(' · ');
        if (note) text.append(createElement('small', '', note));
        tab.append(createImgElement(skill.icon, ''), text);
        return tab;
    }

    function selectSkill(skillId) {
        state.skillId = skillId;
        setUrlParams({ skill_id: skillId });
        markChoice(skillTabs, skillId);

        const skill = data.getSkillById(skillId);
        const facts = [['ID', skillId]];
        if (skill.trigger_cd != null) facts.unshift(['발동 쿨타임', `${skill.trigger_cd}초`]);
        renderFactLine(byId('skill-facts'), facts);
        byId('skill-desc').textContent = skill.desc
            ? formatSkillDesc(skill.desc, { descGetAdd: skill.desc_get_add, descGet: skill.desc_get })
            : '';
        renderWeapons();
    }

    async function renderWeapons() {
        const token = ++weaponToken;
        weaponBox.setAttribute('aria-busy', 'true');
        let failed = false;
        try {
            await data.ensureSkillWeaponsLoaded(state.skillId, state.level);
        } catch (error) {
            console.error('Weapon data load failed', error);
            failed = true;
        }
        if (token !== weaponToken) return;
        weaponBox.removeAttribute('aria-busy');

        renderWeaponRows(weaponBox, byId('weapon-title'), failed ? [] : shownWeapons(), {
            failed,
            bulletData: simEngine.allBulletData,
            barrageData: simEngine.allBarrageData,
            getWeapon: (id) => data.getWeaponById(id),
        });
    }

    /**
     * An aircraft launcher's own `damage` is a placeholder and must not be shown: its bombs and torpedoes are
     * listed instead. Some launchers (다이호 彩云 61016, recon) have none: their attack is their own barrage.
     */
    function shownWeapons() {
        return data.getWeaponIdsFromSkill(state.skillId, state.level)
            .filter((info, i, all) => all.findIndex((o) => o.weaponId === info.weaponId) === i)
            .flatMap((info) => {
                const carried = simEngine.getAircraft(info.weaponId)?.weapon_ID;
                return carried?.length ? carried.map((id) => ({ weaponId: String(id) })) : [info];
            });
    }
});
