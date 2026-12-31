/** Barrages whose condition counts the fleet, held to the KR skill text. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { state } from './real-fleet.mjs';
import { evalGate, fleetCount } from '../../public/js/engine/damage/battle-sim.gates.js';
import { simulateFleetDamage } from '../../public/js/simulators/fleet-sim.damage.js';

const by = (name) => state.shipData.find((s) => s.name === name);
/** names: slot 0-2 주력, 3-5 전열. Returns how often each barrage of the ship goes off. */
async function casts(who, names, window = 92) {
    return Object.fromEntries((await barrages(who, names, window)).map((w) => [`${w.label} ${w.bulletsPerSalvo}`, w.salvoCount]));
}
async function barrages(who, names, window = 92, gear = [], wanted = (w) => w.cadence) {
    const fleet = names.map((name) => name && {
        gid: by(name).gid, level: 125, equips: [0, 1, 2, 3, 4].map((i) => (name === who && gear[i] ? { id: gear[i], level: 10 } : null)),
    });
    const { perShip } = await simulateFleetDamage(fleet, { kind: 'preset', presetKey: 'heavy', window, overrides: { hp: 1e12 } });
    return perShip.find((s) => s.ref === by(who).gid).perWeapon.filter(wanted);
}
const total = (rows) => Object.values(rows).reduce((a, b) => a + b, 0);

test('a barrage that needs others of her nation waits for them', async () => {
    // 꼬마 아카기 12070: 사쿠라 엠파이어 세 척부터 12초마다.
    assert.equal(total(await casts('꼬마 아카기', ['꼬마 아카기'])), 0);
    assert.equal(total(await casts('꼬마 아카기', ['꼬마 아카기', '아카기', '엔터프라이즈'])), 0);
    assert.ok(total(await casts('꼬마 아카기', ['꼬마 아카기', '아카기', '카가'])) > 0);
});

test('the chance goes up with the allies the text counts', async () => {
    // 스트라스부르 150250: 70%, +15% per other 비시아 ship, 30% at most.
    const vichy = ['르 마르스', '타르투', '보클랭'];
    const n = async (k) => total(await casts('스트라스부르', ['스트라스부르', null, null, ...vichy.slice(0, k)]));
    const [one, two, three] = [await n(0), await n(1), await n(2)];
    assert.ok(Math.abs(two / one - 85 / 70) < 0.01 && Math.abs(three / one - 100 / 70) < 0.01, `${one} ${two} ${three}`);
});

test('the stronger version takes the place of the plain one', async () => {
    // 다이도(μ장비) 13810: alone in the 전열 she fires half of what the 강화형 has.
    const dido = (rows) => Object.keys(rows).filter((k) => k.includes('발라드 합주') && !k.startsWith('지속'));
    assert.equal(dido(await casts('다이도(μ장비)', ['엔터프라이즈', null, null, '다이도(μ장비)'])).length, 1);
    assert.equal(dido(await casts('다이도(μ장비)', ['엔터프라이즈', null, null, '다이도(μ장비)', '캐신'])).length, 2);
    // 르 테리블 29762: every 8 salvos of 주포 without another destroyer, every 10 with one.
    const terrible = async (names) => Math.max(...Object.entries(await casts('르 테리블', names))
        .filter(([k]) => k.includes('특수 탄막-르 테리블')).map(([, n]) => n));
    const [alone, company] = [await terrible([null, null, null, '르 테리블']), await terrible([null, null, null, '르 테리블', '캐신'])];
    assert.ok(alone > company && company > 0, `${alone} ${company}`);
    // 나가토·META 801370: the 강화 is for a fleet WITHOUT 사쿠라 엠파이어.
    const [free, sakura] = [await casts('나가토·META', ['나가토·META']), await casts('나가토·META', ['나가토·META', '아카기'])];
    assert.ok(total(free) > total(sakura) && total(sakura) > 0);
});

test('her own tags are the live ones, the others keep those of the battle start', () => {
    const unit = { slot: 0, fleet: [{ slot: 0, tags: new Set(['A']) }, { slot: 3, tags: new Set(['A']) }] };
    const gate = (tag, n, target = 'TargetAllHelp') => ({ check_target: [target, 'TargetShipTag'], ship_tag_list: [tag], minTargetNumber: n });
    assert.equal(evalGate(gate('A', 2), unit, new Map([['A', 1]])), true);
    assert.equal(evalGate(gate('A', 2), unit, new Map()), false, 'she lost it');
    assert.equal(evalGate(gate('stamp', 1, 'TargetSelf'), unit, new Map([['stamp', 1]])), true);
});

test('a condition on the enemy is not answered with the fleet', () => {
    const unit = { slot: 0, fleet: [{ slot: 0, tags: new Set(['A']) }, { slot: 3, tags: new Set(['A']) }] };
    const foe = { check_target: ['TargetAllFoe', 'TargetShipTag'], ship_tag_list: ['A'], minTargetNumber: 1 };
    assert.equal(evalGate(foe, unit, new Map()), false);
});

test('every condition in the barrage data that counts allies can be read', () => {
    const graph = JSON.parse(readFileSync(new URL('../../public/data/sim/fleet_sim_graph.json', import.meta.url)));
    const unit = { slot: 0, fleet: [{ slot: 0, tags: new Set(), formation: 'onFlagShip' }] };
    const unread = new Set();
    for (const node of Object.values(graph.b)) {
        for (const { a } of node.e || []) {
            const tokens = [].concat(a?.check_target || []);
            if (!tokens.length || tokens.some((t) => /Harm|Foe|Armor|HP/.test(t))) continue;
            if (fleetCount(a, unit, new Map()) === null) unread.add(tokens.join('+'));
        }
    }
    assert.deepEqual([...unread], []);
});

