/** The real modules on the committed data. Import it before anything that reads `state`. */
import { readFileSync } from 'node:fs';
import { buildFiles } from '../../scripts/split_simulator_data.mjs';
import { setup as setupCalc } from '../../public/js/simulators/fleet-sim.calc.js';
import { loadAllData, setup as setupData } from '../../public/js/simulators/fleet-sim.data.js';

globalThis.localStorage = { getItem: () => null };
globalThis.window = { location: { pathname: '/' } };
// fleet_sim.json is a git-ignored build output, so it is derived here from the committed tables.
const weaponFile = JSON.stringify(buildFiles()['fleet_sim.json']);
globalThis.fetch = async (url) => new Response(String(url).endsWith('/fleet_sim.json') ? weaponFile :
  readFileSync(new URL(`../../public/data/${String(url).split('/data/')[1] ?? String(url).replace(/^\/?data\//, '')}`, import.meta.url)));
export const state = {};
setupData(state);
setupCalc(state);
await loadAllData();
