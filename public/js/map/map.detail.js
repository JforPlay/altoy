/**
 * map.detail.js
 * Renders all map detail panels: info cards, stats chips, node overlays, world/archive/exploration views.
 * Part of the map module group (viewer + data + detail + grid + compare).
 * calcClearEstimate is also exported and used by map.compare.js for the compare table.
 */

import { resolveUrl, shipgirlInfoUrl, getItemIconUrl, renderStatus, escapeHtml, fetchJSONWithCache, shipIconUrl } from '../utils.js';
import { getShipDropsForChapter, getShipInfo, getShipInfoByGid } from './map.data.js';

/**
 * Lazy boss index for the 보스 card's name + portrait, fetched on the first
 * detail-panel render rather than at page boot: it is 37 KB gzipped and the map
 * viewer's boot payload is tracked by `npm run report:route-boot`. Resolves to
 * null on failure — the card just hides.
 */
let bossIndexPromise = null;
function ensureBossIndex() {
    if (!bossIndexPromise) {
        bossIndexPromise = fetchJSONWithCache('data/boss/boss_data.json', { maxAge: 86400000 })
            .catch(() => null);
    }
    return bossIndexPromise;
}

/**
 * Fill the 보스 card once the index arrives; drop it if this icon is unknown.
 * boss-format.js is imported dynamically rather than at module scope so the map
 * viewer's boot payload stays flat — it is only needed once a detail panel opens.
 */
async function fillBossCard(targetEl, icon) {
    const card = targetEl.querySelector('.map-boss-card');
    if (!card) return;
    const [index, { bossPortraitUrl, bossPortraitFallbackAttr }] = await Promise.all([
        ensureBossIndex(),
        import('../boss-format.js'),
    ]);
    const rec = index && index[icon];
    if (!rec) {
        card.remove();
        return;
    }
    const identity = { icon, sid: rec.sid };
    const href = resolveUrl(`map/boss-viewer/?boss=${encodeURIComponent(icon)}`);
    card.querySelector('.map-boss-row').innerHTML =
        `<img class="map-boss-portrait" src="${escapeHtml(bossPortraitUrl(identity))}"
              alt="" loading="lazy"${bossPortraitFallbackAttr(identity, escapeHtml)} data-onfail="hide">
         <span class="map-boss-name">${escapeHtml(rec.name)}</span>
         <a class="btn btn-sm btn-outline" href="${escapeHtml(href)}">보스 도감</a>`;
}

/** Property limitation stat names → Korean */
const STAT_NAMES = {
    level: '레벨', cannon: '포격', torpedo: '뇌장', air: '항공',
    antiaircraft: '대공', reload: '장전', hit: '명중', dodge: '회피',
    speed: '속력', luck: '운',
};

/** Ship type codes → Korean (for limitation display) */
const SHIP_TYPE_NAMES = {
    1: '구축', 2: '경순', 3: '중순', 4: '순전', 5: '전함',
    6: '경항모', 7: '항모', 8: '잠수', 9: '항순', 10: '항전',
    12: '공작', 13: '중장갑', 18: '초순', 20: '풍범', 21: '구감',
    quzhu: '구축', qingxun: '경순', zhongxun: '중순',
    zhan: '전함', hang: '항모', qinghang: '경항모',
    qianting: '잠수', hangzhan: '항전', hangxun: '항순',
};

/** Star condition types from chapterconst.lua GetAchieveDesc */
const STAR_CONDITIONS = {
    1: '적 중요 함대 격파',
    2: '호위 함대 격파',
    3: '모든 적함 격파',
    4: '출격 인원수 제한',
    5: '특정 함종 미포함',
    6: 'Full Combo 완성 및 클리어',
};

/**
 * Calculate battle composition and estimates for a chapter clear.
 * Rules: elites first, boss as soon as it appears, normals fill the rest.
 * Multi-stage boss (model=12): multiple boss fights with separate refresh counts.
 */
