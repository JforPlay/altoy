/**
 * recap.view.js
 * HTML builders for 한해 돌아보기 (/recap/): hero tiles, facet panel, the month → update-day
 * timeline, the 투표 모드 ballot (one section per form question, a full-width check bar
 * per candidate), the 결과 view (poll totals: podiums, ranked bars, highlights) and the viewer caption. Pure string builders — every data value goes
 * through escapeHtml; the entry module (recap.page.js) owns state and events.
 */
import { escapeHtml as esc, resolveUrl, normalizeRomanNumerals } from '../utils.js';
import { tier, title, optionText, weekday, FACETS, facetValues, rankResults, factionVotes, characterVotes,
    kstStamp, scaleAverage } from './recap.model.js';

const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const SRC_SHORT = { '시즌 패스': '패스', 서약: '서약', 배포: '배포' };

/** 함순이: type · faction. Skin: theme · tier · price or how it was obtained. */
export function sub(it) {
    if (it.kind === 'ship') return `${it.type} · ${it.faction}`;
    return `${it.type} · ${tier(it)} · ${it.price ? `${it.price.toLocaleString()}젬` : it.src}`;
}

/** 함순이 DB / 일러·대사 link for one item (gid-threaded). */
export function detailUrl(it) {
    if (it.kind === 'ship') return resolveUrl(`shipgirl/shipgirl-info/?ship=${encodeURIComponent(it.name)}&gid=${it.gid}`);
    const c = encodeURIComponent(normalizeRomanNumerals(it.char));
    return resolveUrl(`skin/skin-detail-viewer/?character=${c}&skin=${encodeURIComponent(it.full)}&gid=${it.gid}`);
}

function badges(it) {
    const t = tier(it);
    return `<span class="rc-badges"><span class="rarity-badge rarity-${esc(it.rarity)}">${esc(it.rarity)}</span>`
        + `${t && t !== '일반' ? `<span class="rc-tbadge">${esc(t)}</span>` : ''}`
        + `${SRC_SHORT[it.src] ? `<span class="rc-tbadge rc-src" data-src="${esc(it.src)}">${SRC_SHORT[it.src]}</span>` : ''}</span>`;
}

/** Timeline card; `i` indexes the viewer list. */
function card(it, i) {
    return `<button type="button" class="rc-card rarity-${esc(it.rarity)}" data-view="${i}" title="${esc(title(it))}">
        <img loading="lazy" src="${esc(it.img)}" alt="">${badges(it)}
        <span class="rc-meta"><span class="rc-t1">${esc(it.name)}</span><span class="rc-t2">${esc(it.kind === 'ship' ? sub(it) : it.char)}</span></span></button>`;
}

export function heroTiles(p) {
    const gems = p.skins.reduce((n, s) => n + s.price, 0);
    const tiles = [
        [p.ships.length, '신규 함순이'], [p.skins.length, '스킨 (개조 제외)'], [new Set(p.items.map((i) => i.date)).size, '업데이트'],
        [p.events.filter((e) => e.kind === '콜라보').length, '콜라보 이벤트'],
        // the Ruby asset utils.js createGemIconImg uses for every skin price
        [`${(gems / 10000).toFixed(1)}만`, `유료 스킨 합계 젬 ≈ ${(gems / 9900).toFixed(1)} 깡트럭`,
            `<img class="rc-gem" src="${esc(resolveUrl('assets/icon/60px-Ruby.webp'))}" alt="">`],
    ];
    return tiles.map(([b, s, icon = '']) => `<div class="rc-tile"><b>${icon}${esc(b)}</b><span>${esc(s)}</span></div>`).join('');
}

export function rangeText(p) {
    const [from, to] = p.range;
    const first = p.eventsByDay.get(from)?.[0]?.name;
    return `${from.replaceAll('-', '.')}${first ? ` 「${first}」` : ''}부터 ${to.replaceAll('-', '.')}까지`;
}

/** Facet chips with disjunctive counts; one-kind facets say so. */
export function facetPanel(p, state, counts) {
    return FACETS.map((f) => {
        const scope = f.scope === 'all' ? '' : ` <em>· ${f.scope === 'ship' ? '함순이' : '스킨'}만</em>`;
        const chips = facetValues(p, f).map((v) => {
            const n = counts[f.key].get(v) || 0;
            const on = state.sel[f.key].has(v);
            return `<button type="button" class="chip${on ? ' active' : ''}${n ? '' : ' rc-zero'}" data-f="${f.key}" data-v="${esc(v)}" aria-pressed="${on}">${esc(v)}<small>${n}</small></button>`;
        }).join('');
        return `<div class="rc-fg"><h4>${esc(f.label)}${scope}</h4><div class="rc-chips">${chips}</div></div>`;
    }).join('');
}

