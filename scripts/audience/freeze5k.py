"""Run from the repository root on the pre-Phase 8 tree. Never ship corpora."""

import hashlib
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path

out, old = map(Path, sys.argv[1:3])


def sha(b):
    return hashlib.sha256(b).hexdigest()


def norm(s):
    return re.sub(r"[\W_]+", "", s.casefold())


def key(s):
    return re.sub(r"[0-9]+", "0", norm(s))


prev = json.loads(Path("benchmarks/audience/freeze.json").read_text())
seen = set()
for k in ["src", "ref"]:
    b = (old / k).read_bytes()
    assert sha(b) == prev[k + "_sha256"]
    seen.update(map(key, b.decode().splitlines()))
dev = "\0".join(
    norm(p.read_text(errors="ignore"))
    for d in ["src", "scripts", "benchmarks"]
    for p in Path(d).rglob("*")
    if p.is_file() and p.stat().st_size < 5_000_000
)
grams = {dev[i : i + 12] for i in range(len(dev) - 11) if "가" <= dev[i] <= "힣"}


def overlap(k):
    return (len(k) < 12 or k[:12] in grams) and k in dev


pools = {}
archive = {}


def collect(tag, names, pattern="", low=10, high=66):
    pat = re.compile(pattern)
    pool = []
    for name in names.split():
        with zipfile.ZipFile(out / (name + ".zip")) as z:

            def lines(lang):
                return (
                    z.read(next(k for k in z.namelist() if k.endswith("." + lang)))
                    .decode()
                    .splitlines()
                )

            for i, (ko, en) in enumerate(zip(lines("ko"), lines("en"), strict=True), 1):
                ko, en = ko.strip(), en.strip()
                if (
                    not low <= len(ko) <= high
                    or not pat.search(ko)
                    or not 8 <= len(en) <= 165
                ):
                    continue
                if name == "bible":
                    if not 23300 <= i <= 31000:
                        continue
                elif ko[-1] not in ".!?" or en[-1] not in ".!?":
                    continue
                if any(
                    x in ko + en
                    for x in [
                        "♬",
                        "♪",
                        "♫",
                        "(박수",
                        "(웃음",
                        "http",
                        "<",
                        "[",
                        "노래",
                        "가사",
                        "음악",
                        "lyrics",
                    ]
                ):
                    continue
                if (
                    not re.search("[가-힣]{2}", ko)
                    or not re.search("[a-zA-Z]{3}", en)
                    or re.search("[가-힣]", en)
                ):
                    continue
                if not 0.8 <= len(en) / len(ko) <= 4.2:
                    continue
                pool.append((sha(f"asad-5k-v1:{name}:{i}".encode()), name, i, ko, en))
    pools[tag] = sorted(pool)


for name, path in [
    ("tato", "Tatoeba/v2023-04-12"),
    ("ted", "TED2020/v1"),
    ("wiki", "WikiMatrix/v1"),
    ("bible", "bible-uedin/v1"),
]:
    archive[name] = [
        f"https://object.pouta.csc.fi/OPUS-{path}/moses/en-ko.txt.zip",
        sha((out / (name + ".zip")).read_bytes()),
    ]
migration = "이민(?![호정수영])|외국인|(?<!다)국적(?![인으])|(?<![가-힣])비자|여권|체류|망명|이주민|난민|출입국|추방|입국|귀화|영주권|출국|국경|대사관|영사관"
collect("migration", "ted wiki tato", migration)
collect(
    "public",
    "ted wiki tato",
    "정부|공무원|법률|법원|법안|정책|행정|시민권|지자체|허가|면허|증명서|세금|신청|등록|서류|신분증|승인|복지|공공|제도|규정|조례|신고|의회",
)
collect(
    "tourism",
    "ted wiki tato",
    "관광|여행|방문|행사|축제|공항|기차|호텔|숙박|교통|박물관|전시회|공연|명소|열차|지하철|버스|비행기|안내|휴가|예약|항공|공원|탑승|티켓|입장료|개막|대회",
)
collect(
    "church",
    "ted wiki tato",
    "예수|성경|교회|목사|기독교|가톨릭|그리스도|신앙|하나님|하느님|복음|예배|구약|신약성",
)
collect("scripture", "bible", "", 16, 65)
collect("general", "tato", "", 10, 60)
collect(
    "lecture",
    "ted",
    "연구|실험|대학|과학|수학|학자|생물|경제|이론|교수|학생|분석|데이터|교육|기술|모델|물리|사회|철학|시스템|화학",
)
for tag, pat in [
    (
        "correction",
        "아니라|대신|정정|정확히 말|다시 말|잘못|실수|수정|바꾸|바뀌|말하자면",
    ),
    ("conditional", "다면|라면|으면|만약|경우|한해서|제외"),
    ("negative", "않|없|아니|못하|금지|말아|안 "),
    ("number", "[0-9]"),
]:
    collect(tag, "ted tato", pat)
rows = []


def take(group, tag, n):
    count = 0
    for _, name, i, s, t in pools[tag]:
        if count == n:
            break
        if key(s) in seen or key(t) in seen or overlap(norm(s)):
            continue
        seen.update([key(s), key(t)])
        rows.append((group, tag, name, i, s, t))
        count += 1
    print(tag, count, flush=True)
    return count


take("admin", "public", 1000 - take("admin", "migration", 1000))
take("religion", "scripture", 1000 - take("religion", "church", 1000))
take("travel", "tourism", 500)
take("general", "general", 1000)
take("lecture", "lecture", 500)
for tag in ["correction", "conditional", "negative", "number"]:
    take("risk", tag, 250)
assert len(rows) == 5000
manifest = {
    "archives": archive,
    "counts": dict(Counter(r[1] for r in rows)),
    "corpus": "ASAD-5k-v1",
    "n": len(rows),
}
for k, lines in [
    ("src", [r[4] for r in rows]),
    ("ref", [r[5] for r in rows]),
    ("index", ["\t".join(map(str, r[:4])) for r in rows]),
]:
    data = ("\n".join(lines) + "\n").encode()
    manifest[k + "_sha256"] = sha(data)
    (out / k).write_bytes(data)
(out / "frozen.json").write_text(json.dumps(manifest, indent=2) + "\n")
