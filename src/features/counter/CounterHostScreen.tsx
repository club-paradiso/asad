"use client";

/**
 * Counter Mode, staff side.
 *
 * The device on the desk — an iPad, or the spare phone in the drawer. Its whole
 * job at rest is to show a QR code big enough to scan from the visitor's side
 * of the counter, and its whole job in use is to be a conversation that the
 * staff member can read at a glance while doing something else with their hands.
 *
 * Three states, and no more: set up once, show the code, talk.
 */
import { Mark } from "@/components/brand/Mark";
import { DeskTitle } from "@/components/brand/DeskTitle";
import { CheckIcon } from "@/components/ui/icons";
import { AirmailBand } from "@/components/brand/AirmailBand";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { COUNTER_LANGUAGES, findLanguage } from "@/counter/languages";
import { formatCode, joinUrl } from "@/counter/codes";
import { buildConfirmationText } from "@/counter/risks";
import { stringsFor } from "@/counter/ui-strings";
import type { CounterMessage, SessionView } from "@/counter/types";
import { Wordmark } from "@/components/brand/Wordmark";
import { useClientValue } from "@/hooks/useClientValue";
import { useLocalStore } from "@/lib/local-store";
import { prefetchSttCredentials } from "@/providers/stt";
import { useCounterSession } from "./useCounterSession";
import { ConversationView } from "./ConversationView";
import { Composer } from "./Composer";
import { QuickPhraseBar } from "./QuickPhraseBar";
import { QrCode } from "./QrCode";
import { HomeLink } from "@/components/HomeLink";
import { useOnline } from "@/hooks/useOnline";
import { useCounterDisclosure } from "./ProviderNotice";
import { VoiceReadinessButton } from "./VoiceReadinessButton";
import { cn } from "@/lib/cn";
import { openSession } from "@/lib/session-client";
import { counterPreferencesStore } from "./preferences";
import { scheduleCounterExit } from "./counter-exit";
import { ConfirmEndButton } from "./ConfirmEndButton";
import { clearHostResume, useStoredHostSession, writeHostResume } from "./resume";