function monthLabel(ym, year) {
    const [y, m] = ym.split('-');
    return { y: Number(y) === year ? '' : `${y}년`, m: `${+m}월` };
}

/**
 * Timeline view. `flat` collects the shown items in page order for the viewer.
 * @returns {{ html: string, rail: string }}
 */
export function timeline(groups, p, flat) {
    const push = (it) => { flat.push(it); return card(it, flat.length - 1); };
    let html = '';
    let rail = '';
    for (const { ym, days } of groups) {
        const { y, m } = monthLabel(ym, p.year);
        const ns = days.reduce((n, d) => n + d.ships.length, 0);
        const nk = days.reduce((n, d) => n + d.skins.length, 0);
        rail += `<a href="#m${ym}" data-sec="m${ym}" class="${ns + nk ? '' : 'rc-dim'}"><b>${y ? `${y.slice(2, 4)}.` : ''}${m}</b> ${ns + nk || ''}</a>`;
        if (!ns && !nk) continue;
        const urs = days.flatMap((d) => d.ships).filter((s) => s.rarity === 'UR').map((s) => s.name);
        const moving = days.flatMap((d) => d.skins).filter((s) => ['듀얼', 'L2D+', 'L2D'].includes(tier(s))).length;
        html += `<section class="rc-month" id="m${ym}"><div class="rc-mh"><div><div class="rc-y">${y}</div><div class="rc-m">${m}</div></div>
            <div class="rc-ms">신규 ${ns} · 스킨 ${nk}${moving ? `<br>L2D급 ${moving}` : ''}${urs.length ? `<br><span class="rarity-badge rarity-UR">UR</span> ${esc(urs.join(', '))}` : ''}</div></div><div>`;
        for (const d of days) {
            const evs = d.events.map((e) => `<span class="rc-ev"><span class="rc-k" data-k="${esc(e.kind)}">${esc(e.kind)}</span>${esc(e.name)}`
                + `${e.link ? ` <a href="${esc(e.link)}" target="_blank" rel="noopener">공지↗</a>` : ''}</span>`).join('');
            html += `<div class="rc-day"><div class="rc-dh"><span class="rc-dd">${md(d.date)} <small>(${weekday(d.date)})</small></span>`
                + `<span class="rc-evs">${evs || '<span class="rc-ev"><span class="rc-k">업데이트</span></span>'}</span></div>`;
            if (d.ships.length) html += `<div class="rc-lbl">신규 함순이 ${d.ships.length}</div><div class="rc-grid">${d.ships.map(push).join('')}</div>`;
            if (d.skins.length) html += `<div class="rc-lbl">스킨 ${d.skins.length}</div><div class="rc-grid">${d.skins.map(push).join('')}</div>`;
            html += '</div>';
        }
        html += '</div></section>';
    }
    return { html, rail };
}

/** Ballot card: the image opens the full illust; the check bar below is the form option. */
function ballotCard(it, i, readOnly) {
    const ship = it.kind === 'ship';
    return `<div class="rc-bcard" data-num="${esc(it.num)}">
        <button type="button" class="rc-bimg" data-view="${i}" title="전체 일러스트 보기"><img loading="lazy" src="${esc(it.img)}" alt="${esc(title(it))}">
            ${badges(it)}<span class="rc-zoom">전체 일러 ⤢</span></button>
        <button type="button" class="rc-bcheck" data-pick="${esc(it.num)}" role="checkbox" aria-checked="false" aria-label="${esc(optionText(it))}"${readOnly ? ' aria-disabled="true"' : ''}>
            <span class="rc-box" aria-hidden="true">✓</span><span class="rc-tx"><span class="rc-t1"><span class="rc-code">${esc(it.num)}</span>${esc(ship ? it.name : it.char)}</span>
            <span class="rc-t2">${esc(ship ? `${it.type} · ${it.faction} · ${md(it.date)}` : it.name)}</span></span></button></div>`;
}

/**
 * Ballot view: the form's questions in order; search/filters narrow each question.
 * `lists[i]` = the candidates shown for question i. Read-only (poll closed) shows picks only.
 * @returns {{ html: string, rail: string, shown: number }}
 */
