/**
 * Tests for the pure core of scripts/recap-results.mjs (한해 돌아보기 poll results).
 * No network — main() is CLI-guarded and never runs on import.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, readForm, splitChoices, stampDate, exportUrl, tally } from '../../scripts/recap-results.mjs';

// A live form's FB_PUBLIC_LOAD_DATA_, cut down: a candidate checkbox, a section header, a written
// answer, a radio with an image option, a rating.
const FORM_HTML = `<script>var FB_PUBLIC_LOAD_DATA_ = [null,[null,[
[1,"후보 질문 (최대 2개)",null,4,[[11,[["U01 윌리엄 D 포터",null,null,null,0],["U02 렉싱턴Ⅱ, 그리고",null,null,null,0]],0]]],
[2,"섹션",null,6],
[3,"한마디로?",null,1,[[33,null,0]]],
[4,"3D숙소  함순이",null,2,[[44,[["없음..",null,null,null,0,["s-blob"]],["앵커리지",null,null,null,0]],0]]],
[5,"하반기 평가",null,18,[[55,[["1"],["2"],["3"],["4"],["5"]],1]]]
]]];</script>`;

test('parseCsv: quoted commas, escaped quotes, newlines inside quotes, CRLF rows', () => {
    assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\r\n,\r\n'), [['a', 'b'], ['x, y', 'say "hi"\nthere'], ['', '']]);
});

test('readForm: answerable questions with type, title and option order; sections dropped', () => {
    assert.deepEqual(readForm(FORM_HTML).map(({ title, type, options }) => [title, type, options.length]), [
        ['후보 질문 (최대 2개)', 4, 2], ['한마디로?', 1, 0], ['3D숙소  함순이', 2, 2], ['하반기 평가', 18, 5],
    ]);
    assert.throws(() => readForm('<html>no form</html>'), /FB_PUBLIC_LOAD_DATA_/);
});

test('splitChoices: option names containing ", " stay whole; text that is no option is only counted', () => {
    const opts = ['U01 윌리엄 D 포터', 'U02 렉싱턴Ⅱ, 그리고'];
    assert.deepEqual(splitChoices('U01 윌리엄 D 포터, U02 렉싱턴Ⅱ, 그리고', opts), { values: opts, unknown: 0 });
    assert.deepEqual(splitChoices('U02 렉싱턴Ⅱ, 그리고, 내 맘대로 적은 답', opts), { values: ['U02 렉싱턴Ⅱ, 그리고'], unknown: 1 });
    assert.deepEqual(splitChoices('', opts), { values: [], unknown: 0 });
});

test('stampDate: the sheet timestamp formats → the response day', () => {
    assert.equal(stampDate('2026. 12. 15 오후 6:58:17'), '2026-12-15');
    assert.equal(stampDate('12/5/2026 18:58:17'), '2026-12-05');
    assert.equal(stampDate('언제'), null);
});

test('exportUrl: a response sheet link → its CSV export; anything else → null', () => {
    assert.equal(exportUrl('https://docs.google.com/spreadsheets/d/14aHK_x-Y/edit?resourcekey=&gid=1708732608#gid=1708732608'),
        'https://docs.google.com/spreadsheets/d/14aHK_x-Y/export?format=csv&gid=1708732608');
    assert.equal(exportUrl('https://docs.google.com/spreadsheets/d/14aHK_x-Y/edit'), 'https://docs.google.com/spreadsheets/d/14aHK_x-Y/export?format=csv&gid=0');
    assert.equal(exportUrl('https://example.com/spreadsheets/d/x'), null);
});

test('tally: totals only — votes per code, voters per question, extras in form order; written answers never copied', () => {
    const header = ['타임스탬프', '후보 질문 (최대 2개)', '한마디로?', '3D숙소 함순이', '하반기 평가'];
    const rows = [
        ['2026. 12. 15 오후 6:58:17', 'U01 윌리엄 D 포터, U02 렉싱턴Ⅱ, 그리고', '비밀 의견', '앵커리지', '3'],
        ['2026. 12. 15 오후 9:01:00', 'U02 렉싱턴Ⅱ, 그리고', '', '기타: 내가 쓴 이름', '5'],
        ['2026. 12. 16 오전 1:00:00', '', '또 다른 의견', '', ''],
    ];
    const imgOf = (name) => (name === '앵커리지' ? 'anchorage.webp' : null);
    const { results, warnings } = tally({ header, rows }, readForm(FORM_HTML), { codes: new Set(['U01', 'U02']), imgOf, now: '2026-12-16T00:00:00.000Z' });
    assert.deepEqual(results, {
        updated: '2026-12-16T00:00:00.000Z',
        responses: 3,
        days: [['2026-12-15', 2], ['2026-12-16', 1]],
        questions: { U: { voters: 2, votes: { U01: 1, U02: 2 } } },
        extra: [
            { title: '3D숙소 함순이', kind: 'choice', voters: 2, other: 1, options: [{ label: '없음..', n: 0 }, { label: '앵커리지', n: 1, img: 'anchorage.webp' }] },
            { title: '하반기 평가', kind: 'scale', voters: 2, other: 0, options: ['1', '2', '3', '4', '5'].map((label) => ({ label, n: label === '3' || label === '5' ? 1 : 0 })) },
        ],
    });
    assert.ok(!JSON.stringify(results).includes('의견') && !JSON.stringify(results).includes('내가 쓴'));
    assert.deepEqual(warnings, []);
});

test('tally: a code the snapshot lacks and a form question missing from the sheet are warnings', () => {
    const { results, warnings } = tally({ header: ['타임스탬프', '후보 질문 (최대 2개)'], rows: [['2026. 12. 15 오후 1:00:00', 'U01 윌리엄 D 포터']] },
        readForm(FORM_HTML), { codes: new Set(['U02']), now: 'x' });
    assert.deepEqual(results.questions.U, { voters: 1, votes: {} });
    assert.ok(warnings.some((w) => w.includes('U01')));
    assert.ok(warnings.some((w) => w.includes('하반기 평가')));
});