export function CounterHostScreen() {
  const router = useRouter();
  const online = useOnline();
  const [started, setStarted] = useState<{ code: string; token: string } | null>(null);
  const [preferences, setPreferences] = useLocalStore(counterPreferencesStore);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  // A private deployment (APP_ACCESS_KEY set) refuses to open a Counter
  // session until this browser has presented the key once. Visitors never
  // need it: they enter with the QR code's session capability.
  const [needsAccessKey, setNeedsAccessKey] = useState(false);

  // A desk browser that reloads mid-consultation comes back to the same
  // conversation rather than to a fresh code the visitor's phone knows nothing
  // about. The server still decides whether the stored capability is good.
  const stored = useStoredHostSession();
  const [adoptedToken, setAdoptedToken] = useState<string | null>(null);
  const [rejectedToken, setRejectedToken] = useState<string | null>(null);
  if (!started && stored && stored.token !== adoptedToken && stored.token !== rejectedToken) {
    setAdoptedToken(stored.token);
    setStarted({ code: stored.code, token: stored.token });
  }
  const active = started && started.token !== rejectedToken ? started : null;
  const code = active?.code ?? null;
  const participantToken = active?.token ?? null;

  const session = useCounterSession(code, participantToken, { role: "host" });
  const hostLang = preferences.hostLang;

  if (session.endedBy === "unauthorised" && active && rejectedToken !== active.token) {
    setRejectedToken(active.token);
    setStarted(null);
  }
  useEffect(() => {
    if (rejectedToken || session.endedBy === "remote") clearHostResume();
  }, [rejectedToken, session.endedBy]);
  const deskLabel = preferences.deskLabel;
  const t = stringsFor(hostLang);

  // The visitor hanging up — or the session expiring — takes the desk device
  // off the dead conversation by itself, so nobody has to notice a finished
  // screen and tidy it up. Only a remote end does this: "다음 손님" also ends
  // the session, and that one means the staff member is deliberately staying.
  useEffect(() => {
    if (session.endedBy !== "remote") return;
    return scheduleCounterExit({ leave: () => router.replace("/") });
  }, [session.endedBy, router]);

  const start = useCallback(async () => {
    setStarting(true);
    setStartError(null);
    try {
      const response = await fetch("/api/counter/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hostLang,
          deskLabel: deskLabel.trim() || undefined,
        }),
      });
      const data = (await response.json()) as {
        session?: SessionView;
        participantToken?: string;
        error?: string;
      };
      if (response.status === 401) {
        setNeedsAccessKey(true);
        setStartError(null);
        return;
      }
      if (!response.ok || !data.session || !data.participantToken) {
        setStartError("1:1 대화 통역을 시작할 수 없습니다. 잠시 후 다시 시도해 주세요.");
        return;
      }
      setPreferences({ ...preferences, configured: true });
      setNeedsAccessKey(false);
      // Credential prewarming opens no media device. It is safe to do even for
      // text-only staff while microphone permission stays an explicit choice.
      void prefetchSttCredentials(hostLang, {
        code: data.session.code,
        token: data.participantToken,
      });
      writeHostResume({ code: data.session.code, token: data.participantToken });
      setStarted({ code: data.session.code, token: data.participantToken });
    } catch {
      setStartError("연결할 수 없습니다. 네트워크를 확인하고 다시 시도해 주세요.");
    } finally {
      setStarting(false);
    }
  }, [hostLang, deskLabel, preferences, setPreferences]);

  /** End this visitor's conversation and open a fresh one for the next. */
  const next = useCallback(async () => {
    clearHostResume();
    await session.end();
    setStarted(null);
    setShowCode(false);
    void start();
  }, [session, start]);

  const finish = useCallback(async () => {
    clearHostResume();
    await session.end({ leave: true });
  }, [session]);

  if (!code) {
    return (
      <SetupScreen
        online={online}
        hostLang={hostLang}
        onHostLang={(value) => setPreferences({ ...preferences, hostLang: value })}
        deskLabel={deskLabel}
        onDeskLabel={(value) => setPreferences({ ...preferences, deskLabel: value })}
        onStart={start}
        starting={starting}
        error={startError}
        configured={preferences.configured}
        accessPrompt={
          needsAccessKey ? (
            <AccessKeyPrompt
              onUnlocked={() => {
                setNeedsAccessKey(false);
                void start();
              }}
            />
          ) : null
        }
      />
    );
  }

  const view = session.session;
  const guestJoined = !!view?.guestPresent && !!view.guestLang;

  return (
    <div data-surface="launcher" className="flex h-[100dvh] flex-col bg-[var(--bg)]">
      <HostHeader
        code={code}
        deskLabel={view?.deskLabel}
        guestLang={view?.guestLang ?? null}
        connected={online && session.connected}
        ended={session.ended}
        inConversation={guestJoined && session.messages.length > 0}
        onShowCode={() => setShowCode((value) => !value)}
        showingCode={showCode}
        onNext={next}
        onFinish={finish}
      />
      <AirmailBand
        state={session.ended ? "idle" : online && session.connected ? "live" : "error"}
        label={session.ended ? "대화 종료됨" : online && session.connected ? "대화 연결됨" : "연결 끊김, 다시 연결 중"}
      />

      {!online && !session.ended && (
        <HomeLink href="/#express" target="_blank" rel="noopener"
          className="flex min-h-12 shrink-0 items-center justify-center bg-[#ffedaa] px-4 text-center font-bold underline">
          한 화면으로 대화하기 (새 탭)
        </HomeLink>
      )}
      {online && session.error && !session.ended && (
        <p className="bg-[color-mix(in_srgb,var(--danger)_18%,transparent)] px-4 py-2 text-center text-sm text-[var(--danger)]">
          {session.error}
        </p>
      )}

      {session.ended ? (
        <HostEndedPanel onNext={next} />
      ) : !guestJoined || showCode ? (
        <JoinPanel
          code={code}
          deskLabel={view?.deskLabel}
          waiting={!guestJoined}
          onDismiss={guestJoined ? () => setShowCode(false) : undefined}
        />
      ) : (
        <>
          <main className="min-h-0 flex-1">
            <ConversationView
              messages={session.messages}
              viewerRole="host"
              viewerLang={hostLang}
              strings={t}
              onConfirm={(message) => void confirmRisks(session.send, message)}
              onSimplify={(message) =>
                void session.send({
                  text: message.originalText,
                  source: "text",
                  action: "simplify",
                  actionOf: message.id,
                })
              }
              onRetry={(message) =>
                void (message.local
                  ? session.resend(message)
                  : session.send({
                      text: message.originalText,
                      source: "text",
                      action: "retry",
                      actionOf: message.id,
                    }))
              }
              onDiscard={session.discard}
              onReview={session.review}
              onCorrect={(message, text) =>
                void session.send({ text, source: "text", correctionOf: message.id })
              }
              onAskClarification={(message, question) =>
                void session.send({ text: question, source: "text", clarifies: message.id })
              }
            />
          </main>

          <QuickPhraseBar
            role="host"
            lang={hostLang}
            strings={t}
            disabled={session.sending}
            onSend={(id) => void session.send({ text: id, source: "quick-phrase" })}
          />
          <Composer
            lang={hostLang}
            strings={t}
            busy={session.sending}
            counterCode={code}
            counterToken={participantToken}
            profileId={view?.profileId}
            onSend={(text, source) => session.send({ text, source })}
          />
        </>
      )}
    </div>
  );
}