export function ballot(p, lists, flat, readOnly) {
    let html = readOnly
        ? '<div class="rc-intro">투표가 끝난 해예요. 이 브라우저(또는 Drive 동기화)에 남은 <b>내 선택</b>만 보여 드려요.</div>'
        : `<div class="rc-intro">질문마다 후보 아래 <b>체크칸</b>을 눌러 선택하고, 아래 <b>구글폼에서 투표 마치기</b>를 눌러
            설문을 마저 작성하면 끝입니다.<br><b>필수</b> 설문들은 장난감에서도 표시됩니다.
            <button type="button" class="btn btn-ghost btn-sm" data-howto>사용법 보기</button></div>`;
    let rail = '';
    let shown = 0;
    p.questions.forEach((q, qi) => {
        const list = lists[qi];
        shown += list.length;
        const name = `${q.group === '스킨' ? '스킨 ' : ''}${q.name}`;
        const req = q.required ? '<span class="rc-star" title="필수">*</span>' : '';
        rail += `<a href="#q-${q.key}" data-sec="q-${q.key}" class="${list.length ? '' : 'rc-dim'}"><b>Q${qi + 1}</b> ${esc(name)}${req} <span class="rc-qc" data-cnt="${q.key}"></span></a>`;
        if (!list.length) return;
        const narrowed = !readOnly && list.length < q.items.length ? ` · 검색·필터로 ${list.length}개 표시` : '';
        html += `<section class="rc-qsec" id="q-${q.key}"><div class="rc-qhead"><span class="rc-qn">Q${qi + 1}</span><h2>${esc(q.group)} · ${esc(q.name)}</h2>${q.required ? '<span class="badge badge--danger">필수</span>' : ''}
            <span class="rc-rule">후보 ${q.items.length}개 중 최대 ${q.pick}개${narrowed}</span><span class="rc-cnt" data-cnt="${q.key}"></span></div>
            <div class="rc-bgrid">${list.map((it) => { flat.push(it); return ballotCard(it, flat.length - 1, readOnly); }).join('')}</div></section>`;
    });
    return { html, rail, shown };
}

/** Viewer caption; `pick` = { on } when the item can be picked here, else null. */
export function caption(it, pos, total, pick) {
    const ev = it.event ? ` · ${esc(it.event)}` : '';
    const pickBtn = pick
        ? `<span class="rc-code">${esc(it.num)}</span><button type="button" class="btn btn-sm ${pick.on ? 'btn-primary' : 'btn-outline'}" data-vpick="${esc(it.num)}" aria-pressed="${pick.on}">${pick.on ? '✓ 골랐어요' : '고르기'}</button>`
        : '';
    return `<span class="rarity-badge rarity-${esc(it.rarity)}">${esc(it.rarity)}</span><span class="rc-nm">${esc(title(it))}</span>
        <span class="rc-sub">${esc(sub(it))}</span><span class="rc-sub">${md(it.date)}${ev}</span><span class="rc-sp"></span>
        <span class="rc-pos">${pos} / ${total}</span>${pickBtn}<a href="${esc(detailUrl(it))}" target="_blank" rel="noopener">상세 보기 ↗</a>`;
}

// ----- 결과 (poll totals) -----
// Single-series charts in --accent-blue: bars carry one number at the tip, the share sits in the row's
// tooltip; the ranked lists write every value, so they double as the table view.

const pct = (x) => `${Math.round(x * 100)}%`;
const qName = (q) => `${q.group === '스킨' ? '스킨 ' : ''}${q.name}`;
/** One bar row: [rank] [thumb] label | track | value. `v` = share of the row's max (0–1). */
function barRow({ rank, thumb = '', label, sub = '', v, value, tip }) {
    return `<li class="rr-row" title="${esc(tip)}">${rank ? `<span class="rr-rk">${rank}</span>` : ''}${thumb}
        <span class="rr-nm">${label}${sub ? `<small>${esc(sub)}</small>` : ''}</span>
        <span class="rr-track"><i style="--v:${v.toFixed(4)}"></i><span class="rr-val">${esc(value)}</span></span></li>`;
}
const thumbBtn = (it, i) => `<button type="button" class="rr-th" data-view="${i}" title="전체 일러스트 보기"><img loading="lazy" src="${esc(it.img)}" alt="${esc(title(it))}"></button>`;
const thumbImg = (src) => `<span class="rr-th">${src ? `<img loading="lazy" src="${esc(src)}" alt="">` : ''}</span>`;

