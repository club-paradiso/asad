"use client";
import { languageEndonym } from "@/lib/languages";
import { needsReminder, type ResponseStats } from "@/audience/check";
import { useState } from "react";
import {
  blank,
  describe,
  labels,
  spots,
  spotName,
  suggest,
  type Details,
  type Notice,
} from "@/audience/notice";
import { send, type Keys, type Caption } from "@/audience/protocol";
import s from "./audience.module.css";

export function Board({ notice, language }: { notice: Notice; language: string }) {
  const l = labels(language);
  const d = notice.details;
  const [h, m] = d.time.split(":").map(Number);
  const angle = ({ east: 90, west: 270, north: 0, south: 180 } as Record<string, number>)[d.spot];
  return (
    <aside className={s.board} role="status">
      <small>
        {notice.revision > 1 ? l[9] : l[8]} · {notice.revision}
      </small>
      <div aria-hidden="true" className={s.diagrams}>
        {d.date && <span>▦ {d.date}</span>}
        {d.time && (
          <span>
            <svg viewBox="0 0 42 42" width="42">
              <circle cx="21" cy="21" r="19" fill="white" stroke="currentColor" strokeWidth="2" />
              {[0, 90, 180, 270].map((n) => (
                <path
                  key={n}
                  d="M21 4v3"
                  transform={"rotate(" + n + " 21 21)"}
                  stroke="currentColor"
                  strokeWidth="2"
                />
              ))}
              <path
                d="M21 21V10"
                strokeWidth="3"
                stroke="currentColor"
                transform={"rotate(" + (h * 30 + m / 2) + " 21 21)"}
              />
              <path
                d="M21 21V6"
                strokeWidth="2"
                stroke="currentColor"
                transform={"rotate(" + m * 6 + " 21 21)"}
              />
            </svg>
            {d.time}
          </span>
        )}
        {d.spot && (
          <span>
            {angle !== undefined && <b style={{ transform: "rotate(" + angle + "deg)" }}>↑</b>}
            {spotName(d.spot, language)}
          </span>
        )}
        {d.floor && <span>↕ {d.floor}F</span>}
        {d.desk && <span>№ {d.desk}</span>}
        {d.won && <span>₩ {Number(d.won).toLocaleString("en-US")}</span>}
        {d.noPhoto && <span>📷 ⃠ {l[10]}</span>}
      </div>
      <strong dir="auto">{describe(notice.details, language)}</strong>
      {notice.previous && (
        <p>
          <del>{describe(notice.previous, language)}</del>
        </p>
      )}
    </aside>
  );
}

