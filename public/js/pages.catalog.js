/**
 * pages.catalog.js
 * Single source of truth for ALtoy's internal page metadata.
 *
 * Used by:
 *  - global.script.js  → derives the LINKS map (so {data-link} anchors and
 *                        page scripts that import LINKS keep working).
 *  - global-search.js  → drives the global search modal (Ctrl+K) results.
 *  - Layout.astro      → builds the top-nav mega-menus from NAV_STRUCTURE
 *                        (below), looking each key up in this catalog.
 *  - (future)            homepage cards.
 *
 * Each entry:
 *  - key         SCREAMING_SNAKE_CASE identifier exposed via LINKS[key]
 *  - path        Site-relative URL (no base prefix, no leading slash)
 *  - name        Korean display name shown in nav and search
 *  - description Korean tagline (one short line) for search/cards
 *  - icon        Material Symbols glyph name (matches the layout nav)
 *  - category    High-level grouping (drives the search section)
 *
 * When adding a new page: add an entry here (LINKS + global search auto-derive),
 * then add its `key` to NAV_STRUCTURE below to place it in the top nav.
 */

export const PAGE_CATALOG = [
    // ===== Shipgirl =====
    { key: 'SHIPGIRL_INFO',     path: 'shipgirl/shipgirl-info/',     name: '함순이 DB',           description: '함순이 상세 정보',                     icon: 'database',     category: '함순이' },
    { key: 'SHIPGIRL_BUILD',    path: 'shipgirl/shipgirl-build-sim/', name: '함순이 건조확률 보기', description: '배너별 건조확률 상세확인',              icon: 'casino',       category: '함순이' },
    { key: 'SHIPGIRL_BIRTHDAY', path: 'shipgirl/shipgirl-birthday/', name: '함순이 생일',         description: '함순이 생일 확인하기',                  icon: 'cake',         category: '함순이' },
    { key: 'SHIPGIRL_STATS',    path: 'shipgirl/shipgirl-stats/',    name: '함순이 통계',         description: '함순이/스킨 통계 및 비교',              icon: 'bar_chart',    category: '함순이' },
    { key: 'SHIPGIRL_RELATIONS', path: 'shipgirl/shipgirl-relations/', name: '함순이 관계도',     description: '함순이 사이의 대사·스토리 관계 지도',   icon: 'hub',          category: '함순이' },
    { key: 'CN_PREVIEW',        path: 'shipgirl/cn-preview/',        name: 'CN 선행 컨텐츠',       description: '중국 서버 선행 함순이/스킨 미리보기',    icon: 'update',       category: '함순이' },
    { key: 'SHIPGIRL_TRACKER',  path: 'shipgirl/shipgirl-tracker/',  name: '함순이 육성트래커',   description: '보유·육성 기록과 기술/진영 점수 관리',  icon: 'checklist',    category: '함순이' },
    { key: 'RESEARCH_TRACKER',  path: 'shipgirl/research-tracker/',  name: '개발함 트래커',       description: '상시 획득 가능 함순이 진영점수 트래커', icon: 'science',      category: '함순이' },

    // ===== Skin =====
    { key: 'SKIN_DETAIL',     path: 'skin/skin-detail-viewer/', name: '일러/대사',                description: '선택된 스킨의 일러스트 및 대사보기/재생',      icon: 'image',         category: '스킨' },
    { key: 'SKIN_LIST',       path: 'skin/skin-list-viewer/',   name: '스킨 모음집',              description: '여러 스킨들을 필터링/판매중 정보와 같이보기', icon: 'photo_library', category: '스킨' },
    { key: 'RECAP',           path: 'recap/',                   name: '한해 돌아보기',              description: '한 해 동안 나온 신규 함순이·스킨 돌아보기와 인기투표',  icon: 'event_note',    category: '스킨' },
    { key: 'SKIN_EXPRESSION', path: 'skin/expression-viewer/',  name: '기타 캐릭터 일러 뷰어',    description: '적 및 특수상황에서의 함순이들의 표정 일러스트 뷰어', icon: 'face',     category: '스킨' },
    { key: 'SKIN_SD',         path: 'skin/skin-sd-viewer/',     name: '설비스킨',                 description: '장비(설비) 스킨 뷰어',                          icon: 'construction',  category: '스킨' },
    { key: 'EQUIP_SKIN',      path: 'skin/equip-skin-viewer/',  name: '장비 스킨 뷰어',           description: '장비 스킨 테마별 미리보기',                     icon: 'palette',       category: '스킨' },

    // ===== Equipment =====
    { key: 'EQUIP_VIEWER',  path: 'equip/equip-viewer/',  name: '장비 DB',  description: '장비 검색·상세·비교·한줄평(청문회)', icon: 'settings', category: '장비' },
    { key: 'EQUIP_GUIDE',   path: 'equip/equip-guide/',   name: '뉴비 장비 가이드', description: '장비 종류별로 먼저 챙길 장비 추천', icon: 'checklist', category: '장비' },
    { key: 'EQUIP_UPGRADE', path: 'equip/equip-upgrade/', name: '장비 연구', description: '장비 개발 연구 트리',         icon: 'science',  category: '장비' },

    // ===== Tools / Map / Island =====
    { key: 'MAP_VIEWER',     path: 'map/map-viewer/', name: '해역 정보',          description: '해역 맵, 적 함대, 드롭 정보',                       icon: 'map',         category: '도구' },
    { key: 'BOSS_VIEWER',    path: 'map/boss-viewer/', name: '보스 도감',         description: '해역/META/한계 챌린지 보스 스탯과 출현 위치',              icon: 'skull',       category: '도구' },
    { key: 'ISLAND',         path: 'island/',         name: '아일랜드 계획 관리', description: '벽타듀 캐릭터, 기술, 퀘스트 관리',                  icon: 'forest',      category: '도구' },
    { key: 'ISLAND_MISC',    path: 'island-misc/',    name: '벽뜌땨 잡동사니',    description: '아일랜드 기타 에셋 모아보기',                       icon: 'collections', category: '도구' },
    { key: 'EVENT_TIMELINE', path: 'event-timeline/', name: '룽섭 일정보기',      description: '과거 룽섭 이벤트 일정들을 검색과 함께 확인',        icon: 'event',       category: '도구' },
    { key: 'WIKI',           path: 'wiki/',           name: 'ALtoy 위키',         description: '페이지별 주요 기능/사용법 설명서',                  icon: 'help',        category: '도구' },

    // ===== Simulators =====
    { key: 'FLEET_SIM',    path: 'simulators/fleet-sim/',    name: '편성 시뮬레이터', description: '함대 편성, 스탯, 장전 시간', icon: 'groups',         category: '시뮬레이터' },
    { key: 'SIM_WEAPON',   path: 'simulators/sim-weapon/',   name: '탄막 시뮬레이터', description: '각종 스킬의 탄막 구경하기',  icon: 'rocket_launch',  category: '시뮬레이터' },
    { key: 'CROSS_FLEET_BARRAGES', path: 'simulators/cross-fleet-barrages/', name: '지원 탄막 시뮬레이터', description: '타함대 지원 버프/탄막 모아보기', icon: 'blur_on', category: '시뮬레이터' },
    { key: 'SIM_AIRCRAFT', path: 'simulators/sim-aircraft/', name: '함재기 시뮬레이터', description: '함재기 비행 및 무장 시뮬레이션', icon: 'flight',     category: '시뮬레이터' },

    // ===== Story =====
    { key: 'STORY_SEARCH',    path: 'story-viewer/story-search/',    name: '함순이별 스토리 찾기', description: '함순이가 등장하는 회상 찾기',           icon: 'person_search', category: '스토리' },
    { key: 'MAIN_STORY',      path: 'story-viewer/main-story/',      name: '메인스토리',          description: '메인스토리 뷰어',                       icon: 'menu_book',     category: '스토리' },
    { key: 'MAIN_STORYLINE',  path: 'story-viewer/main-storyline/',  name: '메인스토리 타임라인', description: '타임라인으로 스토리 흐름보기',          icon: 'timeline',      category: '스토리' },
    { key: 'EVENT_STORY',     path: 'story-viewer/event-story/',     name: '이벤트 스토리 모음',  description: '메인 스토리 외 기타 이벤트 스토리 모음', icon: 'celebration',  category: '스토리' },
    { key: 'WORLD_STORY',     path: 'story-viewer/world-story/',     name: '대작전스토리',        description: '대작전스토리 뷰어',                     icon: 'public',        category: '스토리' },
    { key: 'WORLD_FILE',      path: 'story-viewer/world-file/',      name: '대작전 파일',         description: '파일해역에서 해금되는 파일들 모아보기', icon: 'folder',        category: '스토리' },
    { key: 'TB_STORY',        path: 'story-viewer/tb-story/',        name: 'TB 키우기',           description: '통베 회상/수집/엔딩 보기',              icon: 'woman',         category: '스토리' },
    { key: 'NAVI_STORY',      path: 'story-viewer/navi-story/',      name: '네비 키우기',         description: '네비게이터 회상/수집/엔딩 보기',        icon: 'girl',          category: '스토리' },
    { key: 'LORA_STORY',      path: 'story-viewer/lora-story/',      name: '로라 키우기',         description: '스캐빈저 회상/수집/엔딩 보기',          icon: 'child_care',    category: '스토리' },
    { key: 'SECRETARY_STORY', path: 'story-viewer/secretary-story/', name: '비서함 스토리',       description: '모항 비서함 클릭시 발생하는 스토리 모음', icon: 'diagnosis',   category: '스토리' },
    { key: 'HOF',             path: 'story-viewer/hof/',             name: '명예의 전당',         description: '룽섭 명전 스토리들 모음',               icon: 'emoji_events',  category: '스토리' },

    // ===== In-game / Social =====
    { key: 'JUUSTAGRAM',          path: 'juustagram/',                name: 'JUUSTAGRAM',  description: '쥬스타그램을 글/댓작성자 검색과 같이보기', icon: 'photo_camera', category: '인게임' },
    { key: 'CHAT_JUUS',           path: 'chat-viewer/juus/',          name: 'JUUS 보기',   description: '대화형뷰어로 함순이 쥬톡보기',           icon: 'chat',         category: '인게임' },
    { key: 'CHAT_JUUS_HOT_ISSUE', path: 'chat-viewer/juus-hot-issue/', name: '쥬쥬 핫 이슈', description: '쥬스타그램 공식 계정 게시글',           icon: 'trending_up',  category: '인게임' },
    { key: 'CHAT_DORM3D',         path: 'chat-viewer/dorm3d/',        name: '3D숙소 JUUS', description: '대화형뷰어로 3D숙소 쥬톡보기',           icon: 'view_in_ar',   category: '인게임' },

    // ===== In-game illustrations =====
    { key: 'LOADINGBG',    path: 'misc/loadingbg/',    name: '로딩일러',  description: '인게임 로딩일러스트 모음', icon: 'wallpaper',    category: '인게임' },
    { key: 'COMIC_VIEWER', path: 'misc/comic-viewer/', name: '만화 보기', description: '인게임 만화모음',          icon: 'auto_stories', category: '인게임' },
    { key: 'GALLERYPIC',   path: 'misc/gallerypic/',   name: '삽화 보기', description: '인게임 삽화모음',          icon: 'collections',  category: '인게임' },

    // ===== Other in-game =====
    { key: 'BGM_PLAYER',  path: 'misc/bgm-player/',  name: 'BGM 듣기',     description: '배경음악 플레이어',                  icon: 'music_note', category: '인게임' },
    { key: 'BGM_MISC',    path: 'misc/bgm-misc/',    name: '기타 BGM',     description: '앨범에 포함되지 않은 BGM',          icon: 'library_music', category: '인게임' },
    { key: 'VALENTINE',   path: 'misc/valentine/',   name: '발렌타인 편지', description: '함순이별 발렌타인 편지 모음',       icon: 'mail',        category: '인게임' },
    { key: 'DORM_VIEWER', path: 'dorm/dorm-viewer/', name: '숙소 가구',     description: '가구 뷰어 & 배치 시뮬',              icon: 'chair',       category: '인게임' },
];

