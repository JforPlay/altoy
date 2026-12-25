/**
 * Shared by the node sheet-sync scripts and the browser's shipgirl-tracker sheet codec: keep it free of node
 * and DOM APIs.
 */

/**
 * CR outside quotes is ignored (CRLF input), inside quotes it is content. `delimiter`: a Google Sheets copy
 * yields TSV, a download yields CSV, and the tracker import accepts both.
 */
export function parseCsv(text, delimiter = ',') {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') { field += '"'; i++; continue; }
                inQuotes = false;
                continue;
            }
            field += ch;
            continue;
        }
        if (ch === '"') { inQuotes = true; continue; }
        if (ch === delimiter) { row.push(field); field = ''; continue; }
        if (ch === '\r') continue;
        if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
        field += ch;
    }
    if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
    return rows;
}

/**
 * Ignores whitespace: the sheet is hand-edited, and "장비 id" and "장비id" are the same column. Returns -1 when
 * absent.
 */
export function headerIndex(header, name) {
    const norm = (h) => (h ?? '').replace(/\s+/g, '');
    const want = norm(name);
    return header.findIndex((h) => norm(h) === want);
}

export function csvField(value) {
    const s = String(value ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