test('a barrage hears the skills beside it, the ones that fire nothing included', async () => {
    const named = async (who, names, text) => Object.entries(await casts(who, names)).find(([k]) => k.includes(text))?.[1] ?? 0;
    // 와일드 그로스 109130: at each 우드 엘리먼트, which her skill 109140 gives her for every airstrike.
    assert.ok(await named('세리 글로스', ['세리 글로스'], '와일드 그로스') > 1);
    // 800680: "[섬멸의 횃불·셰필드] 발동 시".
    const sheffield = [null, null, null, '셰필드·META'];
    assert.ok(await named('셰필드·META', sheffield, '섬멸의 횃불') > 0);
    // "주포로 12회 명중 시, 또는 [섬멸의 횃불·셰필드] 발동 시"
    assert.ok(await named('셰필드·META', sheffield, '퀵 드로우') > await named('셰필드·META', sheffield, '섬멸의 횃불'));
});

test('릿카\'s beam takes the form her gear or an ally unlocks', async () => {
    // 108012: 배틀 트랙토 맥스 / 나미코 swap the beam for a stronger one, 버스터 보르 / 핫스 add two at her sides.
    const beams = async (allies, gear) => (await barrages('타카라다 릿카', [null, null, null, '타카라다 릿카', ...allies], 92, gear))
        .filter((w) => w.label.includes('그리드 빔')).map((w) => w.dps).sort((a, b) => b - a);
    const [plain, worn, given, twin] = [await beams([]), await beams([], [89300]), await beams(['나미코']), await beams(['핫스'])];
    assert.deepEqual([plain, worn, given, twin].map((b) => b.length), [1, 1, 1, 2]);
    assert.ok(worn[0] > plain[0] * 1.3 && given[0] > plain[0] * 1.3, `${plain} ${worn} ${given}`);
});

test('a skill can fire her own weapon once more: one tube, one mount, or the whole airstrike', async () => {
    const rows = async (who, slot, gear = []) => {
        const all = await barrages(who, Array.from({ length: slot + 1 }, (_, i) => (i === slot ? who : null)), 92, gear, () => true);
        return [all.filter((w) => !w.cadence), all.filter((w) => w.label.startsWith('추가 발사'))];
    };
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6 * Math.abs(b), `${a} ${b}`);
    // 카게로 2051: 30% of her torpedo launches go twice.
    const [kagero, [torpedo]] = await rows('카게로', 3, [null, 35240]);
    const own = kagero.find((w) => w.label === '어뢰');
    near(torpedo.oneSalvoExpected, own.oneSalvoExpected);
    near(torpedo.salvoCount, 0.3 * (own.salvoCount - 1));   // the loaded tube goes at 0 seconds, inside the cooldown
    // 위치타 2061: 25% of the shots of her 주포, and one of her two mounts fires again.
    const [wichita, [gun]] = await rows('위치타', 3);
    const main = wichita.find((w) => w.label === '주포');
    assert.equal(main.mounts, 2);
    near(gun.oneSalvoExpected * main.mounts, main.oneSalvoExpected);
    assert.ok(gun.salvoCount > 0 && gun.salvoCount <= 0.25 * main.salvoCount * main.mounts);
    // 튀링겐 15450: her 부포 does not reach the boss from the back row, the extra shots neither.
    const [, thuringen] = await rows('튀링겐', 0, [null, 42240]);
    assert.deepEqual(thuringen.map((w) => w.excluded), [true]);
    // 할포드 18790: every airstrike goes out twice.
    const [halford, planes] = await rows('할포드', 3, [null, null, 39240]);
    const air = halford.filter((w) => w.airMitigation != null && w.label === '항공기');
    assert.ok(air.length && air[0].salvoCount > 1);
    assert.deepEqual(planes.map((w) => [w.salvoCount, w.oneSalvoExpected]), air.map((w) => [w.salvoCount, w.oneSalvoExpected]));
});

test('a barrage that waits for hits goes off, as often as her text says', async () => {
    const front = (who) => [null, null, null, who];
    const rows = async (who, text, fleet = front(who), gear = []) => (await barrages(who, fleet, 92, gear)).filter((w) => w.label.includes(text));
    const count = (list, cadence) => list.filter((w) => w.cadence === cadence).map((w) => w.salvoCount);
    // 키타카제 18180: every 8 torpedoes that hit. 610mm 4연장 어뢰 has four, so every second launch.
    const [launches] = (await barrages('키타카제', front('키타카제'), 92, [null, 35240], () => true)).filter((w) => w.label === '어뢰').map((w) => w.salvoCount);
    const extra = Math.floor(launches / 2);
    assert.ok(extra >= 1);
    assert.deepEqual(count(await rows('키타카제', '6연뢰', front('키타카제'), [null, 35240]), '8회 명중마다'), [extra, extra]);
    // 팬시 150560: 24 hits of her 주포, again and again. 르 말랭's 전용 장비 is read by the KR-text gate.
    const [fancy] = await rows('팬시', '심연의 포화 세례', front('팬시'), [11240]);
    assert.ok(fancy.salvoCount >= 2, `${fancy.salvoCount}`);
    // 르 테리블 14930: four stacks of five hits each fire her barrage once more, beside the one every 20초.
    assert.deepEqual([...new Set(count(await rows('르 테리블', 'Terrible Terror'), '명중 누적 시'))], [1]);
    // 비토리오 쿠니베르티 18950: 36 shells per torpedo launch, a special launch at every tenth.
    const [special, smoke] = (await rows('비토리오 쿠니베르티', '보라색 달')).map((w) => w.salvoCount);
    assert.equal(special, Math.floor((smoke * 6) / 10), `${special} ${smoke}`);
});
