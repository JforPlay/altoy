/**
 * Order: the step's expression (sprite name == script value, dialoguestoryplayer.lua:866; null for default
 * art), the manifest's `default`, '0', the smallest number. The last two are web-only: the game hides the
 * face layer there, but every extracted base has the face region cut out.
 */
export function pickFaceCandidates(expressionData, expression) {
    const faces = (expressionData?.faces || []).map(String);
    if (!faces.length) return [];

    const chain = [];
    if (expression !== undefined && expression !== null) chain.push(String(expression));
    if (typeof expressionData.default === 'string' && expressionData.default !== '') {
        chain.push(expressionData.default);
    }
    chain.push('0');
    const numeric = faces
        .filter(f => !Number.isNaN(Number(f)))
        .sort((x, y) => Number(x) - Number(y));
    if (numeric.length) chain.push(numeric[0]);

    const seen = new Set();
    const out = [];
    for (const c of chain) {
        if (faces.includes(c) && !seen.has(c)) {
            seen.add(c);
            out.push(c);
        }
    }
    if (!out.length) out.push(faces[0]);
    return out;
}
