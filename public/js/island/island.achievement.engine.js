/**
 * achievements.json arrives fully resolved by the WSL processor: reward name/icon/rarity are joined and the
 * game's $2 placeholder is substituted (series `desc` carries the slot marker N, each stage its own finished
 * `text`).
 */

import { fetchJSON, loadPageData, escapeHtml, dataForToyUrl } from '../utils.js';
import { itemFrame } from './island.ui.js';

'use strict';

const ALL_GROUPS = 'all';
const compactNumber = new Intl.NumberFormat('ko', { notation: 'compact', maximumFractionDigits: 1 });

const byId = (id) => document.getElementById(id);

async function init() {
    const data = await loadPageData(
        () => fetchJSON('data/island/achievements.json'),
        byId('achievement-list'),
        {
            loadingMessage: '업적 데이터를 불러오는 중...',
            errorMessage: '업적 데이터를 불러오지 못했습니다.',
            contextLabel: '[Achievement Module]'
        }
    );
    if (!data) return;

    const groups = data.groups.map(group => ({ ...group, series: data.series.filter(series => series.group === group.id) }));
    renderFilter(groups, data.series.length);
    byId('achievement-list').innerHTML = groups.map(renderGroup).join('');

    byId('achievement-filter').addEventListener('click', (e) => {
        const button = e.target.closest('.isl-tab');
        if (button) showGroup(button.dataset.group);
    });
}

function showGroup(group) {
    byId('achievement-filter').querySelectorAll('.isl-tab').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.group === group));
    });
    byId('achievement-list').querySelectorAll('.achv-group').forEach(section => {
        section.hidden = group !== ALL_GROUPS && section.dataset.group !== group;
    });
}

const artUrl = (name) => dataForToyUrl(`island/islandachievement/${name}.webp`);

/** 50,000,000 → 5000만: six stages have to fit in one row. */
function shortNumber(value) {
    return value < 10000 ? value.toLocaleString() : compactNumber.format(value);
}

/** What a category gives in all. Furniture is left out: a different piece in nearly every achievement. */
function rewardTotals(series) {
    const totals = new Map();
    series.flatMap(({ stages }) => stages).forEach(({ award }) => {
        if (award.kind === 'furniture') return;
        const total = totals.get(award.icon) || { ...award, count: 0 };
        total.count += award.count;
        totals.set(award.icon, total);
    });
    // Characters last: they stand for themselves, the rest are sums.
    return [...totals.values()].sort((a, b) => (a.kind === 'invitation') - (b.kind === 'invitation'));
}

function renderFilter(groups, total) {
    const button = (id, art, name, count) => `
        <button type="button" class="isl-tab" data-group="${id}" aria-pressed="${id === ALL_GROUPS}">
            ${art}${escapeHtml(name)} <small>${count}</small>
        </button>
    `;
    byId('achievement-filter').innerHTML = [
        button(ALL_GROUPS, '<span class="material-symbols-outlined" aria-hidden="true">emoji_events</span>', '전체', total),
        ...groups.map(({ id, icon, name, series }) => button(id, `<img src="${artUrl(icon)}" alt="">`, name, series.length))
    ].join('');
}

const rewardFrame = ({ icon, name, rarity }) => itemFrame(dataForToyUrl(`${icon}.webp`), name, rarity);

function renderGroup({ id, icon, name, series }) {
    return `
        <section class="isl-group achv-group" data-group="${id}">
            <header class="isl-group-head achv-group-head">
                <img class="achv-emblem" src="${artUrl(icon)}" alt="">
                <div class="isl-headline">
                    <h3 class="isl-title">${escapeHtml(name)}</h3>
                    <p class="isl-facts">업적 ${series.length}개</p>
                </div>
                <div class="achv-totals">
                    <span>보상 합계</span>
                    ${rewardTotals(series).map(award => `
                        <span title="${escapeHtml(`${award.name} ×${award.count.toLocaleString()}`)}">${rewardFrame(award)}${award.kind === 'invitation' ? '' : `<b>${shortNumber(award.count)}</b>`}</span>
                    `).join('')}
                </div>
            </header>
            ${series.map(renderSeries).join('')}
        </section>
    `;
}

function renderSeries(series) {
    // The KR client ships series 2/3/4 with rotated name/desc text. The real one leads, and the shipped one stays
    // on the page, so that it can be found from what the game shows.
    const { name, desc } = series.correction || series;
    return `
        <article class="achv-series">
            <header>
                <h4>${escapeHtml(name)}</h4>
                <p>${escapeHtml(desc).replace('N', '<b>N</b>')}</p>
                ${series.correction ? `<p class="achv-shipped"><span class="badge badge--warning">표기 오류</span> 게임 표기: ${escapeHtml(series.name)} · ${escapeHtml(series.desc)}</p>` : ''}
            </header>
            <ol class="achv-stages">${series.stages.map(renderStage).join('')}</ol>
        </article>
    `;
}

function renderStage({ stage, num, text, correct_text: correctText, award }) {
    const count = award.count > 1 ? ` <b>×${shortNumber(award.count)}</b>` : '';
    return `
        <li class="achv-stage" title="${escapeHtml(`${correctText || text}: ${award.name} ×${award.count.toLocaleString()}`)}">
            ${rewardFrame(award)}
            <span class="achv-target"><img src="${artUrl(`achv_stage_${stage}`)}" alt="${stage}단계">${shortNumber(num)}</span>
            <span class="achv-award">${escapeHtml(award.name.replace(/^아일랜드 /, ''))}${count}</span>
        </li>
    `;
}

export { init, rewardTotals, shortNumber };
