import { createImgElement, fetchJSONWithCache, getUrlParam, loadPageData, setUrlParams, shipgirlInfoUrl, showElement } from '../utils.js';
import { createWeaponSim, setupSkillWeapons } from './sim.weapon.controller.js';
import { findSupports } from './sim.weapon.list.js';
import { createElement, setupPicker, stageElements, startStage } from './sim.ui.js';

const TYPES = {
    barrage: { label: '탄막', className: 'badge sim-badge-barrage' },
    buff: { label: '버프', className: 'badge badge--success' },
};

document.addEventListener('DOMContentLoaded', async () => {
    const byId = (id) => document.getElementById(id);
    const { fireButton, ...stage } = stageElements();
    const sim = createWeaponSim(stage);
    let selected = null;

    startStage(sim.simEngine);
    // By faction, as the catalog comes.
    const [rows] = await loadPageData(() => Promise.all([
        fetchJSONWithCache('data/sim/cross_fleet_skills.json'),
        sim.data.loadSupportData(),
    ]), byId('detail-status'), {
        loadingMessage: '지원 스킬 데이터를 불러오는 중...',
        errorMessage: '지원 스킬 데이터를 불러올 수 없습니다.',
        contextLabel: 'Cross-fleet simulator',
    });

    const weapons = setupSkillWeapons(sim, fireButton);
    const linkedId = getUrlParam('skill_id');
    select(rows.find((row) => String(row.player_skill_id) === linkedId) || rows[0]);
    showElement('support-detail');

    const picker = setupPicker({
        find: ({ query, filter }) => findSupports(rows, { query, type: filter }),
        rowParts: (row) => ({
            icon: createImgElement(row.ship_icon, ''),
            name: row.ship_name,
            sub: row.skill_name,
            badge: createElement('span', TYPES[row.type].className, TYPES[row.type].label),
        }),
        countText: (n) => `지원 스킬 ${n}개`,
        isPicked: (row) => row === selected,
        onPick: select,
    });
    byId('ship-faction').addEventListener('click', () => picker.search(selected.faction));

    function select(row) {
        selected = row;
        setUrlParams({ skill_id: row.player_skill_id }, { replace: true });

        byId('ship-art').src = row.shipyard;
        byId('ship-name').textContent = row.ship_name;
        byId('ship-position').textContent = row.position;
        byId('ship-faction').textContent = row.faction;
        byId('ship-link').href = shipgirlInfoUrl(row.ship_name, row.ship_gid);
        byId('skill-icon').src = row.skill_icon;
        byId('skill-name').textContent = row.skill_name;
        byId('skill-type').textContent = TYPES[row.type].label;
        byId('skill-type').className = TYPES[row.type].className;
        byId('skill-retrofit').hidden = !row.retrofit;
        byId('skill-desc').textContent = row.trigger_text;

        // A buff has nothing to fire.
        const isBuff = row.type === 'buff';
        fireButton.disabled = isBuff;
        byId('barrage-detail').classList.toggle('hidden', isBuff);
        byId('skill-level').parentElement.classList.toggle('hidden', isBuff);
        weapons.show(row.fs_skill_id.map(String));
    }
});
