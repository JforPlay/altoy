export const ID_HEADER = '클뜯 id';

export const CHECKED_HEADER = '검수';

/**
 * ARRAY ORDER IS THE CSV COLUMN ORDER and a contract with the sheet: append only, never reorder or remove.
 * `multi: true` = the sheet cell holds a comma-joined list.
 */
export const ATTRIBUTES = [
    {
        key: 'eyewear', header: '아이웨어', multi: false,
        values: ['없음', '안경', '선글라스', '고글', '안대'],
    },
    {
        key: 'posture', header: '자세', multi: false,
        values: ['서기', '엎드리기', '눕기', '앉기·무릎꿇기', '거꾸로', '기타'],
    },
    {
        // A separate axis from `posture` on purpose: "every 뒷모습" then filters across all postures.
        key: 'facing', header: '방향', multi: false,
        values: ['정면', '후면'],
    },
    {
        key: 'emphasis', header: '강조부위', multi: false,
        values: ['없음', '발바닥', '겨드랑이'],
    },
    {
        // Always the DOMINANT colour. No "다중색" value here: silver hair with pink tips must still match 은발.
        key: 'hairColor', header: '머리색', multi: false,
        values: ['금발', '갈색', '흑발', '은발·백발', '적발', '청발', '녹발', '분홍', '보라', '회색'],
    },
    {
        key: 'hairMultiTone', header: '머리 다중색', multi: false,
        values: ['단색', '브릿지', '그라데이션', '투톤', '기타'],
    },
    {
        // 오드아이 stays a VALUE here: it is rare, and there is no meaningful "dominant" eye colour to fall back
        // to.
        key: 'eyeColor', header: '눈색', multi: false,
        values: ['금색', '갈색', '흑색', '은색·회색', '적색', '청색', '녹색', '분홍', '보라', '오드아이'],
    },
    {
        key: 'beastFeatures', header: '수인특징', multi: true,
        values: ['없음', '동물귀', '꼬리', '뿔', '날개', '후광'],
    },
];

/**
 * Traits of the CHARACTER: every skin of one gid should agree, and the sync reports disagreements.
 * beastFeatures is deliberately NOT one: it records what is on her in that picture.
 */
export const CHARACTER_TRAIT_KEYS = ['hairColor', 'hairMultiTone', 'eyeColor'];

const NONE = '없음';

/**
 * BLANK and `없음` differ: blank = nobody has determined it (null), `없음` = positively none.
 * Multi cells split on ',' and trim, NOT on ', ': a curator may type `동물귀,꼬리`.
 */
export function parseAttributeCell(attr, raw) {
    const text = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
    if (!text) return { value: null, error: null };

    if (!attr.multi) {
        if (!attr.values.includes(text)) {
            return { value: null, error: `${attr.header}: "${text}" is not one of ${attr.values.join(' / ')}` };
        }
        return { value: text, error: null };
    }

    const parts = [];
    for (const part of text.split(',').map((p) => p.trim()).filter(Boolean)) {
        if (!attr.values.includes(part)) {
            return { value: null, error: `${attr.header}: "${part}" is not one of ${attr.values.join(' / ')}` };
        }
        if (!parts.includes(part)) parts.push(part);
    }
    if (!parts.length) return { value: null, error: null };
    if (parts.includes(NONE) && parts.length > 1) {
        return { value: null, error: `${attr.header}: "${NONE}" is exclusive — got "${parts.join(', ')}"` };
    }
    return { value: parts, error: null };
}

export function selectAttributes(keys) {
    if (!keys?.length) return ATTRIBUTES;
    for (const key of keys) {
        if (!ATTRIBUTES.some((a) => a.key === key)) {
            throw new Error(`unknown attribute "${key}" — known: ${ATTRIBUTES.map((a) => a.key).join(', ')}`);
        }
    }
    return ATTRIBUTES.filter((a) => keys.includes(a.key));
}

/**
 * Every attribute may be null: an abstaining model is worth more than a guessing one, and nulls become the
 * review worklist. `anyOf` rather than a union `type` array because that is what structured outputs support.
 */
export function buildLabelSchema(keys) {
    const attrs = selectAttributes(keys);
    const properties = {};
    for (const attr of attrs) {
        properties[attr.key] = {
            anyOf: [
                attr.multi
                    ? { type: 'array', items: { type: 'string', enum: attr.values } }
                    : { type: 'string', enum: attr.values },
                { type: 'null' },
            ],
        };
    }
    return {
        type: 'object',
        properties,
        required: attrs.map((a) => a.key),
        additionalProperties: false,
    };
}