export function calcClearEstimate(chapter) {
    const exps = chapter.expeditions || {};
    const eliteFleets = exps.elite || [];
    const normalFleets = exps.normal || [];
    const bossFleets = exps.boss || [];
    const limit = chapter.use_oil_limit || [];
    const isMultiBoss = chapter.model === 12 && chapter.multi_boss_refresh;

    // For multi-stage boss: total non-boss battles = boss_refresh,
    // but there are multiple boss fights interspersed
    const bossCount = isMultiBoss ? bossFleets.length : (bossFleets.length > 0 ? 1 : 0);
    const preBossBattles = chapter.boss_refresh || 0;
    const totalBattles = preBossBattles + bossCount;

    // Phase-based refresh arrays — sum each to get guaranteed per-clear spawn counts.
    // ai_refresh → champion (엘리트 in-game, type-12 diamond cells)
    // elite_refresh → strong-normal (강한 일반, type-4 cells)
    const championBattles = (chapter.ai_refresh || []).reduce((a, b) => a + b, 0);
    const strongNormalSpawns = (chapter.elite_refresh || []).reduce((a, b) => a + b, 0);

    // Clamp to remaining pre-boss slots in case a map over-declares. `eliteBattles` kept as
    // the variable name for historical compat (EXP calc below slices eliteFleets by it).
    const eliteBattles = Math.min(strongNormalSpawns, Math.max(0, preBossBattles - championBattles));
    const normalBattles = Math.max(0, preBossBattles - championBattles - eliteBattles);

    // EXP calculations
    const eliteExps = eliteFleets.slice(0, eliteBattles).map(f => f.exp || 0);
    const normalExps = normalFleets.map(f => f.exp || 0);
    const bossExpTotal = bossFleets.reduce((sum, f) => sum + (f.exp || 0), 0);

    // Commander EXP
    const eliteCmdExps = eliteFleets.slice(0, eliteBattles).map(f => f.exp_commander || 0);
    const normalCmdExps = normalFleets.map(f => f.exp_commander || 0);
    const bossCmdTotal = bossFleets.reduce((sum, f) => sum + (f.exp_commander || 0), 0);

    // Ship EXP: elite sum + normal avg * normalBattles + all bosses
    const eliteExpTotal = eliteExps.reduce((a, b) => a + b, 0);
    const normalAvgExp = normalExps.length > 0 ? normalExps.reduce((a, b) => a + b, 0) / normalExps.length : 0;
    const normalExpMin = normalExps.length > 0 ? Math.min(...normalExps) : 0;
    const normalExpMax = normalExps.length > 0 ? Math.max(...normalExps) : 0;

    const shipExpMin = eliteExpTotal + normalExpMin * normalBattles + bossExpTotal;
    const shipExpMax = eliteExpTotal + normalExpMax * normalBattles + bossExpTotal;
    const shipExpAvg = Math.round(eliteExpTotal + normalAvgExp * normalBattles + bossExpTotal);

    // Commander EXP
    const eliteCmdTotal = eliteCmdExps.reduce((a, b) => a + b, 0);
    const normalAvgCmd = normalCmdExps.length > 0 ? normalCmdExps.reduce((a, b) => a + b, 0) / normalCmdExps.length : 0;
    const cmdExpAvg = Math.round(eliteCmdTotal + normalAvgCmd * normalBattles + bossCmdTotal);

    // Oil estimate: use_oil_limit = [mob_cap, boss_cap, sub_cap]
    let oilMob = 0;
    let oilBoss = 0;
    let oilSub = 0;
    let oilTotal = null;
    if (limit.length >= 2) {
        oilMob = limit[0];
        oilBoss = limit[1];
        oilSub = limit.length >= 3 ? limit[2] : 0;
        // Mob battles (elite + normal) use mob cap, boss battles use boss cap
        oilTotal = oilMob * preBossBattles + oilBoss * bossCount;
    }

    // EXP per oil ratio
    const expPerOil = oilTotal > 0 ? (shipExpAvg / oilTotal) : null;

    return {
        totalBattles,
        bossCount,
        championBattles,
        eliteBattles,
        normalBattles,
        shipExpMin,
        shipExpMax,
        shipExpAvg,
        cmdExpAvg,
        oilMob,
        oilBoss,
        oilSub,
        oilTotal,
        expPerOil,
        hasOilLimit: limit.length >= 2,
        isMultiBoss,
        multiBossRefresh: chapter.multi_boss_refresh || null,
    };
}