/** Re-send just the flagged values, for reading back aloud. */
function confirmRisks(
  send: ReturnType<typeof useCounterSession>["send"],
  message: CounterMessage,
) {
  const text = buildConfirmationText(message.criticalValues ?? message.risks ?? []);
  if (!text) return;
  return send({ text, source: "confirm" });
}

function HostHeader({
  code,
  deskLabel,
  guestLang,
  connected,
  ended,
  inConversation,
  onShowCode,
  showingCode,
  onNext,
  onFinish,
}: {
  code: string;
  deskLabel?: string;
  guestLang: string | null;
  connected: boolean;
  ended: boolean;
  /** A visitor has joined and said something: ending now loses a conversation. */
  inConversation: boolean;
  onShowCode: () => void;
  showingCode: boolean;
  onNext: () => void;
  onFinish: () => void;
}) {
  const guest = guestLang ? findLanguage(guestLang) : undefined;

  return (
    <header
      className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-2.5"
      style={{ paddingTop: "calc(0.625rem + var(--safe-top))" }}
    >
      <Mark className="hidden shrink-0 sm:block" />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-[var(--fg)]">
          {deskLabel || "1:1 대화 통역"}
        </p>
        <p className="truncate text-xs text-[var(--fg-dim)]">
          <span className="font-mono">{formatCode(code)}</span>
          {guest && ` · ${guest.ko}`}
          {ended ? " · 종료됨" : !connected && " · 재연결 중"}
        </p>
      </div>

      <div className="ml-auto flex items-center gap-2">
        {!ended && (
          <HeaderButton onClick={onShowCode} active={showingCode}>
            QR
          </HeaderButton>
        )}
        {/* While a conversation is under way both of these take it away from
            the visitor, so each asks once. Before anyone has said anything,
            or once it is already over, they act at the first tap. */}
        {inConversation && !ended ? (
          <>
            <ConfirmEndButton
              label="다음 손님"
              confirmLabel="다시 누르면 다음 손님"
              onConfirm={onNext}
              className={HEADER_BUTTON_CLASS}
              armedClassName="border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]"
            />
            <ConfirmEndButton
              label="종료"
              confirmLabel="다시 누르면 종료"
              onConfirm={onFinish}
              className={cn(
                HEADER_BUTTON_CLASS,
                "border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)]",
              )}
              armedClassName="border-[var(--danger)] bg-[var(--danger)] text-white"
            />
          </>
        ) : (
          <>
            <HeaderButton onClick={onNext}>다음 손님</HeaderButton>
            <HeaderButton onClick={onFinish} tone="danger">
              종료
            </HeaderButton>
          </>
        )}
      </div>
    </header>
  );
}

