/**
 * Type 3. The game's only override, calcSpeed (battletorpedobulletunit.lua:12-16), adds ship buffs, which the
 * simulator does not have. Dive / surface state (OXY_STATE / diveFilter) is not modelled on purpose.
 */

import { BulletUnit } from '../bullet-unit.js';

export class TorpedoBulletUnit extends BulletUnit {}