/** One card of the detail grid. `tone` picks the icon color (.info-card-icon--*). */
function infoCard({ icon, tone, label, body, extraClass = '' }) {
    return `<div class="info-card${extraClass}">
        <div class="info-card-header">
            <div class="info-card-icon info-card-icon--${tone}"><span class="material-symbols-outlined">${icon}</span></div>
            <div class="info-card-label">${label}</div>
        </div>
        <div class="info-card-body">${body}</div>
    </div>`;
}

const imgTag = (cls, src, alt = '') =>
    (src ? `<img class="${cls}" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy" data-onfail="hide">` : '');

/** 함순이 드랍 card. `drops`: [{ ship, bossOnly, pity }] */
function shipDropCard(drops) {
    const cards = drops.map(({ ship, bossOnly, pity }) => {
        const name = escapeHtml(ship.name);
        const title = `${name}${bossOnly ? ' (보스 한정)' : ''}${pity ? ' (확정)' : ''}`;
        return `<a href="${shipgirlInfoUrl(ship.name, ship.gid)}" class="ship-drop-card rarity-${ship.rarity}" title="${title}">${
            imgTag('ship-drop-portrait', shipIconUrl(ship.shipyard), ship.name)
        }<div class="ship-drop-name">${name}</div>${
            bossOnly ? '<span class="ship-drop-boss badge badge--danger">보스</span>' : ''
        }</a>`;
    });
    return infoCard({
        icon: 'sailing', tone: 'ship', label: '함순이 드랍', extraClass: ' full-width',
        body: `<div class="ship-drop-grid card-grid">${cards.join('')}</div>`
    });
}

/** 별 조건: star conditions, clears to 100%, threat levels, loop badge. */
function starCard(chapter) {
    let body = '';
    for (let i = 1; i <= 3; i++) {
        const starReq = chapter[`star_require_${i}`];
        if (!starReq) continue;
        const num = chapter[`num_${i}`] || 0;
        let desc = STAR_CONDITIONS[starReq] || `조건 ${starReq}`;
        if (starReq === 2 && num > 0) desc = `호위 함대 ${num}회 격파`;
        else if (starReq === 4 && num > 0) desc = `출격 인원수 ${num}명 이하`;
        else if (starReq === 6 && num > 0) desc = `Full Combo ${num}회 완성 및 클리어`;
        body += `<div class="condition-row"><span style="color:#eab308">${'⭐'.repeat(i)}</span> ${desc}</div>`;
    }

    if (chapter.progress_boss > 0) {
        body += `<div class="map-detail-divider"><span style="color:var(--accent-blue)">100% 달성까지 필요한 클리어 횟수:</span> <b style="color:var(--primary-color)">${Math.ceil(100 / chapter.progress_boss)}회</b></div>`;
    }

    const risks = chapter.risk_levels;
    if (risks?.length > 0) {
        const maxClears = risks[0][0];
        const tiers = risks.map((r, i) => (i === risks.length - 1 ? '안전' : `${maxClears - r[1] + 1}회`));
        body += `<div class="${chapter.progress_boss ? 'mt-xs' : 'map-detail-divider'}"><span class="text-warning">위협레벨:</span> ${tiers.join(' → ')}<br><span class="text-dim">총 ${maxClears}회 클리어</span></div>`;
    }

    if (chapter.has_loop) body += '<div class="loop-badge badge badge--info">🔄 주회 가능</div>';
    return infoCard({ icon: 'star', tone: 'star', label: '별 조건', body });
}

