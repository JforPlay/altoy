/**
 * Cut the full simulator tables in data/sim (weapon_property, barrage_template,
 * bullet_template: ~35 MB) down to what each page can reach.
 *
 * Output (data/sim/weapon_chunks/, git-ignored):
 *   chunk_index.json  weapon id -> chunk number, for the weapon and aircraft simulators
 *   chunk_XXX.json    { weapons, barrages, bullets } for CHUNK_SIZE reachable weapons
 *   equips.json       { weapons, barrages, bullets, aircraft, skills } for the equipment pages
 *   equip_skins.json  { weapons, barrages, bullets } for the equipment-skin preview
 *   fleet_sim.json    { weapons, barrages, bullets, aircraft } for the fleet simulator
 *
 * Usage: node scripts/split_simulator_data.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHUNK_SIZE = 200;
const DATA_DIR = fileURLToPath(new URL('../public/data/', import.meta.url));
const OUTPUT_DIR = path.join(DATA_DIR, 'sim', 'weapon_chunks');
const AIRCRAFT_EQUIP_TYPES = new Set([7, 8, 9, 12, 15]);

const read = (file) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf-8'));
/** barrage_ID / bullet_ID are arrays on most weapons and a bare number on a few. */
const toArray = (v) => (v == null ? [] : [].concat(v));

/** Build every output file as { name: content }. */
export function buildFiles() {
    const weaponTable = read('sim/weapon_property.json');
    const barrageTable = read('sim/barrage_template.json');
    const bulletTable = read('sim/bullet_template.json');
    const aircraftTable = read('sim/aircraft_template.json');
    const skillTable = read('sim/skill_data_template.json');
    const equips = Object.values(read('equip/equip_data_full.json'));

    /** The weapons plus everything they point at: base chain, barrages, bullets, shrapnel. */
    function closure(weaponIds) {
        const out = { weapons: {}, barrages: {}, bullets: {} };
        const add = (table, store, id) => {
            if (!table[id] || store[id]) return null;
            return (store[id] = table[id]);
        };
        const addBarrage = (id) => add(barrageTable, out.barrages, id);
        const addBullet = (id) => {
            const shrapnel = add(bulletTable, out.bullets, id)?.extra_param?.shrapnel;
            for (const part of Object.values(shrapnel || {})) {
                if (part?.barrage_ID) addBarrage(part.barrage_ID);
                if (part?.bullet_ID) addBullet(part.bullet_ID);
            }
        };
        const addWeapon = (id) => {
            const weapon = add(weaponTable, out.weapons, id);
            if (!weapon) return;
            if (weapon.base) addWeapon(weapon.base);
            toArray(weapon.barrage_ID).forEach(addBarrage);
            toArray(weapon.bullet_ID).forEach(addBullet);
        };
        for (const id of weaponIds) addWeapon(id);
        return out;
    }

    /** An aircraft launcher shares its id with an aircraft row, whose weapons are the real payload. */
    const payload = (id) => {
        for (let row = aircraftTable[id]; row; row = aircraftTable[row.base]) {
            if (row.weapon_ID) return row.weapon_ID;
        }
        return [];
    };
    const withPayload = (ids) => ids.flatMap((id) => [id, ...payload(id)]);
    /** The aircraft rows sharing an id with `ids`, with their base chain. */
    const aircraftRows = (ids) => {
        const out = {};
        for (const id of ids) {
            for (let key = id; aircraftTable[key] && !out[key]; key = aircraftTable[key].base) out[key] = aircraftTable[key];
        }
        return out;
    };
    const levelWeapons = (list) => list.flatMap((e) => (e.levels || []).flatMap((l) => l.weapon_id || []));

    // Simulators: every weapon a skill effect fires, and every aircraft equip.
    const fired = [];
    (function collect(node) {
        if (!node || typeof node !== 'object') return;
        if (node.arg_list?.weapon_id) fired.push(node.arg_list.weapon_id);
        Object.values(node).forEach(collect);
    })(read('sim/skill_weapon_data.json'));
    const planes = levelWeapons(equips.filter((e) => AIRCRAFT_EQUIP_TYPES.has(e.type)));
    const reachable = [...new Set(withPayload([...fired, ...planes]).map(Number))]
        .filter((id) => weaponTable[id])
        .sort((a, b) => a - b);

    const files = {};
    const weaponToChunk = {};
    let chunkCount = 0;
    for (let i = 0; i < reachable.length; i += CHUNK_SIZE) {
        const ids = reachable.slice(i, i + CHUNK_SIZE);
        for (const id of ids) weaponToChunk[id] = chunkCount;
        files[`chunk_${String(chunkCount).padStart(3, '0')}.json`] = closure(ids);
        chunkCount++;
    }
    files['chunk_index.json'] = { chunkCount, weaponToChunk, totalWeapons: reachable.length };

    // Equipment pages.
    const equipWeapons = levelWeapons(equips);
    const equipSkills = equips.flatMap((e) => (e.levels || [])
        .flatMap((l) => [...(l.skill_id || []), ...(l.hidden_skill_id || [])].map((entry) => entry[0])));
    const spSkills = Object.values(read('sim/spweapon_data.json')).flatMap((w) => (w.skill_upgrade || []).flat());
    files['equips.json'] = {
        ...closure(withPayload(equipWeapons)),
        aircraft: aircraftRows(equipWeapons),
        skills: Object.fromEntries([...equipSkills, ...spSkills].filter((id) => skillTable[id]).map((id) => [id, skillTable[id]])),
    };

    const skins = Object.values(read('equip/equip_skin_template.json'));
    files['equip_skins.json'] = closure(skins.flatMap((s) => toArray(s?.weapon_ids)));

    // Fleet simulator: equips, each ship's empty-slot weapons, and what the battle graph fires.
    const shipWeapons = read('ship_info_data.json').flatMap((s) => s.default_equip_list || []);
    const graphWeapons = Object.values(read('sim/fleet_sim_graph.json').s)
        .flatMap((node) => (node.e || []).flatMap((effect) => toArray(effect.a?.weapon_id)));
    const fleetWeapons = [...equipWeapons, ...shipWeapons, ...graphWeapons];
    files['fleet_sim.json'] = { ...closure(withPayload(fleetWeapons)), aircraft: aircraftRows(fleetWeapons) };
    return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const files = buildFiles();
    fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    let total = 0;
    for (const [name, content] of Object.entries(files)) {
        const json = JSON.stringify(content);
        fs.writeFileSync(path.join(OUTPUT_DIR, name), json);
        total += json.length;
    }
    const { chunkCount, totalWeapons } = files['chunk_index.json'];
    console.log(`Simulator data: ${totalWeapons} weapons in ${chunkCount} chunks, ${(total / 1048576).toFixed(1)} MB in all`);
}
