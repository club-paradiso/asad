"use client";
import type { Counts } from "@/audience/check";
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
  return (
    <aside className={s.board} role="status">
      <small>
        {notice.revision > 1 ? l[9] : l[8]} · {notice.revision}
      </small>
      <strong dir="auto">{describe(notice.details, language)}</strong>
      {notice.previous && (
        <p>
          <del>{describe(notice.previous, language)}</del>
        </p>
      )}
    </aside>
  );
}

export function BoardEditor({
  keys,
  line,
  stats,
}: {
  keys: Keys;
  line?: Caption;
  stats?: { counts: Counts; revision: number };
}) {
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