function podium(rows, push, voters) {
    return `<div class="rr-podium">${rows.map(({ it, votes, share, rank }) => `<div class="rr-pod rarity-${esc(it.rarity)}" data-rank="${rank}">
        <button type="button" class="rc-bimg" data-view="${push(it)}" title="전체 일러스트 보기"><img loading="lazy" src="${esc(it.img)}" alt="${esc(title(it))}">
            ${badges(it)}<span class="rc-zoom">전체 일러 ⤢</span></button>
        <div class="rr-pmeta"><span class="rr-rank">${rank}위</span><span class="rc-t1"><span class="rc-code">${esc(it.num)}</span>${esc(it.kind === 'ship' ? it.name : it.char)}</span>
            <span class="rc-t2">${esc(it.kind === 'ship' ? `${it.type} · ${it.faction}` : it.name)}</span>
            <span class="rr-pv"><b>${votes}표</b> · 투표자 ${voters}명 중 ${pct(share)}</span></div></div>`).join('')}</div>`;
}

function daysChart(days) {
    if (days.length < 2) return '';
    const max = Math.max(...days.map(([, n]) => n));
    const peak = days.findIndex(([, n]) => n === max);
    const step = Math.ceil(days.length / 8);
    const cols = days.map(([d, n], i) => {
        const last = i === days.length - 1;
        return `<div class="rr-col" title="${md(d)} · ${n}명"><span class="rr-cv">${i === peak || last ? n : ''}</span><i style="--v:${(n / max).toFixed(4)}"></i>
            <span class="rr-cl">${i % step === 0 || last ? md(d) : ''}</span></div>`;
    }).join('');
    return `<figure class="rr-fig"><figcaption>날짜별 응답 수</figcaption><div class="rr-cols">${cols}</div></figure>`;
}

function extraBlock(e) {
    let body;
    if (e.kind === 'scale') {
        const max = Math.max(1, ...e.options.map((o) => o.n));
        const avg = scaleAverage(e);
        body = `<div class="rr-scale"><div class="rr-avg"><b>${avg === null ? '–' : avg.toFixed(1)}</b><span>평균 (5점 만점)</span></div>
            <div class="rr-cols rr-cols--scale">${e.options.map((o) => `<div class="rr-col" title="${esc(o.label)}점 · ${o.n}명">
                <span class="rr-cv">${o.n}</span><i style="--v:${(o.n / max).toFixed(4)}"></i><span class="rr-cl">${esc(o.label)}점</span></div>`).join('')}</div></div>`;
    } else {
        const rows = [...e.options, ...(e.other ? [{ label: '직접 입력한 답', n: e.other, typed: true }] : [])];
        const max = Math.max(1, ...rows.map((o) => o.n));
        const imgs = rows.some((o) => o.img); // keep the rows aligned: an empty cell where one has no image
        body = `<ol class="rr-bars">${rows.map((o) => barRow({
            thumb: imgs ? thumbImg(o.img) : '', label: o.typed ? `<em>${esc(o.label)}</em>` : esc(o.label), v: o.n / max,
            value: `${o.n}명`, tip: `${o.label} · ${o.n}명 · 응답자 중 ${pct(e.voters ? o.n / e.voters : 0)}`,
        })).join('')}</ol>`;
    }
    return `<div class="rr-extra"><h3>${esc(e.title)}</h3><p class="rc-rule">응답 ${e.voters}명</p>${body}</div>`;
}

/** 투표 결과 before the final totals are published: the tab stays, the count waits for the poll to close. */
export function resultsPending() {
    return {
        rail: '',
        html: `<div class="page-status page-status-empty" id="r-wait">
            <span class="material-symbols-outlined page-status-icon" aria-hidden="true">hourglass_top</span>
            <p class="page-status-msg">설문 최종 집계 후 결과가 공개될 예정입니다.</p></div>`,
    };
}

/**
 * 결과 view: summary, highlights, each candidate question (podium + ranked bars), the extra questions.
 * Final totals only (no interim count). `flat` collects the candidates for the viewer.
 * @returns {{ html: string, rail: string }}
 */
