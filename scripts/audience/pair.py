"""Offline matched device trial. Never submit scripts or fabricate ratings."""

import csv
import hashlib
import json
import random
import statistics
import sys
from pathlib import Path

systems = ("ASAD", "Mearin")
# All stimuli are fictional. Both systems hear each recording once.
stimuli = [
    ("general", "오랜만이에요. 여기 앉아도 될까요?"),
    ("general", "늦을 것 같으면 출발하기 전에 알려 주세요."),
    ("church", "앞서 읽었던 본문은 베드로전서 2장 9절입니다."),
    ("church", "찬양대 연습 장소가 본당에서 교육관으로 바뀌었습니다."),
    ("admin", "여권 원본과 사본을 각각 확인하겠습니다."),
    ("admin", "신청인은 2번 창구로, 동행인은 4번 창구로 와 주세요."),
    ("lecture", "표본을 늘린다고 편향이 반드시 사라지는 건 아닙니다."),
    ("lecture", "가설의 근거는 세 번째 자료에 나와 있습니다."),
    ("event", "오후 3시 정문이 아니라 3시 반 동문에 모여 주세요."),
    ("event", "입장권이 없는 분만 안내 데스크에 들러 주세요."),
    ("risk", "성인 2명과 어린이 3명입니다. 반대로 적지 마세요."),
    ("risk", "금요일은 제외하고 월요일부터 목요일까지 문을 엽니다."),
]
columns = [
    "id",
    "domain",
    "system",
    "text",
    "audio_sha256",
    "visible",
    "end_to_visible_ms",
    "reviewer_a_ok",
    "reviewer_b_ok",
    "reviewer_a_critical",
    "reviewer_b_critical",
]


def schedule():
    source = list(enumerate(stimuli, 1))
    rng = random.Random(20261231)
    rng.shuffle(source)
    for i, (number, (domain, text)) in enumerate(source):
        for system in systems[:: -1 if i % 2 else 1]:
            yield [str(number), domain, system, text]


def create(path):
    with path.open("x", encoding="utf-8-sig", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(columns)
        writer.writerows(r + [""] * (len(columns) - 4) for r in schedule())


def audit(path):
    raw = path.read_bytes()
    with path.open(encoding="utf-8-sig", newline="") as src:
        rows = list(csv.reader(src))
    if rows.pop(0) != columns or [r[:4] for r in rows] != list(schedule()):
        raise ValueError("Changed or missing stimuli")
    stats = {
        k: {"visible": 0, "both_ok": 0, "either_critical": 0, "times": []}
        for k in systems
    }
    audio = {}
    for row in rows:
        i, _, system, _, digest, shown, ms, a, b, ca, cb = row
        if len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
            raise ValueError(f"Missing WAV digest on {i}")
        if digest != audio.setdefault(i, digest):
            raise ValueError(f"Unpaired audio on {i}")
        if shown not in ("0", "1"):
            raise ValueError(f"Missing observation on {i}")
        if shown == "0":
            if any((ms, a, b, ca, cb)):
                raise ValueError(f"Unseen caption was rated on {i}")
            continue
        if not ms.isdecimal() or not 0 < int(ms) <= 120000:
            raise ValueError(f"Check timing on {i}")
        if any(
            pair not in (("0", "0"), ("1", "0"), ("0", "1"))
            for pair in ((a, ca), (b, cb))
        ):
            raise ValueError(f"Check both reviews on {i}")
        s = stats[system]
        s["visible"] += 1
        s["both_ok"] += int(a == b == "1")
        s["either_critical"] += int("1" in (ca, cb))
        s["times"].append(int(ms))
    if len(set(audio.values())) != len(stimuli):
        raise ValueError("Repeated audio across cases")
    for s in stats.values():
        times = s.pop("times")
        s["n"] = len(stimuli)
        s["median_visible_ms"] = statistics.median(times) if times else None
    return {"csv_sha256": hashlib.sha256(raw).hexdigest(), "observations": stats}


if __name__ == "__main__":
    action, name = sys.argv[1:]
    if action == "create":
        create(Path(name))
    elif action == "score":
        print(json.dumps(audit(Path(name)), indent=2))
    else:
        raise ValueError("Use create or score")