/** Catalog entry keyed by `key`, for O(1) lookup (nav rendering, future cards). */
export const PAGE_BY_KEY = new Map(PAGE_CATALOG.map(page => [page.key, page]));

/**
 * Top-nav layout: how PAGE_CATALOG entries are arranged into the navbar's
 * mega-menus. Each dropdown → ordered columns → ordered catalog `key`s.
 *
 * Two entry shapes:
 *  - { label, columns } → mega-menu dropdown (the default)
 *  - { label, key }     → direct top-level link, no dropdown (e.g. 설명서/WIKI);
 *                         rendered with the catalog page's icon + label.
 *
 * Layout.astro renders the nav from this structure, resolving each key against
 * PAGE_CATALOG — so name / path / icon / description stay single-sourced and
 * cannot drift from search. Placing a page in a menu = add its `key` here.
 *
 * Every `key` MUST exist in PAGE_CATALOG; Layout.astro throws at build time on
 * an unknown key, surfacing typos immediately. Note a catalog `category` does
 * NOT have to match the dropdown it sits in (e.g. some '스킨' pages live under
 * the '장비 관련' column) — this structure is the presentation grouping.
 */
export const NAV_STRUCTURE = [
    {
        label: '함순이/스킨/대사',
        columns: [
            { title: '함순이 정보', keys: ['SHIPGIRL_INFO', 'SHIPGIRL_BUILD', 'SHIPGIRL_BIRTHDAY', 'SHIPGIRL_STATS', 'SHIPGIRL_RELATIONS'] },
            { title: '스킨 & 대사', keys: ['SKIN_DETAIL', 'SKIN_LIST', 'RECAP', 'SKIN_EXPRESSION'] },
            { title: '함순이 트래커', keys: ['SHIPGIRL_TRACKER', 'RESEARCH_TRACKER'] },
        ],
    },
    {
        label: '정보/도구모음',
        columns: [
            { title: '각종 계산기/도구', keys: ['MAP_VIEWER', 'BOSS_VIEWER', 'ISLAND', 'EVENT_TIMELINE'] },
            { title: '각종 시뮬레이터들', keys: ['FLEET_SIM', 'SIM_WEAPON', 'CROSS_FLEET_BARRAGES', 'SIM_AIRCRAFT'] },
            { title: '장비 관련', keys: ['EQUIP_VIEWER', 'EQUIP_GUIDE', 'EQUIP_UPGRADE', 'SKIN_SD', 'EQUIP_SKIN'] },
        ],
    },
    {
        label: '스토리보기',
        columns: [
            { title: '주요 스토리', keys: ['MAIN_STORY', 'MAIN_STORYLINE', 'WORLD_STORY', 'WORLD_FILE'] },
            { title: '딸내미 키우기', keys: ['TB_STORY', 'NAVI_STORY', 'LORA_STORY'] },
            { title: '기타 스토리 컨텐츠', keys: ['EVENT_STORY', 'STORY_SEARCH', 'SECRETARY_STORY', 'HOF'] },
        ],
    },
    {
        label: '인게임 컨텐츠',
        columns: [
            { title: '소셜 컨텐츠', keys: ['JUUSTAGRAM', 'CHAT_JUUS', 'CHAT_JUUS_HOT_ISSUE', 'CHAT_DORM3D'] },
            { title: '인게임 일러스트들', keys: ['LOADINGBG', 'COMIC_VIEWER', 'GALLERYPIC', 'ISLAND_MISC'] },
            { title: '그 외 컨텐츠', keys: ['BGM_PLAYER', 'BGM_MISC', 'VALENTINE', 'DORM_VIEWER'] },
        ],
    },
    { label: '설명서', key: 'WIKI' },
];