export function BoardEditor({ keys, line, stats }: { keys: Keys; line?: Caption; stats?: ResponseStats }) {
  const [check, enable] = useState(true);
  const [last, setLast] = useState<Notice>();
  const [details, set] = useState<Details>(blank);
  const [pending, wait] = useState(false);
  const [issue, warn] = useState("");
  const [seq, select] = useState<number>();
  const proposed = suggest(line?.original ?? "");
  const change = (patch: Partial<Details>) => set((v) => ({ ...v, ...patch }));
  return (
    <details className={s.item}>
      <summary>중요 안내 고정 · 일정 정정{last && " · " + describe(last.details, "ko")}</summary>
      <p>
        확인한 정보만 고정하세요. 자동 추출은 한국어 아라비아 숫자와 지정된 장소를 지원해요. 오전·오후가
        불분명하면 직접 선택하세요.
      </p>
      {line && Object.keys(proposed).length > 0 && (
        <button
          type="button"
          onClick={() => {
            select(line.seq);
            change(proposed);
          }}
        >
          자막 #{line.seq}에서 가져오기 · {describe({ ...blank, ...proposed }, "ko")}
        </button>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (pending) return;
          wait(true);
          warn("");
          try {
            const body = { action: "notice", ...keys, base: last?.revision ?? 0, details, seq, check };
            const { notice } = await send<{ notice: Notice }>(body);
            setLast(notice);
            select(undefined);
          } catch {
            warn("갱신 실패 · 최신 안내와 입력 값을 확인하세요.");
            try {
              const { notice } = await send<{ notice?: Notice }>({ action: "view", room: keys.room });
              setLast(notice);
            } catch {}
          } finally {
            wait(false);
          }
        }}
      >
        <fieldset disabled={pending} className={s.fields}>
          <label>
            날짜
            <input type="date" value={details.date} onChange={(e) => change({ date: e.target.value })} />
          </label>
          <label>
            시간
            <input type="time" value={details.time} onChange={(e) => change({ time: e.target.value })} />
          </label>
          <label>
            장소
            <select
              value={details.spot}
              onChange={(e) => change({ spot: e.target.value as Details["spot"] })}
            >
              <option value="">선택 안 함</option>
              {spots.map((k) => (
                <option key={k} value={k}>
                  {spotName(k, "ko")}
                </option>
              ))}
            </select>
          </label>
          <label>
            금액 (원)
            <input
              inputMode="numeric"
              maxLength={11}
              value={details.won}
              onChange={(e) => change({ won: e.target.value.replace(/\D/g, "") })}
            />
          </label>
          <label>
            층
            <input
              placeholder="2 또는 B1"
              pattern="B?[0-9]{1,3}"
              value={details.floor}
              onChange={(e) => change({ floor: e.target.value.toUpperCase() })}
            />
          </label>
          <label>
            창구 번호
            <input
              inputMode="numeric"
              maxLength={4}
              value={details.desk}
              onChange={(e) => change({ desk: e.target.value.replace(/\D/g, "") })}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={details.noPhoto}
              onChange={(e) => change({ noPhoto: e.target.checked })}
            />{" "}
            촬영 금지
          </label>
        </fieldset>
        {last && (
          <label>
            <input type="checkbox" checked={check} onChange={(e) => enable(e.target.checked)} /> 정정 후
            청중에게 최신 안내 묻기
          </label>
        )}
        {last?.check && stats?.revision === last.revision && (
          <p role="status">
            최신 안내 선택 {stats.counts.new} · 예전 안내 {stats.counts.old} · 모름 {stats.counts.unknown} ·
            미응답 {stats.counts.seen} (확인 문항을 연 탭 기준)
          </p>
        )}
        {last?.check &&
          stats?.revision === last.revision &&
          stats.groups?.map(({ language, counts, round, before }) => (
            <section key={language} className={s.item} aria-label={languageEndonym(language) + " 응답"}>
              <b>
                {languageEndonym(language)} · 최신 {counts.new} · 이전 {counts.old} · 모름 {counts.unknown} ·
                미응답 {counts.seen}
              </b>
              {before && (
                <p>
                  재안내 {round}회 · 직전 최신 선택 {before.new}개 탭
                </p>
              )}
              {needsReminder(counts) && round < 20 && (
                <>
                  <p dir="auto">{describe(last.details, language)}</p>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={async () => {
                      wait(true);
                      warn("");
                      try {
                        await send({ ...keys, action: "remind", rev: last.revision, language, round });
                      } catch {
                        warn("언어별 응답 또는 안내가 변경됐어요. 다시 확인하세요.");
                      } finally {
                        wait(false);
                      }
                    }}
                  >
                    {languageEndonym(language)}에만 최신 안내 다시 보내기
                  </button>
                </>
              )}
            </section>
          ))}
        {last && <p>현재 · {describe(last.details, "ko")}</p>}
        <p>승인 후 · {describe(details, "ko") || "입력 대기"}</p>
        {issue && <p role="alert">{issue}</p>}
        <button
          type="submit"
          disabled={
            pending ||
            !describe(details, "ko") ||
            describe(details, "ko") === (last && describe(last.details, "ko"))
          }
          className={s.primary}
        >
          {last ? "정정 승인" : "고정 승인"}
        </button>
      </form>
    </details>
  );
}
