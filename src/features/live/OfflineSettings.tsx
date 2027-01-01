"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { LANGUAGES } from "@/lib/languages";
import { useOnline } from "@/hooks/useOnline";
import { Button } from "@/components/ui/primitives";
import { localModelInfo, localRuntime, turboLanguage, turboReleaseQualityBlocked, type LocalModel } from "@/providers/offline/runtime";
import type { SessionSettings } from "@/types";

const MODELS = ["translation", "speech"] as const;
const MB = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
const LABELS = {
  unavailable: "준비 전",
  downloading: "받는 중",
  loading: "확인 중",
  ready: "준비 완료",
};

export function useOfflineRuntime() {
  return useSyncExternalStore(localRuntime.subscribe, localRuntime.snapshot, localRuntime.serverSnapshot);
}

export function OfflineSettings({ settings, onChange, active = false, diagnostics = false }: {
  settings?: SessionSettings;
  onChange?: (settings: SessionSettings) => void;
  active?: boolean;
  diagnostics?: boolean;
}) {
  const state = useOfflineRuntime();
  const online = useOnline();
  const [usage, setUsage] = useState<number>();
  const [actionError, setActionError] = useState<string>();
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (diagnostics) void localRuntime.prepare([...MODELS], false);
  }, [diagnostics]);
  useEffect(() => {
    void navigator.storage?.estimate?.().then((estimate) => setUsage(estimate.usage)).catch(() => {});
  }, [state.translation.status, state.speech.status]);

  const ready = state.shell && MODELS.every((kind) => state[kind].status === "ready");
  const busy = working || MODELS.some((kind) => ["loading", "downloading"].includes(state[kind].status));
  const size = MODELS.reduce((sum, kind) => sum + localModelInfo(kind).bytes, 0);
  const patch = (next: Partial<SessionSettings>) => { if (settings) onChange?.({ ...settings, ...next }); };
  const run = (work: () => Promise<void>) => {
    setActionError(undefined);
    setWorking(true);
    void work().catch((error: unknown) => {
      setActionError(error instanceof Error ? error.message : "Local model operation failed.");
    }).finally(() => setWorking(false));
  };

  return (
    <section className="flex flex-col gap-3" aria-label="오프라인 통역">
      <h3 className="font-semibold">오프라인 통역</h3>
      <p role="status" className="text-sm">
        {ready ? "오프라인 준비 완료" : busy ? "이 기기에서 통역을 준비하고 있어요…" : "인터넷이 연결된 곳에서 먼저 파일을 받아 주세요."}
      </p>
      {settings && <fieldset disabled={active} className="flex flex-wrap gap-3 text-sm">
        <label className="flex min-h-11 flex-wrap items-center gap-2">
          번역 방식
          <select className="min-h-11 rounded-md border px-2 text-base" aria-label="번역 방식" value={settings.translationEngine}
            onChange={(event) => patch({ translationEngine: event.target.value as SessionSettings["translationEngine"] })}>
            <option value="auto">자동</option><option value="cloud">서버</option>
            <option value="local" disabled={state.translation.status !== "ready"}>이 기기</option>
          </select>
        </label>
        <label className="flex min-h-11 flex-wrap items-center gap-2">
          음성 인식 방식
          <select className="min-h-11 rounded-md border px-2 text-base" aria-label="음성 인식 방식" value={settings.speechEngine}
            onChange={(event) => patch({ speechEngine: event.target.value as SessionSettings["speechEngine"] })}>
            <option value="auto">자동</option><option value="browser">브라우저</option>
            <option value="local" disabled={state.speech.status !== "ready"}>이 기기</option>
            <option value="turbo" disabled={state.speechTurbo.status !== "ready"}>이 기기 · 다국어</option>
          </select>
        </label>
        <label className="flex min-h-11 flex-wrap items-center gap-2">
          <input type="checkbox" checked={settings.offlineMode} disabled={!ready && !settings.offlineMode}
            onChange={(event) => patch(event.target.checked
              ? { offlineMode: true, sourceLanguage: "ko-KR", targetLanguage: "en-US" }
              : { offlineMode: false })} />
          인터넷 없이 통역하기
        </label>
      </fieldset>}
      <p className="text-xs text-[var(--fg-muted)]">
        한국어 발표를 짧게 끊어 영어 자막으로 보여줘요. 파일을 받은 뒤 ‘인터넷 없이 통역하기’를 켜면 한국어 → 영어로 바뀌어요.
        {active ? " 설정을 바꾸려면 통역을 종료하세요." : ""}
      </p>
      {MODELS.map((kind) => <ModelStatus key={kind} kind={kind} state={state[kind]} diagnostics={diagnostics} />)}
      <TurboWhisper state={state.speechTurbo} online={online} active={active} busy={busy}
        diagnostics={diagnostics} onReady={() => patch({ speechEngine: "turbo" })} />
      <p className="text-xs text-[var(--fg-muted)]">
        첫 설치 약 {MB(size + 31000000)} · Wi-Fi 권장{usage === undefined ? "" : ` · 현재 사용 공간 ${MB(usage)}`}
      </p>
      {diagnostics && <p className="text-xs">
        Browser {typeof navigator === "undefined" ? "—" : navigator.userAgent} · WebGPU {
          typeof navigator !== "undefined" && "gpu" in navigator ? "available to probe" : "unavailable"
        } · WASM {typeof WebAssembly === "undefined" ? "unavailable" : "supported"} · shell {state.shell ? "verified" : "unverified"}
        <br />Speech route {state.speechRoute ?? "—"} · Translation route {state.translationRoute ?? "—"}
      </p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="min-h-11" disabled={!online || active || busy}
          onClick={() => run(() => localRuntime.prepare(["translation"], true))}>번역만 받기</Button>
        <Button size="sm" className="min-h-11" disabled={!online || active || busy}
          onClick={() => run(() => localRuntime.prepare([...MODELS], true))}>음성 인식과 번역 받기</Button>
        <Button size="sm" className="min-h-11" disabled={active || busy || typeof caches === "undefined"}
          onClick={() => {
            if (!window.confirm("이어폰 통역을 포함한 모든 음성 인식·번역 파일을 삭제할까요?")) return;
            patch({ offlineMode: false, translationEngine: "auto", speechEngine: "auto" });
            run(() => localRuntime.clear());
          }}>받은 파일 삭제</Button>
      </div>
      {actionError && <p role="alert">{diagnostics ? actionError : "인터넷 연결과 저장 공간을 확인하고 다시 받아 주세요."}</p>}
    </section>
  );
}