/** 클리어 정보: battles, fuel and EXP for one clear. */
function clearCard(chapter, est) {
    const stat = (label, value, sub) => `<div class="clear-stat">
        <div class="clear-stat-label">${label}</div>
        <div class="clear-stat-value">${value}</div>
        ${sub ? `<div class="clear-stat-sub">${sub}</div>` : ''}
    </div>`;

    // 강한 일반 (type-4) and 일반 (type-6) are both "mob battles" in the game's auto-mode
    // battle-count display — they tick the same boss_refresh counter. Merge for display;
    // the internal eliteBattles split is still used by the EXP estimate.
    const mobBattles = est.eliteBattles + est.normalBattles;
    const stats = [stat('전투 횟수', `${est.totalBattles}전`, [
        est.championBattles > 0 ? `엘리트 ${est.championBattles}` : null,
        mobBattles > 0 ? `일반 ${mobBattles}` : null,
        est.isMultiBoss ? `보스 ${est.bossCount}` : '보스 1',
    ].filter(Boolean).join(' + '))];

    if (est.hasOilLimit) {
        const [mob, boss, sub] = chapter.use_oil_limit;
        const withSub = est.oilSub > 0 ? est.oilTotal + est.oilSub * est.totalBattles : 0;
        stats.push(stat(
            '예상 연료',
            est.oilTotal.toLocaleString() + (withSub ? ` <span style="font-size:0.75rem;font-weight:400;color:var(--text-muted)">(잠수 ${withSub.toLocaleString()})</span>` : ''),
            `일반 ${mob} / 보스 ${boss}${sub ? ` / 잠수 ${sub}` : ''}`
        ));
    }
    stats.push(stat('함순이 EXP', est.shipExpAvg.toLocaleString(), est.shipExpMin === est.shipExpMax
        ? '' : `${est.shipExpMin.toLocaleString()} ~ ${est.shipExpMax.toLocaleString()}`));
    if (est.cmdExpAvg > 0) stats.push(stat('지휘관 EXP', est.cmdExpAvg.toLocaleString()));
    if (est.expPerOil !== null) stats.push(stat('EXP/연료', est.expPerOil.toFixed(2)));
    if (chapter.event_pt) stats.push(stat('이벤트 pt', chapter.event_pt.toLocaleString(), '클리어당'));

    let body = `<div class="clear-stats">${stats.join('')}</div>`;
    if (est.isMultiBoss && est.multiBossRefresh) {
        let cumulative = 0;
        const stages = est.multiBossRefresh.map((r) => `${cumulative += r}전째`);
        body += `<div class="mt-xs text-muted" style="font-size:0.75rem">보스 출현: ${stages.join(' → ')}</div>`;
    }
    return infoCard({ icon: 'bar_chart', tone: 'oil', label: '클리어 정보', body });
}

/** 아이템 드랍: plain items, and boxes shown as a header with their contents. */
function itemDropCard(drops) {
    const label = (name) => `<span class="drop-item-name">${escapeHtml(name)}</span>`;
    const items = drops.map((drop) => {
        const inner = imgTag('drop-icon', getItemIconUrl(drop.icon)) + label(drop.name);
        const title = `title="${escapeHtml(drop.name)}"`;
        if (!drop.sub_items?.length) return `<span class="drop-item" ${title}>${inner}</span>`;
        const subs = drop.sub_items.map((sub) => `<span class="drop-sub-item ${sub.rarity ? `drop-sub-rarity-${sub.rarity}` : ''}" title="${escapeHtml(sub.name)}">${
            imgTag('drop-sub-icon', getItemIconUrl(sub.icon)) + label(sub.name)}</span>`);
        return `<div class="drop-group"><div class="drop-group-header" ${title}>${inner}</div><div class="drop-group-items">${subs.join('')}</div></div>`;
    });
    return infoCard({
        icon: 'inventory_2', tone: 'drop', label: '아이템 드랍', extraClass: ' full-width',
        body: `<div class="drop-list">${items.join('')}</div>`
    });
}

/**
 * Render the main info card grid: star conditions, boss, clear estimate, property limitations,
 * fleet limitations, item drops, and ship drops. A card shows only when the chapter has its data.
 */
export function renderMapInfo(chapter, targetEl) {
    if (!chapter) return;
    const cards = [starCard(chapter)];

    // Shell only; fillBossCard() adds name + portrait once the lazy boss index resolves.
    const bossIcon = Array.isArray(chapter.icon) ? chapter.icon[0] : null;
    if (bossIcon) {
        cards.push(infoCard({
            icon: 'skull', tone: 'ship', label: '보스', extraClass: ' map-boss-card', body: '<div class="map-boss-row"></div>'
        }));
    }

    const est = calcClearEstimate(chapter);
    if (est.totalBattles > 0) cards.push(clearCard(chapter, est));

    // Hard mode only: stat floors, then the ship types each slot accepts.
    if (chapter.property_limitation?.length > 0) {
        cards.push(infoCard({
            icon: 'tune', tone: 'fleet', label: '출격 조건',
            body: chapter.property_limitation.map(([stat, , value]) =>
                `<span class="stat-req"><span class="stat-req-name">${STAT_NAMES[stat] || stat}</span> <span class="stat-req-value">≥ ${value}</span></span>`).join('')
        }));
    }
    if (chapter.limitation?.length > 0) {
        const slotHtml = (slot) => {
            const types = slot.filter((t) => t !== 0).map((t) => SHIP_TYPE_NAMES[t] || t).join(' / ');
            return types ? `<span class="fleet-limit-slot">${types}</span>` : '';
        };
        cards.push(infoCard({
            icon: 'anchor', tone: 'fleet', label: '편성 제한',
            body: chapter.limitation.map((fleet, i) =>
                `<div class="mb-xs">함대 ${i + 1}:</div>${fleet.map(slotHtml).join('')}`).join('')
        }));
    }

    if (chapter.item_drops?.length > 0) cards.push(itemDropCard(chapter.item_drops));
    const shipDrops = getShipDropsForChapter(String(chapter.id));
    if (shipDrops.length > 0) cards.push(shipDropCard(shipDrops.map((ship) => ({ ship, bossOnly: ship.bossOnly }))));

    targetEl.innerHTML = `<div class="info-grid">${cards.join('')}</div>`;
    if (bossIcon) fillBossCard(targetEl, bossIcon);
}