/** Header controls are tapped during service, often without looking: 44px tall. */
const HEADER_BUTTON_CLASS =
  "min-h-11 rounded-md border px-3.5 text-sm transition-colors border-[var(--line-strong)] text-[var(--fg-muted)] hover:text-[var(--fg)]";

function HeaderButton({
  children,
  onClick,
  active = false,
  tone = "neutral",
}: {
  children: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  tone?: "neutral" | "danger";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active || undefined}
      className={cn(
        "min-h-11 rounded-md border px-3.5 text-sm transition-colors",
        tone === "danger"
          ? "border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)]"
          : active
            ? "border-[var(--accent)] bg-[var(--accent-dim)] text-[var(--accent)]"
            : "border-[var(--line-strong)] text-[var(--fg-muted)] hover:text-[var(--fg)]",
      )}
    >
      {children}
    </button>
  );
}

function HostEndedPanel({ onNext }: { onNext: () => void }) {
  return (
    <main
      className="grid min-h-0 flex-1 place-items-center px-5 py-8"
      role="status"
      aria-live="assertive"
    >
      <section className="w-full max-w-lg rounded-3xl border border-[var(--line)] bg-[var(--bg-raised)] p-7 text-center sm:p-9">
        <div className="mx-auto grid size-16 place-items-center rounded-full bg-[var(--accent-dim)] text-3xl text-[var(--accent)]" aria-hidden>
          <CheckIcon size={30} />
        </div>
        <h2 className="mt-5 text-2xl font-semibold text-[var(--fg)]">
          방문객과의 대화가 종료되었습니다
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-[var(--fg-muted)]">
          이 대화 화면은 닫혔습니다. 잠시 후 처음 화면으로 돌아갑니다. 돌아가지 않으면
          아래에서 바로 다음 손님을 시작하세요.
        </p>
        <button
          type="button"
          onClick={onNext}
          className="mt-7 min-h-16 w-full rounded-xl border border-[var(--accent)] bg-[var(--accent)] px-5 text-lg font-semibold text-[var(--accent-contrast)]"
        >
          다음 손님 시작
        </button>
      </section>
    </main>
  );
}

/**
 * The code, shown to the visitor.
 *
 * Sized to be scanned across a counter, and paired with the code in text
 * because cameras fail: cracked lenses, dead batteries, a phone with no camera
 * permission. The visitor can always type the code at the same address.
 */