export function results(p, res, flat) {
    const push = (it) => { flat.push(it); return flat.length - 1; };
    const ranked = rankResults(p, res);
    const votes = ranked.reduce((n, r) => n + r.total, 0);
    let rail = '<a href="#r-sum" data-sec="r-sum"><b>요약</b></a><a href="#r-hl" data-sec="r-hl"><b>하이라이트</b></a>';
    let html = `<section class="rc-qsec" id="r-sum"><div class="rr-banner"><b>최종 결과</b> <span>${esc(kstStamp(res.updated))} 기준</span></div>
        <div class="rc-tiles"><div class="rc-tile"><b>${res.responses.toLocaleString()}</b><span>응답</span></div>
            <div class="rc-tile"><b>${votes.toLocaleString()}</b><span>후보에게 간 표</span></div>
            <div class="rc-tile"><b>${p.questions.length}</b><span>후보 질문</span></div></div>${daysChart(res.days || [])}</section>`;

    const chars = characterVotes(p, res).slice(0, 5); // ties past the 5th card are cut (name order)
    const facs = factionVotes(p, res);
    const fmax = Math.max(1, ...facs.map(([, n]) => n));
    html += `<section class="rc-qsec" id="r-hl"><div class="rc-qhead"><h2>하이라이트</h2></div><div class="rr-hl">
        <div><h3>올해의 함순이 <small>신규 함순이 표 + 그 함순이 스킨 표</small></h3>${chars.length ? `<ol class="rr-chars">${chars.map((c) => `<li>
            <span class="rr-cimg"><img loading="lazy" src="${esc(c.img)}" alt=""><span class="rr-rank">${c.rank}위</span></span>
            <span class="rc-t1">${esc(c.name)}</span><span class="rr-pv"><b>${c.total}표</b></span>
            <span class="rc-t2">${[c.ship && `함순이 ${c.ship}`, c.skin && `스킨 ${c.skin}`].filter(Boolean).join(' · ')}</span></li>`).join('')}</ol>` : '<p class="rc-empty">아직 표가 없어요.</p>'}</div>
        <div><h3>진영별 득표 <small>모든 후보 질문 합계</small></h3><ol class="rr-bars">${facs.map(([f, n]) => barRow({
            label: esc(f), v: n / fmax, value: `${n}표`, tip: `${f} · ${n}표 · 전체 표의 ${pct(votes ? n / votes : 0)}`,
        })).join('')}</ol></div></div></section>`;

    ranked.forEach(({ q, voters, total, rows }, qi) => {
        rail += `<a href="#r-${q.key}" data-sec="r-${q.key}"><b>Q${qi + 1}</b> ${esc(qName(q))}</a>`;
        const voted = rows.filter((r) => r.votes);
        const top = voted.filter((r) => r.rank <= 3).slice(0, 3);
        const rest = voted.slice(top.length);
        const zero = rows.filter((r) => !r.votes);
        const max = voted[0]?.votes || 1;
        html += `<section class="rc-qsec" id="r-${q.key}"><div class="rc-qhead"><span class="rc-qn">Q${qi + 1}</span><h2>${esc(q.group)} · ${esc(q.name)}</h2>
            <span class="rc-rule">투표자 ${voters}명 · ${total}표 · 1인 최대 ${q.pick}개</span></div>`;
        if (!voted.length) { html += '<p class="rc-empty">아직 표가 없어요.</p></section>'; return; }
        html += podium(top, push, voters);
        if (rest.length) {
            html += `<ol class="rr-bars">${rest.map(({ it, votes: n, share, rank }) => barRow({
                rank, thumb: thumbBtn(it, push(it)), label: `<span class="rc-code">${esc(it.num)}</span>${esc(it.kind === 'ship' ? it.name : it.char)}`,
                sub: it.kind === 'ship' ? it.faction : it.name, v: n / max, value: `${n}표`, tip: `${title(it)} · ${n}표 · 투표자 중 ${pct(share)}`,
            })).join('')}</ol>`;
        }
        if (zero.length) {
            html += `<details class="rr-zero"><summary>아직 표를 받지 못한 후보 ${zero.length}</summary><p>${zero.map(({ it }) => esc(title(it))).join(' · ')}</p></details>`;
        }
        html += '</section>';
    });

    if (res.extra?.length) {
        rail += '<a href="#r-extra" data-sec="r-extra"><b>그 밖의 질문</b></a>';
        html += `<section class="rc-qsec" id="r-extra"><div class="rc-qhead"><h2>그 밖의 질문</h2><span class="rc-rule">주관식 답변은 싣지 않아요</span></div>
            <div class="rr-extras">${res.extra.map(extraBlock).join('')}</div></section>`;
    }
    return { html, rail };
}