/** Quick stat chips. `yes` true / false colors the value. */
function statChips(chips) {
    return chips.map(({ icon, label, value, yes }) => `<div class="map-stat-chip">
        <span class="stat-icon material-symbols-outlined">${icon}</span>
        <span class="stat-label">${label}</span>
        <span class="stat-value${yes === undefined ? '' : yes ? ' stat-value--yes' : ' stat-value--no'}">${value}</span>
    </div>`).join('');
}

/** Render quick stats chips (oil, ammo, air dominance, boss refresh, fleet count, oil cap) for standard maps. */
export function renderStats(chapter, targetEl) {
    if (!chapter) return;
    const hasOilCap = chapter.use_oil_limit?.length >= 2;
    targetEl.innerHTML = statChips([
        { icon: 'local_gas_station', label: '연료', value: chapter.oil },
        { icon: 'bomb', label: '탄약', value: chapter.ammo_total },
        { icon: 'flight', label: '제공', value: chapter.air_dominance },
        { icon: 'swords', label: '보스출현', value: `${chapter.boss_refresh}전` },
        { icon: 'groups', label: '함대', value: chapter.group_num + (chapter.submarine_num ? ` + 잠수${chapter.submarine_num}` : '') },
        ...(chapter.unlocklevel > 0 ? [{ icon: 'lock', label: '레벨', value: `Lv.${chapter.unlocklevel}` }] : []),
        { icon: 'oil_barrel', label: '기름상한', value: hasOilCap ? 'O' : 'X', yes: hasOilCap },
    ]);
}

/** Render world chapter stat chips (enemy level, difficulty). */
export function renderWorldStats(chapter, targetEl) {
    targetEl.innerHTML = statChips([
        { icon: 'swords', label: '적 레벨', value: `Lv.${chapter.expedition_level}` },
        { icon: 'speed', label: '난이도', value: chapter.difficulty },
    ]);
}

/** 특별 보상: the 60-clear reward of an archive chapter, a ship (type 4) or an item. */
function specialDropCard(chapter) {
    const drop = chapter.special_drop;
    const when = `<div class="text-muted" style="font-size:0.78rem">${drop.count}회 클리어 시 획득</div>`;
    const reward = (image, name) => `<div style="display:flex;align-items:center;gap:0.75rem">${image}<div>${name}${when}</div></div>`;
    const picture = (src, alt, style) => (src
        ? `<img style="width:3rem;height:3rem;border-radius:0.5rem;${style}" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy" data-onfail="hide">`
        : '');

    let body;
    if (drop.type === 4) {
        const ship = getShipInfoByGid(drop.id) || getShipInfo(drop.id);
        if (ship) {
            const url = shipgirlInfoUrl(ship.name, ship.gid);
            const image = picture(shipIconUrl(ship.shipyard), ship.name, 'object-fit:cover');
            body = reward(
                image && `<a href="${url}">${image}</a>`,
                `<a href="${url}" style="font-weight:600;text-decoration:none;color:var(--text-primary)">${escapeHtml(ship.name)}</a>`
            );
        } else {
            body = `<div>${drop.count}회 클리어 시 함순이 획득 (ID: ${drop.id})</div>`;
        }
    } else {
        body = reward(
            picture(drop.icon && getItemIconUrl(drop.icon), '', 'object-fit:contain;background:var(--bg-elevated);padding:0.2rem'),
            `<span style="font-weight:600">${escapeHtml(drop.name || `아이템 #${drop.id}`)}</span>`
        );
    }
    if (chapter.special_drop_display) {
        body += `<div class="text-muted mt-xs" style="font-size:0.78rem">드랍 해역: ${chapter.special_drop_display.map((d) => d[1]).join(', ')}</div>`;
    }
    return infoCard({ icon: 'emoji_events', tone: 'star', label: `특별 보상 (${drop.count}회 클리어)`, extraClass: ' full-width', body });
}

