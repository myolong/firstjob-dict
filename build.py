#!/usr/bin/env python3
"""src/ 의 메뉴(섹션)와 글을 읽어 docs/ 에 정적 사이트를 만든다.

사용법: python3 build.py
GitHub Pages 설정에서 main 브랜치의 /docs 폴더를 배포 대상으로 지정한다.

메뉴 하나 = src/sections/<id>/ 폴더 하나
  section.json  메뉴 제목·설명·표 컬럼·분류
  items.json    검색표 데이터 (name, cat, 컬럼 key들, guide=가이드 slug)
  guides/*.html 가이드 글 (맨 위 --- 사이에 title·description·order)
"""
import html
import json
import re
import shutil
from datetime import date
from pathlib import Path

# ── 사이트 설정 (도메인·애드센스가 정해지면 여기만 바꾸고 다시 빌드) ──────────
SITE_URL = "https://firstjobdict.co.kr"
CUSTOM_DOMAIN = "firstjobdict.co.kr"
SITE_NAME = "첫직장컨닝"
SITE_TAGLINE = "사회초년생을 위한 월급·회사생활 컨닝페이퍼"
CONTACT_EMAIL = "salimdict.help@gmail.com"  # 문의용 이메일 (살림컨닝과 공용, 본업과 분리된 주소)
ADSENSE_CLIENT = "ca-pub-5781805498180631"  # 예: "ca-pub-1234567890123456" → 광고 스크립트·ads.txt 생성
GOOGLE_VERIFICATION = ""  # 구글 서치 콘솔 HTML 태그의 content 값
NAVER_VERIFICATION = "ea2d6bc14b047b78f80f6edeec20bbe615a30359"  # 네이버 서치어드바이저 HTML 태그의 content 값
UPDATED = date.today().isoformat()
PRIVACY_FROM = "2026-11-03"  # 개인정보처리방침 시행일 (방침을 바꿀 때만 고침)
# ───────────────────────────────────────────────────────────────────────

ROOT = Path(__file__).parent
SRC = ROOT / "src"
OUT = ROOT / "docs"
BASE_PATH = re.sub(r"^https?://[^/]+", "", SITE_URL).rstrip("/")


def url(path):
    """사이트 내부 경로 (GitHub Pages 하위 경로 대응)."""
    return BASE_PATH + path


def asset(path):
    """CSS·JS 경로 뒤에 내용 해시를 붙여, 파일이 바뀌면 브라우저가 새로 받게 한다."""
    import hashlib
    f = Path(__file__).parent / "src" / path.lstrip("/")
    try:
        v = hashlib.md5(f.read_bytes()).hexdigest()[:8]
    except OSError:
        return url(path)
    return url(path) + "?v=" + v


def esc(text):
    return html.escape(str(text), quote=True)



LASTMOD = {}  # 경로 → 수정일 (사이트맵 lastmod)


def date_line(pub, mod):
    if pub == mod:
        return f'<p class="meta">작성 <time datetime="{pub}">{pub}</time></p>'
    return f'<p class="meta">작성 <time datetime="{pub}">{pub}</time> · 최종 수정 <time datetime="{mod}">{mod}</time></p>'


# ── 글별 날짜 (src/dates.json) ─────────────────────────────────────────
# 원본 파일 내용이 바뀐 날만 '수정일'이 바뀐다. 빌드할 때마다 모든 글이 오늘 날짜가 되지 않게 하려는 것.
# 처음 보는 파일은 git 기록(처음 커밋한 날 / 마지막 커밋한 날)으로 채운다.
DATES_FILE = SRC / "dates.json"
_dates = json.loads(DATES_FILE.read_text(encoding="utf-8")) if DATES_FILE.exists() else {}


def _git_dates(rel):
    import subprocess
    try:
        out = subprocess.run(["git", "log", "--follow", "--format=%cs", "--", rel], cwd=ROOT,
                             capture_output=True, text=True, check=True).stdout.split()
        dirty = subprocess.run(["git", "diff", "--quiet", "HEAD", "--", rel], cwd=ROOT).returncode != 0
    except Exception:
        return UPDATED, UPDATED
    if not out:
        return UPDATED, UPDATED
    return out[-1], (UPDATED if dirty else out[0])


def page_dates(*files):
    """원본 파일들의 (작성일, 수정일). 여러 파일이면 가장 이른 작성일, 가장 늦은 수정일."""
    import hashlib
    pubs, mods = [], []
    for f in files:
        f = Path(f)
        if not f.exists():
            continue
        rel = f.relative_to(ROOT).as_posix()
        h = hashlib.md5(f.read_bytes()).hexdigest()
        rec = _dates.get(rel)
        if rec is None:
            pub, mod = _git_dates(rel)
            rec = _dates[rel] = {"published": pub, "modified": mod, "hash": h}
        elif rec["hash"] != h:
            rec.update(modified=UPDATED, hash=h)
        pubs.append(rec["published"])
        mods.append(rec["modified"])
    if not mods:
        return UPDATED, UPDATED
    return min(pubs), max(mods)