function ModelStatus({ kind, state, diagnostics }: {
  kind: LocalModel;
  state: ReturnType<typeof localRuntime.snapshot>[LocalModel];
  diagnostics: boolean;
}) {
  const { repo, bytes, revision } = localModelInfo(kind);
  const times = [...state.samples].sort((a, b) => a - b);
  const p95 = times[Math.ceil(times.length * 0.95) - 1];
  const average = times.reduce((sum, ms) => sum + ms, 0) / times.length;
  return (
    <div className="text-xs">
      <p>{kind === "translation" ? "한영 번역" : "한국어 음성 인식"} {diagnostics && <>{repo} ({revision.slice(0, 8)})</>} · {MB(bytes)} · {LABELS[state.status]}
        {state.status === "downloading" && ` ${Math.round((state.progress ?? 0) * 100)}%`}
      </p>
      {diagnostics && state.lastSuccess && <p>
        Last successful model {state.lastSuccess} · {state.device} · setup {Math.round(state.setupMs ?? 0)} ms ·
        average {Math.round(average)} ms · p95 {Math.round(p95)} ms · inference used local assets
      </p>}
      {state.error && <p role="alert">{diagnostics ? state.error : "파일을 준비하지 못했어요. 연결과 저장 공간을 확인하고 다시 받아 주세요."}</p>}
    </div>
  );
}

/**
 * Multilingual on-device Whisper (large-v3-turbo, WebGPU).
 *
 * Kept apart from the Korean pack: it is three times larger, needs a WebGPU
 * GPU with float16 shaders, and is only worth downloading on a staff PC that
 * will use it. Its errors are shown as written, because "this GPU cannot run
 * it" and "check your connection" need different actions.
 */
function TurboWhisper({ state, online, active, busy, diagnostics, onReady }: {
  state: ReturnType<typeof localRuntime.snapshot>["speechTurbo"];
  online: boolean;
  active: boolean;
  busy: boolean;
  diagnostics: boolean;
  onReady: () => void;
}) {
  const { repo, bytes, revision } = localModelInfo("speechTurbo");
  const [working, setWorking] = useState(false);
  const preparing = state.status === "downloading" || state.status === "loading";
  return (
    <div className="flex flex-col gap-2 text-xs" aria-label="기기 안 Whisper">
      <p>
        다국어 음성 인식 {diagnostics && <>{repo} ({revision.slice(0, 8)}) · {state.device ?? "—"} </>}
        · {MB(bytes)} · {LABELS[state.status]}
        {state.status === "downloading" && ` ${Math.round((state.progress ?? 0) * 100)}%`}
      </p>
      <p className="text-[var(--fg-muted)]">
        이 기기에서 인식할 수 있는 언어는 {LANGUAGES.filter(({id}) => turboLanguage(id) && !turboReleaseQualityBlocked(id)).map(({ko}) => ko).join("·")}입니다. 음성은 밖으로 나가지 않아요.
        최신 크롬이나 엣지에서 기기 지원 여부를 확인한 뒤 다운로드해요.
      </p>
      {state.error && <p role="alert">{state.error}</p>}
      {state.status !== "ready" && <div>
        <Button size="sm" className="min-h-11" disabled={!online || active || busy || working || preparing}
          onClick={() => {
            setWorking(true);
            void localRuntime.prepare(["speechTurbo"], true)
              .then(() => { if (localRuntime.snapshot().speechTurbo.status === "ready") onReady(); })
              .finally(() => setWorking(false));
          }}>다국어 음성 파일 받기 ({MB(bytes)})</Button>
      </div>}
    </div>
  );
}

