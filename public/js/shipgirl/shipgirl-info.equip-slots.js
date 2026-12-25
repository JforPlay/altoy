/**
 * Mirrors the game's equipment screen, which hides efficiency for device slots (`not isDevice()` in
 * shipequipview.lua).
 * Keep DOM-dependent imports out of this module: it is node-tested.
 */

'use strict';

import {
  DEVICE_EQUIP_TYPES, LB_BONUS_TEXT, LIMIT_BREAK_NAMES, limitBreakSteps,
} from '../ship-stat-table.js';
import { escapeHtml } from '../utils.js';

export { DEVICE_EQUIP_TYPES };

// Aircraft equip types — equiptype.lua AirDomainEquip. Slots holding these
// report a 함재기 (plane) count rather than a 포좌 (mount) count.
export const AIRCRAFT_EQUIP_TYPES = new Set([7, 8, 9, 12]);

export function slotIsWeapon(typeIds) {
  return Array.isArray(typeIds) && typeIds.some(id => !DEVICE_EQUIP_TYPES.has(id));
}

export function isAircraftSlot(typeIds) {
  return Array.isArray(typeIds) && typeIds.some(id => AIRCRAFT_EQUIP_TYPES.has(id));
}

export function formatEfficiency(profFinal, profBase = null, retrofitDelta = 0) {
  const final = Math.round(profFinal * 100);
  const baseRounded = (profBase != null) ? Math.round(profBase * 100) : null;
  const lbBase = (baseRounded != null && baseRounded !== final) ? baseRounded : null;
  const out = { final, lbBase, deltaPercent: 0, withRetrofit: null };
  if (retrofitDelta > 0) {
    out.deltaPercent = Math.round(retrofitDelta * 100);
    out.withRetrofit = Math.round((profFinal + retrofitDelta) * 100);
  }
  return out;
}

export function formatMountProgression(ship, baseList, slotIndex, isAircraft = false) {
  const word = isAircraft ? '함재기' : '포좌';
  const steps = limitBreakSteps(ship, baseList).filter(s => baseList[s.key]);
  if (steps.length === 0) return `${word} 0`;
  const counts = steps.map(s => baseList[s.key][slotIndex]);
  const first = counts[0];
  const max = Math.max(...counts);
  if (max === first) return `${word} ${first}`;
  const at = steps[counts.findIndex(c => c === max)];
  return `${word} ${first} → ${max} (${at.label})`;
}

export function buildSlotViewModels(ship, getTypeName) {
  const prof = ship.equipment_proficiency || [];           // MLB efficiency
  const profBase = ship.equipment_proficiency_base || [];  // LB0 efficiency (optional)
  // `mounts` is the firing 포좌 count; `base_list` is the weapon-unit count, which on a 전함 주포 slot is the
  // charge-stack cap (주포 장전 상한) instead.
  const baseList = ship.mounts || ship.base_list || {};
  const out = [];

  for (let slotIndex = 0; slotIndex < 3; slotIndex++) {
    const slotNo = slotIndex + 1;
    const typeIds = ship['equip_' + slotNo] || [];
    if (typeIds.length === 0) continue;
    if (!slotIsWeapon(typeIds)) continue;
    const p = prof[slotIndex];
    if (p == null) continue;

    const retrofitDelta = (ship.retrofit && ship.retrofit.bonus
      && ship.retrofit.bonus['equipment_proficiency_' + slotNo]) || 0;

    const aircraft = isAircraftSlot(typeIds);
    const retroTypes = ship.retrofit && ship.retrofit['equip_' + slotNo];
    const retrofitTypeNote = (retroTypes && JSON.stringify(retroTypes) !== JSON.stringify(typeIds))
      ? retroTypes.map(id => getTypeName(id)).join('/')
      : null;

    out.push({
      slotNo,
      typeName: typeIds.map(id => getTypeName(id)).join('/'),
      eff: formatEfficiency(p, profBase[slotIndex] ?? null, retrofitDelta),
      mountText: formatMountProgression(ship, baseList, slotIndex, aircraft),
      preload: (ship.preload_count || [])[slotIndex] || 0,
      retrofitTypeNote,
    });
  }
  return out;
}

/** The max-star bonus is never in the game's text except on 하얼빈, whose own phrase already states it. */
export function renderLimitBreakCards(ship) {
  const rungs = ship.limit_break || [];
  if (rungs.length === 0) return '';

  const cards = rungs.map((rung, i) => {
    const wrong = new Set(rung.w || []);
    const items = rung.t.map((text, k) => wrong.has(k)
      ? `<li class="lb-wrong"><s>${escapeHtml(text)}</s></li>`
      : `<li>${escapeHtml(text)}</li>`)
      .concat((rung.x || []).map(text => `<li class="lb-extra">${escapeHtml(text)} *</li>`));
    const bonus = i === rungs.length - 1 && !rung.t.some(text => text.includes('살포'))
      && LB_BONUS_TEXT[ship.lb_bonus];
    if (bonus) items.push(`<li class="lb-bonus">${bonus}</li>`);
    return `
        <div class="equip-slot-card">
          <div class="equip-slot-head">${LIMIT_BREAK_NAMES[i + 1]}</div>
          <ul class="lb-effects">${items.join('')}</ul>
        </div>`;
  }).join('');

  const note = rungs.some(r => r.x || r.w)
    ? '<p class="lb-note">* 인게임 설명에 없거나 설명과 다른 실제 수치입니다. 취소선은 실제 수치와 맞지 않는 설명입니다.</p>'
    : '';
  return `<div class="equip-slot-grid">${cards}</div>${note}`;
}

export function renderEquipSlotSection(ship, getTypeName) {
  const slots = buildSlotViewModels(ship, getTypeName);
  if (slots.length === 0) return '';

  const cards = slots.map(s => {
    const effValue = s.eff.lbBase != null
      ? `${s.eff.lbBase}% → ${s.eff.final}%`
      : `${s.eff.final}%`;
    const retroEff = s.eff.withRetrofit != null
      ? ` <span class="equip-slot-eff-retrofit">(개조 +${s.eff.deltaPercent}% → ${s.eff.withRetrofit}%)</span>`
      : '';
    const retroTypeNote = s.retrofitTypeNote
      ? `<div class="equip-slot-retrofit-note">개조 후: ${s.retrofitTypeNote}</div>`
      : '';
    return `
        <div class="equip-slot-card">
          <div class="equip-slot-head">슬롯 ${s.slotNo} · ${s.typeName}</div>
          <div class="equip-slot-eff">효율 ${effValue}${retroEff}</div>
          <div class="equip-slot-mounts">${s.mountText}${s.preload ? ` · 시작 시 장전 ${s.preload}` : ''}</div>
          ${retroTypeNote}
        </div>`;
  }).join('');

  const ladder = renderLimitBreakCards(ship);
  return `
      <div class="equip-slot-section">
        <h3 class="section-title">장비 효율${ladder ? ' · 한계돌파' : ''}</h3>
        <div class="equip-slot-grid">${cards}</div>
        ${ladder}
      </div>`;
}