/** Archive chapters: the standard cards, then the special reward and the per-map ship drops. */
export function renderArchiveInfo(chapter, targetEl) {
    renderMapInfo(chapter, targetEl);
    const drops = chapter.ship_drops_archive || [];
    const extra = (chapter.special_drop ? specialDropCard(chapter) : '')
        + (drops.length > 0 ? shipDropCard(drops
            .map((d) => ({ ship: getShipInfo(d.id), bossOnly: d.type === 1, pity: d.pity }))
            .filter((d) => d.ship)) : '');
    targetEl.querySelector('.info-grid')?.insertAdjacentHTML('beforeend', extra);
}

/** Render world chapter info cards: clear conditions (exploration maps only) and basic info. */
export function renderExplorationInfo(chapter, targets, targetEl) {
    const cards = [];
    if (targets.length > 0) {
        cards.push(infoCard({
            icon: 'military_tech', tone: 'condition', label: '달성 조건',
            body: targets.map((target) => `<div class="condition-row${target.hidden ? ' condition-row--hidden' : ''}">
                <span style="font-weight:600;min-width:4.5rem">${target.target_name}</span>
                <span>${target.target_desc}</span>
                ${target.hidden ? '<span class="badge badge--neutral">숨겨진 조건</span>' : ''}
            </div>`).join('')
        }));
    }
    cards.push(infoCard({
        icon: 'info', tone: 'info', label: '해역 정보',
        body: `<div>적 레벨: Lv.${chapter.expedition_level}</div><div>난이도: ${chapter.difficulty}</div>${
            chapter.hazard_level ? `<div>위험도: ${chapter.hazard_level}</div>` : ''}`
    }));
    targetEl.innerHTML = `<div class="info-grid">${cards.join('')}</div>`;
}

/**
 * Render fleet detail for the clicked grid node in the floating overlay.
 * Maps attachType to the correct expedition list (boss/elite/normal/guarder/champion).
 * Shows only name, level, EXP, and commander EXP — no ship list.
 */
export function renderNodeDetail(attachType, chapter, targetEl, titleEl) {
    const exps = chapter.expeditions || {};
    let fleets = [];
    let title = '';

    if (attachType === 8) {
        fleets = exps.boss || [];
        title = '보스 함대';
    } else if (attachType === 12) {
        // Champion (엘리트 in-game): from ai_expedition_list
        fleets = exps.champion || [];
        title = '엘리트 함대';
    } else if (attachType === 4) {
        // 강한 일반: elite fleets + guarder fleets
        fleets = [...(exps.elite || []), ...(exps.guarder || [])];
        title = '강한 일반 · 호위 함대';
    } else {
        // Normal enemy (6, 7): normal + guarder fleets
        fleets = [...(exps.normal || []), ...(exps.guarder || [])];
        title = '일반 · 호위 함대';
    }

    if (titleEl) titleEl.textContent = title;

    if (fleets.length === 0) {
        renderStatus(targetEl, '함대 정보 없음', 'empty', { compact: true });
        return;
    }

    const boss = (fleet) => fleet.type === 99 || fleet.type === 94;
    targetEl.innerHTML = fleets.map((fleet) => `<div class="map-detail-card">
        <div class="map-detail-card-title fleet-type--${boss(fleet) ? 'boss' : 'normal'}">${escapeHtml(fleet.name)}</div>
        <div class="map-detail-card-body">Lv.${fleet.level} · EXP ${fleet.exp}${fleet.exp_commander > 0 ? ` · 지휘관 EXP ${fleet.exp_commander}` : ''}</div>
    </div>`).join('');
}
