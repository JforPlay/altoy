/**
 * Runs are grouped by 원본ID on the rerun/상시편입 rows of kr_event_timeline.json, which points at the anchor run's
 * ID. Never match by name at runtime: names drift in the hand-kept data.
 */

const MS_PER_DAY = 86400000;

/** Formats: "2018. 5. 15" (KR) and "2017/09/21 ~ 2017/09/30" (JP range, gives the start). */
export function parseEventDate(str) {
    if (typeof str !== 'string') return null;
    const head = str.split('~')[0];
    const m = head.match(/(\d{4})\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{1,2})/);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const d = new Date(year, month - 1, day);
    if (Number.isNaN(d.getTime())) return null;
    return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? d : null;
}

export function daysBetween(a, b) {
    if (!a || !b) return null;
    return Math.floor((b - a) / MS_PER_DAY);
}

/**
 * gaps[i] = days between runs[i] and runs[i+1], null when a date is missing; dateless runs sort last. A 원본ID
 * pointing at a missing ID keeps the row as its own group, so a bad hand edit still renders.
 */
export function buildGroups(events) {
    const ids = new Set(events.map(e => String(e.ID)));
    const buckets = new Map();
    for (const event of events) {
        const ref = String(event.원본ID ?? '').trim();
        let key = String(event.ID);
        if (ref) {
            if (ids.has(ref)) key = ref;
            else console.warn(`[event-timeline] 원본ID ${ref} (row ${event.ID}) matches no event — treating as standalone`);
        }
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(event);
    }

    const groups = new Map();
    for (const [key, rows] of buckets) {
        const runs = rows
            .map(event => ({ event, date: parseEventDate(event.날짜) }))
            .sort((a, b) => {
                if (a.date && b.date) return a.date - b.date;
                if (a.date) return -1;
                if (b.date) return 1;
                return (parseInt(a.event.ID) || 0) - (parseInt(b.event.ID) || 0);
            });
        const gaps = [];
        for (let i = 1; i < runs.length; i++) {
            gaps.push(daysBetween(runs[i - 1].date, runs[i].date));
        }
        const anchorRun = runs.find(r => String(r.event.ID) === key) ?? runs[0];
        const latestRun = runs[runs.length - 1];
        groups.set(key, {
            key,
            runs,
            gaps,
            anchor: anchorRun.event,
            latestRun,
            latestStatus: latestRun.event.복각여부 || '',
            latestDate: latestRun.date
        });
    }
    return groups;
}

export function gapLabel(group, i) {
    if (i < 1 || group.gaps[i - 1] == null) return null;
    const prev = group.runs[i - 1].event.복각여부;
    const prefix = prev === '상시편입' ? '상시' : (prev || '이전 런');
    return `${prefix} 후 +${group.gaps[i - 1]}일`;
}