def save_dates():
    DATES_FILE.write_text(json.dumps(dict(sorted(_dates.items())), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


# ── 자주 묻는 질문 → FAQPage 구조화 데이터 ────────────────────────────────
def faq_ld(body):
    """본문의 <h2>자주 묻는 질문</h2> 아래 h3(질문)·다음 내용(답)을 FAQPage로 만든다."""
    m = re.search(r"<h2[^>]*>\s*자주 묻는 질문\s*</h2>(.*?)(?=<h2|\Z)", body, re.S)
    if not m:
        return None
    pairs = re.findall(r"<h3[^>]*>(.*?)</h3>(.*?)(?=<h3|\Z)", m.group(1), re.S)

    def text(s):
        return html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", s))).strip()

    qa = [{"@type": "Question", "name": text(q), "acceptedAnswer": {"@type": "Answer", "text": text(a)}}
          for q, a in pairs if text(q) and text(a)]
    return {"@type": "FAQPage", "mainEntity": qa} if qa else None


# ── 관련 공식 자료 (출처 링크) ─────────────────────────────────────────────────────
def sources_html(sources):
    """sources: [(이름, 주소), ...] → 출처 목록 HTML."""
    if not sources:
        return ""
    lis = "".join(
        f'<li><a href="{esc(u)}" target="_blank" rel="noopener">{esc(n)}</a></li>' for n, u in sources
    )
    return f'<section class="sources"><h2>관련 공식 자료</h2><ul>{lis}</ul></section>'


def parse_sources(value):
    """앞머리 한 줄 'sources: 이름 | 주소 ; 이름 | 주소' 를 목록으로."""
    out = []
    for part in (value or "").split(";"):
        if "|" in part:
            n, u = part.split("|", 1)
            out.append((n.strip(), u.strip()))
    return out


# 컨닝 시리즈 (푸터 한 줄)
SERIES = [
    ("살림컨닝", "https://salimdict.com"),
    ("첫직장컨닝", "https://firstjobdict.co.kr"),
    ("양식컨닝", "https://formcunning.co.kr"),
]


# 컨닝 시리즈 바로가기 (로고 줄 오른쪽 카드 버튼, 다른 시리즈 사이트로 이동)
SERIES_BAR = [
    ("살림컨닝", "https://salimdict.com", "살림 꿀팁", "#2f8a4f", "salim"),
    ("첫직장컨닝", "https://firstjobdict.co.kr", "월급·회사생활", "#7a44c2", "firstjob"),
    ("양식컨닝", "https://formcunning.co.kr", "A4 업무 양식", "#e2543b", "form"),
]


def series_bar():
    items = []
    for name, href, desc, color, icon in SERIES_BAR:
        if name == SITE_NAME:
            continue
        img = f'<img src="{url("/assets/series/" + icon + ".svg")}" alt="" width="22" height="22">'
        items.append(f'<a class="sb-item" style="--c:{color}" href="{href}/">{img}<b>{esc(name)}</b>'
                     f'<small>{esc(desc)}</small><i aria-hidden="true">→</i></a>')
    return ('<nav class="series-bar" aria-label="컨닝 시리즈">'
            '<span class="sb-label">컨닝 시리즈</span>' + "".join(items) + '</nav>')

# 쉬는 시간 쪽지: 푸터 바로 위, 운영 중인 미니게임 연결. 본문 안에는 넣지 않음. 인쇄 시 숨김.
# 게임이 늘면 GAMES에 (이름, 주소, 한 줄 설명, 아이콘 파일명) 추가. 아이콘은 src/assets/series/에.
GAMES = [
    ("냥이 꼬리기차", "https://nyangtrain.com/", "아기냥이를 모아 가장 긴 기차 만들기", "nyangtrain"),
    ("붕어빵 사장님", "https://myolong.github.io/haru/", "반죽 붓고, 팥 넣고, 뒤집어서 가게 키우기", "bungeo"),
    ("주차의 신", "https://myolong.github.io/parking/", "지하주차장 남은 한 칸에 한 번에 쏙 넣기", "parking"),
]

def game_note():
    cards = []
    for name, href, desc, icon in GAMES:
        img = f'<img src="{url("/assets/series/" + icon + ".svg")}" alt="" width="52" height="52">'
        cards.append(f'<a class="nt-game" href="{href}" target="_blank" rel="noopener">{img}'
                     f'<span class="t"><strong>{esc(name)}</strong><small>{esc(desc)}</small></span>'
                     '<span class="go">놀러 가기 →</span></a>')
    return ('<aside class="nt-note" aria-label="쉬는 시간 미니게임"><div class="wrap"><div class="nt-paper">'
            '<p class="nt-head"><span class="k">쉬는 시간 쪽지</span><strong>머리 식힐 땐 게임 한 판</strong>'
            '<small>무료 · 설치·가입 없이 휴대폰과 PC에서 바로</small></p>'
            '<div class="nt-games">' + "".join(cards) + '</div></div></div></aside>')

def series_line():
    parts = []
    for name, href in SERIES:
        if name == SITE_NAME:
            parts.append(f'<strong class="current" aria-current="page">{esc(name)}</strong>')
        else:
            parts.append(f'<a href="{href}/">{esc(name)}</a>')
    return '<p class="series-links">컨닝 시리즈: ' + " · ".join(parts) + "</p>"

def read_guides(folder, section_id):
    guides = []
    for f in sorted(folder.glob("*.html")):
        raw = f.read_text(encoding="utf-8")
        _, front, body = raw.split("---", 2)
        meta = {}
        for line in front.strip().splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip()] = v.strip()
        guides.append({
            "slug": f.stem,
            "file": f,
            "sources": parse_sources(meta.get("sources")),
            "section": section_id,
            "path": f"/{section_id}/{f.stem}/",
            "title": meta["title"],
            "description": meta["description"],
            "answer": meta.get("answer", ""),
            "order": int(meta.get("order", 99)),
            "calc": meta.get("calc") == "yes",
            "calc_rank": int(meta.get("calc_rank", 99)),
            "calc_hint": meta.get("calc_hint", ""),
            "short": meta.get("short", ""),
            "home": meta.get("home") == "yes",
            "related": [x.strip() for x in meta.get("related", "").split(",") if x.strip()],
            "body": body.strip().replace('href="/', f'href="{BASE_PATH}/').replace('src="/', f'src="{BASE_PATH}/'),
        })
    return sorted(guides, key=lambda g: g["order"])


def read_sections():
    sections = []
    for d in sorted((SRC / "sections").iterdir()):
        if not (d / "section.json").exists():
            continue
        s = json.loads((d / "section.json").read_text(encoding="utf-8"))
        s["id"] = d.name
        s["path"] = f"/{d.name}/"
        s["items"] = json.loads((d / "items.json").read_text(encoding="utf-8"))
        s["guides"] = read_guides(d / "guides", d.name) if (d / "guides").exists() else []
        sections.append(s)
    return sorted(sections, key=lambda s: s["order"])


def layout(*, title, description, path, body, sections, json_ld=None, page_title=None, noindex=False):
    canonical = SITE_URL + path
    full_title = page_title or f"{title} | {SITE_NAME}"
    head_extra = []
    if noindex:
        head_extra.append('<meta name="robots" content="noindex">')
    if GOOGLE_VERIFICATION:
        head_extra.append(f'<meta name="google-site-verification" content="{esc(GOOGLE_VERIFICATION)}">')
    if NAVER_VERIFICATION:
        head_extra.append(f'<meta name="naver-site-verification" content="{esc(NAVER_VERIFICATION)}">')
    if ADSENSE_CLIENT:
        head_extra.append(
            f'<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client={esc(ADSENSE_CLIENT)}" crossorigin="anonymous"></script>'
        )
    if json_ld:
        head_extra.append(
            '<script type="application/ld+json">' + json.dumps(json_ld, ensure_ascii=False) + "</script>"
        )
    nav = "".join(
        f'<a href="{url(s["path"])}"{" aria-current=\"page\"" if path.startswith(s["path"]) else ""}>{esc(s["short"])}</a>'
        for s in sections
    )
    return f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(full_title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{esc(SITE_NAME)}">
<meta property="og:title" content="{esc(full_title)}">
<meta property="og:description" content="{esc(description)}">
<meta property="og:url" content="{esc(canonical)}">
<meta property="og:locale" content="ko_KR">
<meta property="og:image" content="{SITE_URL}/assets/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{esc(SITE_NAME)} - {esc(SITE_TAGLINE)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#f3f1ea">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Gowun+Batang:wght@400;700&family=Gowun+Dodum&family=Nanum+Pen+Script&display=swap">
<link rel="icon" href="{url('/favicon.ico')}" sizes="48x48">
<link rel="icon" href="{url('/assets/favicon.svg')}" type="image/svg+xml">
<link rel="apple-touch-icon" href="{url('/assets/apple-touch-icon.png')}">
<link rel="stylesheet" href="{asset('/assets/style.css')}">
<link rel="alternate" type="application/rss+xml" title="{esc(SITE_NAME)}" href="{url('/rss.xml')}">
{chr(10).join(head_extra)}
</head>
<body>
<header class="site-header">
  <div class="wrap">
    <a class="logo" href="{url('/')}"><img src="{url('/assets/favicon.svg')}" alt="" width="30" height="30">{esc(SITE_NAME)}</a>
    <div class="head-side"><span class="tagline">{esc(SITE_TAGLINE)}</span>{series_bar()}</div>
  </div>
  <nav class="menu" aria-label="메뉴"><div class="wrap">{nav}</div></nav>
</header>
<main class="wrap">
{body}
</main>
{game_note()}
<footer class="site-footer">
  <div class="wrap">
    <p>이 사이트의 계산 결과와 정보는 일반적인 상황을 기준으로 한 참고용입니다. 실제 금액과 자격은 회사 급여명세서와 고용노동부·고용24·국민연금공단 등 공식 안내를 우선해 주세요.</p>
    <p class="footer-links">
      <a href="{url('/about/')}">사이트 소개</a> ·
      <a href="{url('/updates/')}">업데이트 기록</a> ·
      <a href="{url('/privacy/')}">개인정보처리방침</a> ·
      <a href="{url('/contact/')}">문의</a>
    </p>
    {series_line()}
    <p>© {date.today().year} {esc(SITE_NAME)}</p>
  </div>
</footer>
</body>
</html>
"""


def write(path, content):
    target = OUT / path.lstrip("/")
    if path.endswith("/"):
        target = target / "index.html"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")


def guide_cards(guides):
    return "\n".join(
        f'<li><a href="{url(g["path"])}"><strong>{esc(g["title"])}</strong>'
        f'<span>{esc(g["description"])}</span></a></li>'
        for g in guides
    )


def section_cards(sections):
    return "\n".join(
        f'<li><a href="{url(s["path"])}"><strong><span class="icon" aria-hidden="true">{esc(s["icon"])}</span>{esc(s["title"])}</strong>'
        f'<span>{esc(s["card"])}</span></a></li>'
        for s in sections
    )


def item_rows(section):
    guides = {g["slug"] for g in section["guides"]}
    rows = []
    for item in section["items"]:
        cells = []
        for col in section["columns"]:
            value = esc(item.get(col["key"], ""))
            if col["key"] == "name":
                if item.get("guide") in guides:
                    value = f'<a href="{url("/" + section["id"] + "/" + item["guide"] + "/")}">{value}</a>'
                if item.get("cat"):
                    value += f'<span class="cat-tag">{esc(item["cat"])}</span>'
                cells.append(f'<td class="food">{value}</td>')
            else:
                cls = "num" if col.get("num") else "tip" if col.get("tip") else "text"
                cells.append(f'<td class="{cls}" data-label="{esc(col["label"])}">{value}</td>')
        search = "|".join([item.get("name", "")] + item.get("aka", []))
        rows.append(f'<tr data-cat="{esc(item.get("cat", ""))}" data-name="{esc(search)}">' + "".join(cells) + "</tr>")
    return "\n".join(rows)


CALC_GROUPS = [  # 홈 '자주 쓰는 계산기' 분야 묶음: (아이콘, 이름, 메뉴 id들)
    ("🧮", "월급·퇴사", ["pay"]),
    ("💳", "돈 관리·보험", ["first-salary", "insurance"]),
    ("🔑", "자취·교통", ["first-home", "youth"]),
    ("🚗", "첫차", ["first-car"]),
]


def calc_block(sections):
    """홈 상단: 계산기 바로가기 (calc: yes 인 가이드)를 분야별 목록으로."""
    calcs = [g for s in sections for g in s["guides"] if g.get("calc")]
    if not calcs:
        return ""
    known = {sid for _, _, ids in CALC_GROUPS for sid in ids}
    groups = [(i, n, ids) for i, n, ids in CALC_GROUPS]
    rest = [g for g in calcs if g["section"] not in known]
    cols, tabs = [], ['<button type="button" class="on" data-g="all">전체</button>']
    for k, (icon, name, ids) in enumerate(groups):
        items = sorted([g for g in calcs if g["section"] in ids], key=lambda g: (ids.index(g["section"]), g["calc_rank"]))
        if k == len(groups) - 1:
            items += rest
        if not items:
            continue
        lis = "".join(
            f'<li><a href="{url(g["path"])}"><b>{esc(re.sub(r" 계산기$", "", g["short"] or g["title"]))}</b>'
            f'<span>{esc(g["calc_hint"])}</span><i aria-hidden="true">→</i></a></li>'
            for g in items
        )
        cols.append(f'<div class="calc-col" data-g="g{k}"><h3>{icon} {esc(name)}</h3><ol>{lis}</ol></div>')
        tabs.append(f'<button type="button" data-g="g{k}">{icon} {esc(name)}</button>')
    return (
        f'<section class="calc-home"><h2>자주 쓰는 계산기 <small>2026년 기준 · {len(calcs)}개</small></h2>'
        f'<div class="calc-tabs" hidden>{"".join(tabs)}</div><div class="calc-cols">{"".join(cols)}</div></section>'
    )


def search_index(sections):
    """홈 통합 검색용 인덱스: 모든 메뉴의 표 항목."""
    rows = []
    for s in sections:
        guides = {g["slug"] for g in s["guides"]}
        cols = [c for c in s["columns"] if c["key"] != "name"][:2]
        for item in s["items"]:
            summary = " · ".join(f'{c["label"]} {item[c["key"]]}' for c in cols if item.get(c["key"]))
            link = s["path"] + item["guide"] + "/" if item.get("guide") in guides else s["path"] + "?q=" + item["name"]
            rows.append({"n": item["name"], "k": item.get("aka", []), "s": s["short"], "d": summary, "u": url(link)})
    return rows


HOME_GUIDES = 20  # 홈 "첫직장 가이드" 목록 수. home: yes 글이 먼저 들어간다.


def build_home(sections):
    groups = {}
    for s in sections:
        groups.setdefault(s["group"], []).append(s)
    blocks = "\n".join(
        f'<section class="menu-list"><h2>{esc(g)}</h2><ul>'
        + "".join(
            f'<li><a href="{url(s["path"])}"><strong>{esc(s["title"])}</strong><span>{esc(s["card"])}</span></a>'
            f'<em>{len(s["items"])}</em></li>'
            for s in items
        )
        + "</ul></section>"
        for g, items in groups.items()
    )
    # 메뉴마다 돌아가며 하나씩 골라 홈 가이드 목록이 한 메뉴에 쏠리지 않게 한다.
    # front matter에 home: yes 인 가이드는 홈 목록 맨 위에 고정한다.
    picked = [g for s in sections for g in s["guides"] if g.get("home")]
    depth = 0
    while len(picked) < HOME_GUIDES and any(len(s["guides"]) > depth for s in sections):
        picked += [s["guides"][depth] for s in sections if len(s["guides"]) > depth and not s["guides"][depth].get("home")]
        depth += 1
    all_guides = picked[:HOME_GUIDES]
    body = f"""
<section class="home-search">
  <h1>첫 직장, 막힐 때 꺼내 보는 컨닝페이퍼</h1>
  <label class="gsearch">
    <span class="sr-only">전체 메뉴에서 찾기</span>
    <input id="gq" type="search" placeholder="계산기, 회사 용어, 지원제도 이름으로 찾기" autocomplete="off" data-index="{url('/search.json')}">
  </label>
  <ul class="gresults" id="gresults" hidden></ul>
  <p class="gempty" id="gempty" hidden>찾는 항목이 없어요. 짧게 한 단어로 검색해 보세요.</p>
</section>
{calc_block(sections)}
<div class="menu-cols">
{blocks}
</div>
<section class="menu-list guides-list">
  <h2>첫직장 가이드</h2>
  <ul>
{"".join(f'<li><a href="{url(g["path"])}"><strong>{esc(g["title"])}</strong></a></li>' for g in all_guides)}
  </ul>
</section>
<script src="{asset('/assets/home.js')}" defer></script>
"""
    json_ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "WebSite", "@id": SITE_URL + "/#site", "name": SITE_NAME, "url": SITE_URL + "/", "inLanguage": "ko",
         "description": SITE_TAGLINE, "publisher": {"@id": SITE_URL + "/#org"}},
        org_ld(),
    ]}
    write("/", layout(
        title=SITE_NAME, page_title=f"{SITE_NAME} - {SITE_TAGLINE}",
        description=f"{SITE_TAGLINE}. " + ", ".join(s["short"] for s in sections) + " 정보를 검색표와 가이드로 한눈에 정리했습니다.",
        path="/", body=body, sections=sections, json_ld=json_ld,
    ))
    (OUT / "search.json").write_text(json.dumps(search_index(sections), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def build_section(section, sections):
    chips = "".join(
        f'<button type="button" class="chip" data-cat="{esc(c)}">{esc(c)}</button>' for c in section.get("categories", [])
    )
    chip_row = (
        f'<div class="chips" role="group" aria-label="분류"><button type="button" class="chip is-on" data-cat="">전체</button>{chips}</div>'
        if chips else ""
    )
    head = "".join(f"<th>{esc(c['label'])}</th>" for c in section["columns"])
    guides_html = (
        f'<section class="guides-block"><h2>{esc(section["short"])} 가이드</h2><ul class="cards">\n{guide_cards(section["guides"])}\n</ul></section>'
        if section["guides"] else ""
    )
    body = f"""
<nav class="crumbs" aria-label="위치"><a href="{url('/')}">홈</a> › {esc(section['group'])}</nav>
<section class="hero">
  <h1>{esc(section['title'])}</h1>
  <p>{esc(section['intro'])}</p>
  <label class="search">
    <span class="sr-only">검색</span>
    <input id="q" type="search" placeholder="{esc(section['placeholder'])}" autocomplete="off">
  </label>
  {chip_row}
</section>

<section aria-label="{esc(section['title'])}">
  <div class="table-wrap">
    <table class="food-table" id="food-table">
      <thead><tr>{head}</tr></thead>
      <tbody>
{item_rows(section)}
      </tbody>
    </table>
  </div>
  <p class="empty" id="empty" hidden>찾는 항목이 없어요. 다른 이름으로 검색해 보세요.</p>
  <p class="note">{esc(section.get('note', ''))}</p>
  <p class="disclaimer">{esc(section['disclaimer'])}</p>
</section>
{guides_html}
<script src="{asset('/assets/app.js')}" defer></script>
"""
    sdir = SRC / "sections" / section["id"]
    LASTMOD[section["path"]] = page_dates(sdir / "section.json", sdir / "items.json", *[g["file"] for g in section["guides"]])[1]
    write(section["path"], layout(
        title=section["title"], page_title=f"{section['page_title']} | {SITE_NAME}",
        description=section["description"], path=section["path"], body=body, sections=sections,
        json_ld=breadcrumbs([("홈", "/"), (section["title"], section["path"])]),
    ))

    guides = section["guides"]
    by_path = {x["path"]: x for s in sections for x in s["guides"]}
    for i, g in enumerate(guides):
        pub, mod = page_dates(g["file"])
        LASTMOD[g["path"]] = mod
        # front matter의 related: (다른 메뉴 글도 가능)를 먼저, 같은 메뉴의 다음 글로 채워 최대 4개.
        related = [by_path[r] for r in g["related"] if r in by_path and r != g["path"]]
        for k in (1, 2, 3):
            nxt = guides[(i + k) % len(guides)] if len(guides) > k else None
            if nxt and nxt not in related and nxt is not g and len(related) < 4:
                related.append(nxt)
        missing = [r for r in g["related"] if r not in by_path]
        if missing:
            raise SystemExit(f"{g['path']}: related 경로 없음 {missing}")
        related_html = (
            f'<h2>함께 보면 좋은 가이드</h2><ul class="cards">\n{guide_cards(related)}\n</ul>' if related else ""
        )
        body = f"""
<nav class="crumbs" aria-label="위치"><a href="{url('/')}">홈</a> › <a href="{url(section['path'])}">{esc(section['title'])}</a></nav>
<article class="article">
  <h1>{esc(g['title'])}</h1>
  {date_line(pub, mod)}
  {answer_box(g.get('answer'))}
  {g['body']}
  {sources_html(g['sources'])}
  <p class="disclaimer">{esc(section['disclaimer'])}</p>
</article>
{calc_script(g)}
<aside class="related">
  {related_html}
  <p><a class="btn" href="{url(section['path'])}">{esc(section['title'])} 전체 보기</a></p>
</aside>
"""
        ld = breadcrumbs([("홈", "/"), (section["title"], section["path"]), (g["title"], g["path"])])
        ld = {"@context": "https://schema.org", "@graph": [
            {
                "@type": "Article", "headline": g["title"], "description": g["description"],
                **({"abstract": g["answer"]} if g.get("answer") else {}),
                "datePublished": pub, "dateModified": mod, "inLanguage": "ko", "mainEntityOfPage": SITE_URL + g["path"],
                "author": {"@type": "Organization", "name": SITE_NAME, "url": SITE_URL + "/"},
                "publisher": {"@type": "Organization", "name": SITE_NAME, "url": SITE_URL + "/"},
            },
            ld,
        ]}
        if g.get("calc"):
            ld["@graph"].append({
                "@type": "WebApplication", "name": g.get("short") or g["title"], "url": SITE_URL + g["path"],
                "description": g.get("answer") or g["description"], "applicationCategory": "FinanceApplication",
                "operatingSystem": "모든 웹 브라우저", "inLanguage": "ko", "isAccessibleForFree": True,
                "offers": {"@type": "Offer", "price": "0", "priceCurrency": "KRW"},
                "publisher": {"@id": SITE_URL + "/#org"},
            })
        faq = faq_ld(g["body"])
        if faq:
            ld["@graph"].append(faq)
        write(g["path"], layout(title=g["title"], description=g["description"], path=g["path"], body=body, sections=sections, json_ld=ld))


def calc_script(g):
    return f'<script src="{asset("/assets/calc.js")}" defer></script>' if g.get("calc") else ""


def answer_box(text):
    """글 맨 위 '핵심 답' 상자. AI 답변·검색 요약이 첫 문단을 가장 많이 인용하므로 숫자가 든 답을 먼저 보여 준다."""
    if not text:
        return ""
    return f'<p class="answer"><span class="answer-tag">핵심 답</span> {esc(text)}</p>'


def org_ld():
    return {
        "@type": "Organization", "@id": SITE_URL + "/#org", "name": SITE_NAME, "url": SITE_URL + "/",
        "logo": SITE_URL + "/assets/icon-512.png", "email": CONTACT_EMAIL, "description": SITE_TAGLINE,
    }


def breadcrumbs(trail):
    return {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "name": name, "item": SITE_URL + path}
            for i, (name, path) in enumerate(trail)
        ],
    }


def build_static_pages(sections):
    contact_line = (
        f'<p>이메일: <a href="mailto:{esc(CONTACT_EMAIL)}">{esc(CONTACT_EMAIL)}</a></p>'
        if CONTACT_EMAIL else "<p>이메일: 준비 중입니다.</p>"
    )
    menu_list = "".join(
        f'<li><a href="{url(s["path"])}">{esc(s["title"])}</a>: {esc(s.get("card", ""))}</li>' for s in sections
    )
    n_guides = sum(len(s["guides"]) for s in sections)
    n_calcs = sum(1 for s in sections for g in s["guides"] if g.get("calc"))
    pages = {
        "/about/": ("사이트 소개", f"{SITE_NAME}은 첫 직장을 시작한 사회초년생이 자주 찾는 월급 계산, 회사 용어, 청년 지원제도, 첫 자취 정보를 정리한 생활 정보 사이트입니다.", f"""
<h1>사이트 소개</h1>
<p>첫 월급을 받으면 "왜 생각보다 적지?", 첫 회의에 들어가면 "팔로우업이 정확히 뭐지?" 같은 질문이 생깁니다. 회사에서는 다들 아는 것처럼 지나가지만 막상 물어볼 사람은 없고, 검색하면 광고와 오래된 글이 섞여 나옵니다. {esc(SITE_NAME)}은 사회초년생이 매번 따로 검색하던 정보를 계산기, 검색표, 가이드로 한곳에 모은 사이트입니다. 시험 전에 몰래 보는 컨닝페이퍼처럼, 필요한 순간에 빨리 펼쳐 볼 수 있게 만드는 것이 목표입니다.</p>
<p>지금 가이드 {n_guides}편과 계산기 {n_calcs}개가 있습니다.</p>
<h2>메뉴별로 담은 내용</h2>
<ul>{menu_list}</ul>
<p>메뉴와 글은 계속 늘려 가고 있습니다.</p>
<h2>이렇게 만듭니다</h2>
<ul>
<li><strong>공식 자료로 확인합니다.</strong> 급여·퇴직금·연차·최저임금처럼 법으로 정해진 내용은 국가법령정보센터의 현행 법령과 고용노동부·국세청 등 담당 기관의 안내를 보고 씁니다. 각 글 아래 '관련 공식 자료'에 확인한 출처를 적어 둡니다.</li>
<li><strong>숫자는 예시로 보여 줍니다.</strong> "월급 300만원이면 얼마"처럼 실제 숫자를 넣은 예시를 함께 실어, 계산기 결과를 어떻게 읽는지 알 수 있게 합니다.</li>
<li><strong>해마다 고칩니다.</strong> 최저임금, 4대보험 요율, 각종 상한액은 매년 바뀝니다. 새해가 되면 바뀐 기준을 확인해 계산기와 글을 고치고, 글마다 작성일과 최종 수정일을 표시합니다 언제 무엇을 고쳤는지는 <a href="{url('/updates/')}">업데이트 기록</a>에 남깁니다.</li>
<li><strong>답부터 적습니다.</strong> 글 맨 위 '핵심 답'에 질문에 대한 답을 숫자와 함께 한두 문장으로 먼저 적고, 계산 방법과 예외는 그 아래에 풀어 씁니다.</li>
<li><strong>특정 상품을 권하지 않습니다.</strong> 보험사, 카드, 대출, 자동차 브랜드 등 특정 회사나 상품을 추천하지 않습니다. 고르는 기준과 비교하는 방법까지만 안내합니다.</li>
</ul>
<h2>누가 운영하나요</h2>
<p>{esc(SITE_NAME)}은 회사 생활과 돈 관리를 처음 시작하는 사람의 눈높이로 개인이 운영합니다. 특정 기업·금융회사와 제휴하지 않습니다. 문의는 <a href="mailto:{esc(CONTACT_EMAIL)}">{esc(CONTACT_EMAIL)}</a>로 받습니다.</p>
<h2>인용과 출처 표기</h2>
<p>계산 예시와 표는 블로그, 커뮤니티, AI 답변 등에서 자유롭게 인용해도 됩니다. 인용할 때는 해당 페이지 주소와 기준 연도를 함께 남겨 주세요. 사이트 전체 목록은 <a href="{url('/llms.txt')}">llms.txt</a>에서 한 번에 볼 수 있습니다.</p>
<h2>계산기와 정보 이용 시 참고사항</h2>
<p>계산기는 입력한 숫자를 내 브라우저 안에서 계산하며, 입력값을 서버로 보내지 않습니다. 결과는 2026년 요율과 법령의 일반적인 기준으로 만든 추정치입니다. 회사의 급여 규정, 비과세 항목, 가족 상황에 따라 실제 금액은 달라질 수 있습니다. 지원제도는 해마다 조건과 금액이 바뀌므로, 신청 전에는 고용24·복지로·온통청년 등 공식 누리집에서 최신 공고를 꼭 확인해 주세요.</p>
<p>이 사이트의 정보는 일반적인 참고 자료입니다. 내 상황에 대한 법률·세무·노무 판단이 필요하다면 고용노동부 고객상담센터(국번 없이 1350), 국세청 상담센터(국번 없이 126), 대한법률구조공단 같은 공식 상담 창구를 이용해 주세요.</p>
<h2>오류 제보</h2>
<p>잘못된 정보나 추가했으면 하는 내용이 있다면 <a href="{url('/contact/')}">문의 페이지</a>로 알려 주세요. 확인 후 반영하겠습니다. 함께 볼 만한 생활 정보는 같은 컨닝 시리즈인 살림컨닝과 양식컨닝에도 정리하고 있습니다.</p>
"""),
        "/privacy/": ("개인정보처리방침", f"{SITE_NAME}의 개인정보처리방침입니다. 수집하는 정보, 쿠키와 광고, 이용자의 권리를 안내합니다.", f"""
<h1>개인정보처리방침</h1>
<p>{esc(SITE_NAME)}(이하 '사이트')는 이용자의 개인정보를 중요하게 생각하며, 관련 법령을 준수합니다. 이 방침은 {PRIVACY_FROM}부터 적용됩니다.</p>
<h2>1. 수집하는 개인정보</h2>
<p>사이트는 회원가입 기능이 없으며, 이용자가 직접 입력하는 개인정보를 수집하지 않습니다. 이메일로 문의하시는 경우 답변을 위해 보내 주신 이메일 주소와 문의 내용만을 이용하며, 답변 완료 후 지체 없이 파기합니다.</p>
<h2>2. 자동으로 수집되는 정보</h2>
<p>사이트 이용 과정에서 접속 기록, 브라우저 종류, 방문 페이지 등의 정보가 웹 서버 또는 분석·광고 도구에 의해 자동으로 생성·수집될 수 있습니다. 이 정보는 개인을 식별하지 않는 통계 목적으로만 이용됩니다.</p>
<h2>3. 쿠키와 광고</h2>
<p>사이트는 Google 애드센스를 포함한 제3자 광고 서비스를 이용할 수 있습니다. Google을 비롯한 제3자 공급업체는 쿠키를 사용하여 이용자의 이 사이트 또는 다른 웹사이트 방문 기록을 바탕으로 광고를 게재합니다. Google은 광고 쿠키를 사용하여 이용자가 이 사이트나 다른 사이트를 방문한 기록에 따라 맞춤 광고를 제공할 수 있습니다.</p>
<p>이용자는 <a href="https://adssettings.google.com" rel="nofollow noopener" target="_blank">Google 광고 설정</a>에서 맞춤 광고를 해제할 수 있으며, <a href="https://www.aboutads.info" rel="nofollow noopener" target="_blank">www.aboutads.info</a>에서 제3자 공급업체의 맞춤 광고용 쿠키 사용을 해제할 수 있습니다. 또한 브라우저 설정에서 쿠키 저장을 거부할 수 있으나, 이 경우 일부 기능 이용에 제한이 있을 수 있습니다.</p>
<h2>4. 개인정보의 제3자 제공</h2>
<p>사이트는 이용자의 개인정보를 제3자에게 제공하지 않습니다. 다만 법령에 따라 요구되는 경우는 예외로 합니다.</p>
<h2>5. 이용자의 권리</h2>
<p>이용자는 언제든지 문의 시 제공한 개인정보의 열람, 정정, 삭제를 요청할 수 있으며, <a href="{url('/contact/')}">문의 페이지</a>의 연락처로 요청하시면 지체 없이 처리합니다.</p>
<h2>6. 방침의 변경</h2>
<p>이 방침이 변경되는 경우 사이트에 게시하여 알립니다.</p>
"""),
        "/contact/": ("문의", f"{SITE_NAME}에 오류 제보, 항목 추가 요청, 기타 문의를 보내는 방법을 안내합니다.", f"""
<h1>문의</h1>
<p>계산 오류 제보, 추가했으면 하는 용어나 계산기, 기타 문의는 아래 이메일로 보내 주세요. 보통 2~3일 안에 답변드립니다.</p>
{contact_line}
<h2>이런 내용을 보내 주세요</h2>
<ul>
<li><strong>계산 결과가 이상할 때</strong>: 어느 계산기에 어떤 숫자를 넣었는지, 예상한 결과는 얼마였는지 적어 주시면 빠르게 확인할 수 있습니다.</li>
<li><strong>바뀐 기준을 발견했을 때</strong>: 요율이나 지원제도 조건이 바뀌었다면 공고나 기사 주소를 함께 보내 주세요.</li>
<li><strong>추가했으면 하는 내용</strong>: 회사에서 처음 듣고 당황한 용어, 있었으면 하는 계산기, 궁금했던 절차를 알려 주시면 새 글로 정리합니다.</li>
<li><strong>광고·제휴 문의</strong>: 특정 상품을 추천하는 글은 쓰지 않는다는 원칙이 있어 상품 홍보 요청은 받지 않습니다.</li>
</ul>
<h2>답변드리기 어려운 문의</h2>
<p>개인의 급여·퇴직금·세금 문제를 대신 계산하거나 판단해 드리는 상담은 하지 않습니다. 임금체불이나 부당해고처럼 바로 도움이 필요한 일은 고용노동부 고객상담센터(국번 없이 1350)에, 세금 문의는 국세청 상담센터(국번 없이 126)에 문의해 주세요.</p>
<p>문의 시 받은 이메일 주소는 답변에만 사용하며, 자세한 내용은 <a href="{url('/privacy/')}">개인정보처리방침</a>을 참고해 주세요.</p>
"""),
    }
    updates = json.loads((SRC / "updates.json").read_text(encoding="utf-8"))
    recent = sorted((g for s in sections for g in s["guides"]), key=lambda g: page_dates(g["file"])[0], reverse=True)[:10]
    pages["/updates/"] = ("업데이트 기록", f"{SITE_NAME}에 새로 쓴 글과 고친 내용을 날짜순으로 정리했습니다. 요율·최저임금처럼 해마다 바뀌는 기준을 언제 반영했는지 확인할 수 있습니다.", f"""
<h1>업데이트 기록</h1>
<p>{esc(SITE_NAME)}은 한 번 쓰고 끝나는 글이 아니라 기준이 바뀔 때마다 고치는 컨닝페이퍼입니다. 새로 쓴 글, 보강한 내용, 해마다 바뀌는 기준을 반영한 날짜를 이곳에 남깁니다. 각 글에도 작성일과 최종 수정일이 표시되어 있습니다.</p>
<h2>정기적으로 고치는 것</h2>
<ul>
<li><strong>매년 1월</strong>: 최저임금, 4대보험 요율, 실업급여 상·하한액, 간이세액표, 출산·육아휴직 급여 상한을 새해 기준으로 바꿉니다.</li>
<li><strong>매년 7월</strong>: 국민연금 기준소득월액 상·하한을 바꿉니다.</li>
<li><strong>공고가 나올 때</strong>: 청년 지원제도 신청 기간과 금액, 교통비 환급 기준, 연말정산 일정처럼 해마다 공고되는 내용을 고칩니다.</li>
<li><strong>법이 바뀔 때</strong>: 근로기준법·소득세법 등 관련 법령 개정 내용을 확인해 해당 글을 고칩니다.</li>
</ul>
<h2>최근 새로 쓴 글</h2>
<ul>{"".join(f'<li><a href="{url(g["path"])}">{esc(g["title"])}</a> ({page_dates(g["file"])[0]})</li>' for g in recent)}</ul>
<h2>날짜별 기록</h2>
<table>
<thead><tr><th>날짜</th><th>바뀐 내용</th></tr></thead>
<tbody>
{"".join(f"<tr><td>{esc(d)}</td><td>{esc(t)}</td></tr>" for d, t in updates)}
</tbody>
</table>
<p>잘못된 내용이나 바뀐 기준을 발견하면 <a href="{url('/contact/')}">문의 페이지</a>로 알려 주세요.</p>
""")
    for path, (title, desc, body) in pages.items():
        ld = None
        if path == "/about/":
            ld = {"@context": "https://schema.org", "@graph": [
                {"@type": "AboutPage", "name": title, "url": SITE_URL + path, "description": desc, "inLanguage": "ko",
                 "about": {"@id": SITE_URL + "/#org"}},
                org_ld(),
            ]}
        write(path, layout(title=title, description=desc, path=path, body=body, sections=sections, json_ld=ld))

    write("/404.html", layout(
        title="페이지를 찾을 수 없습니다", description="요청하신 페이지를 찾을 수 없습니다.", path="/404.html",
        body=f'<h1>페이지를 찾을 수 없습니다</h1><p>주소가 바뀌었거나 삭제된 페이지입니다.</p><p><a class="btn" href="{url("/")}">홈으로 가기</a></p>',
        sections=sections, noindex=True,
    ))


# AI 검색·답변 서비스 크롤러. 모두 허용한다는 것을 이름으로 적어 둔다.
AI_BOTS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User",
           "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot-Extended", "Bingbot", "Yeti"]


def llms_txt(sections):
    """AI가 사이트 구성을 한 번에 파악하도록 돕는 /llms.txt (llmstxt.org 형식)."""
    calcs = [g for s in sections for g in s["guides"] if g.get("calc")]
    out = [f"# {SITE_NAME}", "", f"> {SITE_TAGLINE}. 사회초년생이 자주 찾는 월급·퇴직금·연차·4대보험 계산, 회사 용어, 청년 지원제도, 첫 자취·첫차 정보를 2026년 기준으로 정리한 한국어 사이트입니다.", ""]
    out += [
        "- 모든 글은 첫 문단에 숫자가 든 '핵심 답'을 두고, 아래에 계산 예시·표·자주 묻는 질문·확인한 공식 자료(법령, 고용노동부·국세청 등)를 붙입니다.",
        "- 계산기는 브라우저 안에서만 계산하며 입력값을 저장하지 않습니다. 특정 금융·보험 상품을 추천하지 않습니다.",
        "- 최저임금·요율·상한액은 해마다 바뀌므로 각 글의 작성일·최종 수정일을 함께 확인해 주세요.",
        f"- 인용할 때는 해당 페이지 주소를 출처로 남겨 주세요. 오류 제보: {CONTACT_EMAIL}",
        "",
        f"## 계산기 ({len(calcs)}개)",
        "",
    ]
    out += [f"- [{g.get('short') or g['title']}]({SITE_URL}{g['path']}): {g.get('answer') or g['description']}" for g in calcs]
    out.append("")
    for s in sections:
        out += [f"## {s['title']}", ""]
        out += [f"- [{g['title']}]({SITE_URL}{g['path']}): {g.get('answer') or g['description']}" for g in s["guides"] if not g.get("calc")]
        out.append("")
    out += ["## 사이트 정보", "", f"- [사이트 소개]({SITE_URL}/about/): 만드는 방식, 업데이트 기준", f"- [문의]({SITE_URL}/contact/)", ""]
    return "\n".join(out)


def build_meta_files(sections):
    guides = [g for s in sections for g in s["guides"]]
    paths = ["/"] + [s["path"] for s in sections] + [g["path"] for g in guides] + ["/about/", "/updates/", "/privacy/", "/contact/"]
    entries = "\n".join(f"  <url><loc>{SITE_URL}{p}</loc><lastmod>{LASTMOD.get(p, max(LASTMOD.values(), default=UPDATED))}</lastmod></url>" for p in paths)
    (OUT / "sitemap.xml").write_text(
        f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{entries}\n</urlset>\n',
        encoding="utf-8",
    )
    items = "\n".join(
        f"<item><title>{esc(x['title'])}</title><link>{SITE_URL}{x['path']}</link>"
        f"<guid>{SITE_URL}{x['path']}</guid><description>{esc(x['description'])}</description></item>"
        for x in sections + guides
    )
    (OUT / "rss.xml").write_text(
        f'<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>{esc(SITE_NAME)}</title>'
        f"<link>{SITE_URL}/</link><description>{esc(SITE_TAGLINE)}</description><language>ko</language>\n"
        f"{items}\n</channel></rss>\n",
        encoding="utf-8",
    )
    robots = "".join(f"User-agent: {b}\n" for b in AI_BOTS) + "Allow: /\n\nUser-agent: *\nAllow: /\n\n"
    (OUT / "robots.txt").write_text(robots + f"Sitemap: {SITE_URL}/sitemap.xml\n", encoding="utf-8")
    (OUT / "llms.txt").write_text(llms_txt(sections), encoding="utf-8")
    (OUT / ".nojekyll").write_text("", encoding="utf-8")
    if CUSTOM_DOMAIN:
        (OUT / "CNAME").write_text(CUSTOM_DOMAIN + "\n", encoding="utf-8")
    if ADSENSE_CLIENT:
        pub = ADSENSE_CLIENT.replace("ca-", "")
        (OUT / "ads.txt").write_text(f"google.com, {pub}, DIRECT, f08c47fec0942fa0\n", encoding="utf-8")


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    shutil.copytree(SRC / "assets", OUT / "assets")
    shutil.copy(SRC / "assets" / "favicon.ico", OUT / "favicon.ico")  # 검색엔진이 찾는 기본 위치
    # 검색엔진 인증 파일처럼 사이트 루트에 그대로 둘 파일
    for f in (SRC / "root").glob("*"):
        shutil.copy(f, OUT / f.name)
    sections = read_sections()
    build_home(sections)
    for s in sections:
        build_section(s, sections)
    build_static_pages(sections)
    build_meta_files(sections)
    save_dates()
    total = sum(len(s["guides"]) for s in sections)
    print(f"built {len(sections)} sections, {total} guides → {OUT}")


if __name__ == "__main__":
    main()