function JoinPanel({
  code,
  deskLabel,
  waiting,
  onDismiss,
}: {
  code: string;
  deskLabel?: string;
  waiting: boolean;
  onDismiss?: () => void;
}) {
  const origin = useClientValue(
    () => (typeof window === "undefined" ? "" : window.location.origin),
    "",
  );

  const url = origin ? joinUrl(origin, code) : "";
  const typedAddress = url.replace(/^https?:\/\//, "");

  return (
    <main className="scroll-y flex min-h-0 flex-1 flex-col items-center justify-center gap-5 px-5 py-6">
      <div className="text-center">
        <p className="text-lg font-semibold text-[var(--fg)]">
          QR 코드를 스캔해 주세요
        </p>
        <p className="mt-1 text-sm text-[var(--fg-muted)]">
          Scan to talk · 请扫码 · Quét mã · Отсканируйте
        </p>
      </div>

      <div className="w-full max-w-[min(70vw,26rem)] tall:max-w-[min(56vh,26rem)]">
        {url ? (
          <QrCode
            value={url}
            className="rounded-xl border-8 border-white bg-white"
            label={`${formatCode(code)} 참여 QR 코드`}
          />
        ) : (
          <div className="aspect-square animate-pulse rounded-xl bg-[var(--bg-raised)]" />
        )}
      </div>

      <div className="text-center">
        <p className="font-mono text-2xl font-semibold tracking-[0.2em] text-[var(--fg)]">
          {formatCode(code)}
        </p>
        {typedAddress && (
          <p className="mt-1 text-xs break-all text-[var(--fg-dim)]">{typedAddress}</p>
        )}
        {deskLabel && (
          <p className="mt-1 text-xs text-[var(--fg-dim)]">{deskLabel}</p>
        )}
      </div>

      <p className="text-sm text-[var(--fg-muted)]">
        {waiting ? "손님이 참여하기를 기다리는 중입니다." : "이미 참여 중입니다."}
      </p>

      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-md border border-[var(--line-strong)] px-4 py-2 text-sm text-[var(--fg-muted)] hover:text-[var(--fg)]"
        >
          대화로 돌아가기
        </button>
      )}
    </main>
  );
}

