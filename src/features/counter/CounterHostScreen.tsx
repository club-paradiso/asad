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
import { CheckIcon } from "@/components/ui/icons";
import { AirmailBand } from "@/components/brand/AirmailBand";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { COUNTER_LANGUAGES, findLanguage } from "@/counter/languages";
import { formatCode, joinUrl } from "@/counter/codes";
import { buildConfirmationText } from "@/counter/risks";
import { stringsFor } from "@/counter/ui-strings";
import type { CounterMessage, SessionView } from "@/counter/types";
import { Label } from "@/components/ui/primitives";
import { PageHeader } from "@/components/ui/PageHeader";
import { useClientValue } from "@/hooks/useClientValue";
import { useLocalStore } from "@/lib/local-store";
import { prefetchSttCredentials } from "@/providers/stt";
import { useCounterSession } from "./useCounterSession";
import { ConversationView } from "./ConversationView";
import { Composer } from "./Composer";
import { QuickPhraseBar } from "./QuickPhraseBar";
import { QrCode } from "./QrCode";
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
  const [started, setStarted] = useState<{ code: string; token: string } | null>(null);
  const [preferences, setPreferences] = useLocalStore(counterPreferencesStore);
  const [editingPreferences, setEditingPreferences] = useState(false);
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
    setPreferences({ ...preferences, configured: true });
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
      setNeedsAccessKey(false);
      // Credential prewarming opens no media device. It is safe to do even for
      // text-only staff while microphone permission stays an explicit choice.
      void prefetchSttCredentials(hostLang, {
        code: data.session.code,
        token: data.participantToken,
      });
      writeHostResume({ code: data.session.code, token: data.participantToken });
      setStarted({ code: data.session.code, token: data.participantToken });
      setEditingPreferences(false);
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
        hostLang={hostLang}
        onHostLang={(value) => setPreferences({ ...preferences, hostLang: value })}
        deskLabel={deskLabel}
        onDeskLabel={(value) => setPreferences({ ...preferences, deskLabel: value })}
        onStart={start}
        starting={starting}
        error={startError}
        configured={preferences.configured}
        editing={editingPreferences}
        onEdit={() => setEditingPreferences(true)}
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
        connected={session.connected}
        ended={session.ended}
        inConversation={guestJoined && session.messages.length > 0}
        onShowCode={() => setShowCode((value) => !value)}
        showingCode={showCode}
        onNext={next}
        onFinish={finish}
      />
      <AirmailBand
        state={session.ended ? "idle" : session.connected ? "live" : "error"}
        label={session.ended ? "대화 종료됨" : session.connected ? "대화 연결됨" : "연결 끊김, 다시 연결 중"}
      />

      {session.error && !session.ended && (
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
  hostLang,
  onHostLang,
  deskLabel,
  onDeskLabel,
  onStart,
  starting,
  error,
  configured,
  editing,
  onEdit,
  accessPrompt,
}: {
  hostLang: string;
  onHostLang: (code: string) => void;
  deskLabel: string;
  onDeskLabel: (label: string) => void;
  onStart: () => void;
  starting: boolean;
  error: string | null;
  configured: boolean;
  editing: boolean;
  onEdit: () => void;
  accessPrompt?: ReactNode;
}) {
  const disclosure = useCounterDisclosure();
  const [expanded, setExpanded] = useState(false);
  // Keep the saved choice visible even if it isn't one of the common three.
  const common = ["ko-KR", "en-US", "zh-CN"];
  const visible = [...common, common.includes(hostLang) ? "ja-JP" : hostLang];
  const languages = expanded ? COUNTER_LANGUAGES : COUNTER_LANGUAGES.filter(
    ({ code }) => visible.includes(code),
  );

  if (configured && !editing) {
    const language = findLanguage(hostLang);
    return (
      <div data-surface="launcher" className="min-h-[100dvh] w-full">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-2xl flex-col gap-7 px-5 py-8 sm:py-12">
        <PageHeader
          title="바로 시작할까요?"
          detail="지난번 설정으로 QR을 바로 만들 수 있습니다."
        />

        <section className="rounded-2xl border border-[var(--line)] bg-[var(--bg-raised)] p-5">
          <p className="text-lg font-semibold text-[var(--fg)]">{deskLabel || "1:1 대화 통역"}</p>
          <p className="mt-1 text-sm text-[var(--fg-muted)]">
            {language?.ko ?? hostLang} · {language?.endonym ?? hostLang}
          </p>
          <p className="mt-1 text-sm text-[var(--fg-muted)]">
            대화 내용에 맞춰 통역 맥락을 자동으로 적용합니다.
          </p>
          <button
            type="button"
            onClick={onEdit}
            className="mt-4 min-h-11 rounded-lg border border-[var(--line-strong)] px-4 text-sm text-[var(--fg-muted)]"
          >
            설정 변경
          </button>
        </section>

        {accessPrompt}

        {error && (
          <p className="rounded-md border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] px-3 py-2 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}

        <VoiceReadinessButton lang={hostLang} />

        <button
          type="button"
          onClick={onStart}
          disabled={starting}
          className="min-h-16 rounded-xl border border-[var(--accent)] bg-[var(--accent)] px-5 text-lg font-semibold text-[var(--accent-contrast)] disabled:pointer-events-none disabled:opacity-40"
        >
          {starting ? "준비 중…" : "새 민원 시작"}
        </button>

        <ExpressLink />
        <footer className="mt-auto flex items-center justify-between pt-4 text-xs text-[var(--fg-dim)]">
          <Link href="/" className="hover:text-[var(--fg)]">
            ← 모드 선택
          </Link>
          <span>대화 기록은 세션 동안만 임시 보관됩니다.</span>
        </footer>
      </div>
      </div>
    );
  }

  return (
    <div data-surface="launcher" className="min-h-[100dvh] w-full">
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-2xl flex-col gap-7 px-5 py-8 sm:py-12">
      <PageHeader
        title="창구 대화"
        detail="직원 언어를 고르고 QR 코드를 띄우면, 방문객이 자기 휴대폰으로 들어와 자기 언어를 고릅니다."
      />

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <Label>1 · 직원 언어</Label>
          <button type="button" aria-expanded={expanded} aria-controls="staff-languages"
            className="min-h-11 px-2 text-sm font-semibold text-[var(--accent)]"
            onClick={() => setExpanded(!expanded)}>
            {expanded ? "접기" : "전체 언어 보기"}
          </button>
        </div>
        <div id="staff-languages" className="ruled-grid grid grid-cols-2 sm:grid-cols-4">
          {languages.map((language) => {
            const selected = language.code === hostLang;
            return (
              <button
                key={language.code}
                type="button"
                onClick={() => onHostLang(language.code)}
                aria-pressed={selected}
                className={cn(
                  "min-h-14 min-w-0 px-3 py-2.5 text-left transition-colors",
                  selected
                    ? "bg-[color-mix(in_srgb,var(--accent)_8%,var(--bg-raised))] shadow-[inset_0_0_0_2px_var(--accent)]"
                    : "bg-[var(--bg-raised)] hover:bg-[var(--bg-overlay)]",
                )}
              >
                <span className="block truncate text-[0.9375rem] font-semibold">{language.ko}</span>
                <span className="block truncate text-xs text-[var(--fg-dim)]">
                  {language.endonym}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <Label>2 · 창구 이름 (선택)</Label>
        <input
          value={deskLabel}
          onChange={(event) => onDeskLabel(event.target.value)}
          placeholder="예: 접수 창구 2"
          maxLength={60}
          className="rounded-md border border-[var(--line-strong)] bg-[var(--bg-raised)] px-3.5 py-3 text-base text-[var(--fg)] placeholder:text-[var(--fg-dim)] focus:border-[var(--accent)] focus:outline-none"
        />
        <p className="text-xs text-[var(--fg-dim)]">
          손님 화면에 표시됩니다. 창구가 여러 개일 때 도움이 됩니다.
        </p>
      </section>

      {accessPrompt}

      {error && (
        <p className="rounded-md border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] px-3 py-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}

      {disclosure?.provider ? (
        <div className="rounded-md border border-[var(--line)] bg-[var(--bg-raised)] px-3.5 py-3 text-xs leading-relaxed">
          <p className={disclosure.mayTrain ? "text-[var(--warn)]" : "text-[var(--fg-muted)]"}>
            번역 제공자: {disclosure.provider}
            {disclosure.mayTrain ? " · 무료 등급의 제품 개선 활용 가능" : " · 학습 활용 없음"}
          </p>
          {disclosure.note && (
            <p className="mt-1 text-[var(--fg-dim)]">{disclosure.note}</p>
          )}
        </div>
      ) : disclosure ? (
        <div className="rounded-md border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] px-3.5 py-3 text-xs leading-relaxed">
          <p className="text-[var(--danger)]">
            지금은 새 문장을 번역할 수 없습니다.
          </p>
          <p className="mt-1 text-[var(--fg-dim)]">
            관리자에게 설정을 확인해 달라고 요청해 주세요. 자주 쓰는 문구는 계속
            사용할 수 있습니다.
          </p>
        </div>
      ) : null}

      <VoiceReadinessButton lang={hostLang} />

      <button
        type="button"
        onClick={onStart}
        disabled={starting}
        className="rounded-lg border border-[var(--accent)] bg-[var(--accent)] px-5 py-4 text-lg font-semibold text-[var(--accent-contrast)] disabled:pointer-events-none disabled:opacity-40"
      >
        {starting ? "준비 중…" : "QR 코드 띄우기"}
      </button>

      <ExpressLink />
      <footer className="mt-auto flex items-center justify-between pt-4 text-xs text-[var(--fg-dim)]">
        <Link href="/" className="hover:text-[var(--fg)]">
          ← 모드 선택
        </Link>
        <span>대화 기록은 세션 동안만 임시 보관됩니다.</span>
      </footer>
    </div>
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

function ExpressLink() {
  return (
    <Link href="/#express" className="inline-flex min-h-11 items-center justify-center text-sm font-semibold text-[var(--accent)] underline underline-offset-4">
      QR 없이 한 화면으로 대화하기 · 한마디 특급
    </Link>
  );
}
