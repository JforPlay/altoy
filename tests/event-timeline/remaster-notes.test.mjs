import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { findOrphanNotes } from '../../public/js/event-timeline.remaster.model.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = rel => JSON.parse(readFileSync(join(here, '../..', rel), 'utf8'));
const notes = read('src/data/remaster_banner_notes.json');
const data = read('public/data/event-timeline/remaster_banners.json');
const events = read('src/data/kr_event_timeline.json');

test('every note and timelineRows ID matches something', () => {
    assert.deepEqual(findOrphanNotes(notes, data, events), []);
});

test('committed remaster_banners.json rewards are well-formed', () => {
    assert.ok(data.banners.length > 0, 'no banners');
    for (const b of data.banners) {
        assert.ok(b.rewards.some(r => r.kind === 'ship'), `banner ${b.id} has no ship`);
        for (const r of b.rewards) {
            const where = `banner ${b.id} reward ${r.kind}:${r.id}`;
            assert.equal(typeof r.kind, 'string', where);
            assert.equal(typeof r.id, 'number', where);
            assert.equal(typeof r.name, 'string', where);
            assert.equal(typeof r.source, 'string', where);
        }
    }
});