function SetupScreen({
  online,
  hostLang,
  onHostLang,
  deskLabel,
  onDeskLabel,
  onStart,
  starting,
  error,
  configured,
  accessPrompt,
}: {
  online: boolean;
  hostLang: string;
  onHostLang: (code: string) => void;
  deskLabel: string;
  onDeskLabel: (label: string) => void;
  onStart: () => void;
  starting: boolean;
  error: string | null;
  configured: boolean;
  accessPrompt?: ReactNode;
}) {
  const disclosure = useCounterDisclosure();
  return (
    <div lang="ko" data-surface="launcher" className="min-h-dvh">
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-4 pt-[max(8px,var(--safe-top))] pb-[max(24px,var(--safe-bottom))] sm:gap-7">
        <header className="flex items-center justify-between">
          <HomeLink href="/" className="inline-flex min-h-11 items-center gap-2 font-semibold text-[var(--accent)]">
            <Wordmark variant="compact" /> 홈
          </HomeLink>
          <span className="text-sm text-[var(--fg-dim)]">창구 대화</span>
        </header>
        <div>
          <DeskTitle desk="qr"><h1>QR로 대화하기</h1></DeskTitle>
          <p className="mt-2 text-[var(--fg-muted)]">{online ? "QR 코드를 띄우고 상대방의 휴대폰 카메라로 찍어 주세요." : "인터넷이 끊겼어요. 한 화면에서 질문과 답을 고를 수 있어요."}</p>
        </div>
        <section className="gu-panel flex flex-col gap-4 rounded-lg border border-[var(--line)] bg-white p-4 sm:p-6">
          <label className="grid gap-2 font-semibold">내가 쓰는 언어
            <select value={hostLang} disabled={starting} onChange={(event) => onHostLang(event.target.value)}
              className="min-h-12 w-full rounded-md border border-[var(--line-strong)] px-3 text-base">
              {COUNTER_LANGUAGES.map(({ code, ko, endonym }) =>
                <option key={code} value={code}>{ko === endonym ? ko : ko + " · " + endonym}</option>)}
            </select>
          </label>
          {online && (disclosure?.provider ? (
            <details className="text-sm leading-relaxed text-[var(--fg-muted)]">
              <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">
                외부 번역 및 개인정보 안내{disclosure.mayTrain && " · 학습에 사용될 수 있어요."}
              </summary>
              <p>번역할 문장을 <strong>{disclosure.provider}</strong>에 보내요. 개인정보는 빼고 대화하세요.</p>
              {disclosure.note && <p lang="en" className="mt-2">{disclosure.note}</p>}
            </details>
          ) : disclosure ? (
            <p role="status" className="text-sm text-[var(--warn)]">지금은 새 문장을 번역할 수 없어요. 준비된 문구를 이용해 주세요.</p>
          ) : null)}
          {error && online && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
          {!online ? (
            <HomeLink href="/#express" className="gu-action flex min-h-14 items-center justify-center bg-[var(--accent)] text-lg text-white">
              한 화면으로 대화하기
            </HomeLink>
          ) : accessPrompt || (
            <button type="button" onClick={onStart} disabled={starting}
              className="gu-action min-h-14 rounded-md bg-[var(--accent)] px-4 text-lg font-bold text-white disabled:opacity-50">
              {starting ? "준비 중…" : configured ? "새 민원 시작 · QR 코드 띄우기" : "QR 코드 띄우기"}
            </button>
          )}
          <p className="text-center text-xs text-[var(--fg-dim)]">대화 기록은 세션 동안만 임시 보관돼요.</p>
        </section>
        {online && <HomeLink href="/#express" className="inline-flex min-h-11 items-center justify-center font-semibold text-[var(--accent)]">
          QR 없이 한 화면으로 대화하기
        </HomeLink>}
        <details className="border-t border-[var(--line-strong)]">
          <summary className="cursor-pointer py-4 text-sm font-semibold text-[var(--fg-muted)]">
            창구 이름 · 마이크 설정{deskLabel.trim() && " · " + deskLabel}
          </summary>
          <label className="mb-4 grid gap-2 text-sm">상대방에게 표시할 창구 이름 (선택)
            <input value={deskLabel} disabled={starting} onChange={(event) => onDeskLabel(event.target.value)}
              placeholder="예: 접수 창구 2" maxLength={60}
              className="min-h-12 rounded-md border border-[var(--line-strong)] bg-white px-3 text-base" />
          </label>
          <VoiceReadinessButton lang={hostLang} />
        </details>
      </main>
    </div>
  );
}

/**
 * One-time access key entry for a private deployment.
 *
 * Shown only after the server has said the deployment is private. The key is
 * exchanged for an HttpOnly cookie by /api/session and never stored here.
 */
function AccessKeyPrompt({ onUnlocked }: { onUnlocked: () => void }) {
  const [value, setValue] = useState("");
  const [checking, setChecking] = useState(false);
  const [refused, setRefused] = useState(false);

  return (
    <form
      className="flex flex-col gap-2 rounded-xl border border-[var(--accent)] bg-[var(--bg-raised)] p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!value.trim() || checking) return;
        setChecking(true);
        setRefused(false);
        void openSession(value.trim()).then((ok) => {
          setChecking(false);
          if (ok) onUnlocked();
          else setRefused(true);
        });
      }}
    >
      <label htmlFor="counter-access-key" className="text-sm font-semibold text-[var(--fg)]">
        접근 키를 입력해 주세요
      </label>
      <p className="text-xs leading-relaxed text-[var(--fg-dim)]">
        이 기기에서 한 번만 입력하면 됩니다. 손님은 QR로 들어오므로 키가 필요 없습니다.
      </p>
      <div className="flex gap-2">
        <input
          id="counter-access-key"
          type="password"
          autoComplete="current-password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="min-h-12 min-w-0 flex-1 rounded-md border border-[var(--line-strong)] bg-[var(--bg)] px-3.5 text-base text-[var(--fg)] focus:border-[var(--accent)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={checking || !value.trim()}
          className="min-h-12 shrink-0 rounded-md border border-[var(--accent)] bg-[var(--accent)] px-4 text-base font-semibold text-[var(--accent-contrast)] disabled:pointer-events-none disabled:opacity-40"
        >
          {checking ? "확인 중…" : "확인"}
        </button>
      </div>
      {refused && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          키가 맞지 않습니다. 관리자에게 확인해 주세요.
        </p>
      )}
    </form>
  );
}
