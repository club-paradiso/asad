"use client";

/**
 * Counter Mode, visitor side.
 *
 * Opened by scanning a QR code, on a phone belonging to someone who does not
 * read the language of the building they are standing in. Two consequences run
 * through this whole screen:
 *
 *  - The first thing shown is a list of languages written in their own script.
 *    Nothing else can be understood until that choice is made, so nothing else
 *    is shown.
 *  - After that, every control is in the language they chose. Translating the
 *    messages but leaving the buttons in Korean puts the one thing they cannot
 *    ask about — how to work it — out of reach.
 *
 * No install, no account, no app store. A web page is the only thing a stranger
 * at a counter will actually open.
 */
import { CloseIcon } from "@/components/ui/icons";
import { AirmailBand } from "@/components/brand/AirmailBand";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  COUNTER_LANGUAGES,
  PRIORITY_LANGUAGES,
  findLanguage,
  suggestLanguage,
} from "@/counter/languages";
import { formatCode } from "@/counter/codes";
import { Mark } from "@/components/brand/Mark";
import { buildConfirmationText } from "@/counter/risks";
import { stringsFor } from "@/counter/ui-strings";
import type { CounterMessage, SessionView } from "@/counter/types";
import { getMicrophonePermissionState, prefetchSttCredentials } from "@/providers/stt";
import { useCounterSession } from "./useCounterSession";
import { ConversationView } from "./ConversationView";
import { Composer } from "./Composer";
import { CounterEndedScreen } from "./CounterEndedScreen";
import { QuickPhraseBar } from "./QuickPhraseBar";
import { ProviderNotice, useCounterDisclosure } from "./ProviderNotice";
import { sessionEndCopy } from "./session-end-copy";
import { scheduleCounterExit } from "./counter-exit";
import { ConfirmEndButton } from "./ConfirmEndButton";
import { clearGuestResume, useStoredGuestSession, writeGuestResume } from "./resume";
import { useClientValue } from "@/hooks/useClientValue";
import { cn } from "@/lib/cn";

export function CounterGuestScreen({ code }: { code: string }) {
  const [active, setActive] = useState<{ lang: string; token: string } | null>(null);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // A reload — iOS Safari does it to backgrounded tabs on its own — used to
  // strand the visitor: no token, so their own conversation refused them as a
  // second person. The capability is kept for this tab only and adopted here
  // into ordinary state, so the conversation keeps rendering even after the
  // stored copy is cleared; the server still decides whether it is good.
  const stored = useStoredGuestSession(code);
  const [adoptedToken, setAdoptedToken] = useState<string | null>(null);
  /** A capability the server has refused; never offered again. */
  const [rejectedToken, setRejectedToken] = useState<string | null>(null);
  if (!active && stored && stored.token !== adoptedToken && stored.token !== rejectedToken) {
    setAdoptedToken(stored.token);
    setActive({ lang: stored.lang, token: stored.token });
  }
  /**
   * The capability kept while the picker is shown again. "Change language"
   * before the first message is a correction by the SAME visitor, and the
   * server only lets the holder of the existing capability make it; a
   * token-less re-join is refused as a second person.
   */
  const [retainedToken, setRetainedToken] = useState<string | null>(null);
  const lang = active?.lang ?? null;
  const participantToken = active?.token ?? retainedToken;

  // Only poll once a language is chosen: before that there is nothing to show
  // and no reason to announce a visitor who has not arrived.
  const session = useCounterSession(lang ? code : null, participantToken, { role: "guest" });

  // The server refused the capability: the conversation it belonged to has
  // been replaced. Forget it in the same render, and start from the picker.
  if (session.endedBy === "unauthorised" && active && rejectedToken !== active.token) {
    setRejectedToken(active.token);
    setRetainedToken(null);
    setActive(null);
  }
  useEffect(() => {
    if (rejectedToken || session.endedBy === "remote") clearGuestResume(code);
  }, [rejectedToken, session.endedBy, code]);

  const join = useCallback(
    async (chosen: string) => {
      setJoining(true);
      setJoinError(null);
      // This read never opens the microphone. If the visitor explicitly prepared
      // voice input, use that fact to finish STT network preparation before the
      // conversation exposes a mic button. Text-only visitors never pay that wait.
      const microphoneState = getMicrophonePermissionState();
      try {
        const response = await fetch("/api/counter/session", {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            ...(participantToken
              ? { "x-asad-counter-token": participantToken }
              : {}),
          },
          body: JSON.stringify({ code, guestLang: chosen }),
        });
        const data = (await response.json()) as {
          session?: SessionView;
          participantToken?: string;
          error?: string;
        };
        if (!response.ok || !data.session || !data.participantToken) {
          setJoinError(data.error ?? "Could not join this session.");
          return;
        }
        const sttReady = prefetchSttCredentials(chosen, {
          code,
          token: data.participantToken,
        });
        if ((await microphoneState) === "granted") await sttReady;
        writeGuestResume(code, { token: data.participantToken, lang: chosen });
        setRetainedToken(null);
        setActive({ lang: chosen, token: data.participantToken });
      } catch {
        setJoinError("Could not reach the server. Check the connection.");
      } finally {
        setJoining(false);
      }
    },
    [code, participantToken],
  );

  const finish = useCallback(async () => {
    clearGuestResume(code);
    await session.end();
  }, [session, code]);

  if (!lang) {
    return (
      <LanguagePicker code={code} onChoose={join} joining={joining} error={joinError} />
    );
  }

  if (session.ended && session.endedBy !== "unauthorised") {
    return <GuestSessionClosing lang={lang} />;
  }

  const t = stringsFor(lang);
  const endCopy = sessionEndCopy(lang);
  const rtl = findLanguage(lang)?.rtl ?? false;
  const view = session.session;
  // Changing a mis-tapped language is allowed until the visitor has spoken;
  // after that the server treats a new claim as a different person.
  const canChangeLanguage = !session.messages.some((m) => m.from === "guest");

  return (
    <div className="flex h-[100dvh] flex-col bg-[var(--bg)]" dir={rtl ? "rtl" : undefined}>
      <header
        className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-2.5"
        style={{ paddingTop: "calc(0.625rem + var(--safe-top))" }}
      >
        <Mark className="hidden shrink-0 sm:block" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[var(--fg)]">
            {view?.deskLabel || formatCode(code)}
          </p>
          <p className="truncate text-xs text-[var(--fg-dim)]">
            {!session.connected ? t.connecting : findLanguage(lang)?.endonym}
          </p>
        </div>

        <div className="ms-auto flex items-center gap-2">
          {canChangeLanguage && (
            <button
              type="button"
              onClick={() => {
                if (active) {
                  setRetainedToken(active.token);
                  // Not re-adopted from storage while the picker is open; the
                  // record itself stays so a reload still recovers.
                  setAdoptedToken(active.token);
                }
                setActive(null);
              }}
              className="min-h-11 rounded-lg border border-[var(--line-strong)] px-3 text-xs text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              {t.changeLanguage}
            </button>
          )}
          <ConfirmEndButton
            label={endCopy.endAction}
            confirmLabel={endCopy.endConfirm}
            onConfirm={() => void finish()}
            icon={<CloseIcon size="1.1em" />}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] px-3 text-sm font-semibold text-[var(--danger)]"
            armedClassName="border-[var(--danger)] bg-[var(--danger)] text-white"
          />
        </div>
      </header>
      <AirmailBand state={session.connected ? "live" : "error"} />

      {session.error && (
        <p className="bg-[color-mix(in_srgb,var(--danger)_18%,transparent)] px-4 py-2 text-center text-sm text-[var(--danger)]">
          {session.error}
        </p>
      )}

      <main className="min-h-0 flex-1">
        <ConversationView
          messages={session.messages}
          viewerRole="guest"
          viewerLang={lang}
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
          onCorrect={(message, text) =>
            void session.send({ text, source: "text", correctionOf: message.id })
          }
        />
      </main>

      <QuickPhraseBar
        role="guest"
        lang={lang}
        strings={t}
        disabled={session.sending}
        onSend={(id) => void session.send({ text: id, source: "quick-phrase" })}
      />
      <Composer
        lang={lang}
        strings={t}
        busy={session.sending}
        counterCode={code}
        counterToken={participantToken}
        profileId={view?.profileId}
        onSend={(text, source) => session.send({ text, source })}
      />
    </div>
  );
}

/**
 * The visitor's exit.
 *
 * Reached whichever side hung up. The phone closes its tab where the browser
 * allows it, and otherwise replaces the dead consultation URL — `replace`, not
 * `push`, so Back cannot reopen a session the server has already deleted.
 */
function GuestSessionClosing({ lang }: { lang: string }) {
  useEffect(
    () =>
      scheduleCounterExit({
        tryClose: true,
        leave: () =>
          window.location.replace(`/counter/ended?lang=${encodeURIComponent(lang)}`),
      }),
    [lang],
  );

  return <CounterEndedScreen lang={lang} />;
}

function confirmRisks(
  send: ReturnType<typeof useCounterSession>["send"],
  message: CounterMessage,
) {
  const text = buildConfirmationText(message.criticalValues ?? message.risks ?? []);
  if (!text) return;
  return send({ text, source: "confirm" });
}

/**
 * The language list.
 *
 * Every entry is written in its own script and nothing else, because the
 * visitor is scanning for the shape of their own language, not reading a label.
 * The browser's guess is pre-selected but never acted on silently: guessing
 * wrong strands someone in a language they cannot read well enough to fix.
 */
function LanguagePicker({
  code,
  onChoose,
  joining,
  error,
}: {
  code: string;
  onChoose: (lang: string) => void;
  joining: boolean;
  error: string | null;
}) {
  // The browser's guess, read on the client only: `navigator.languages` does
  // not exist on the server, and a guess baked into the HTML would be the same
  // wrong guess for everyone.
  const suggested = useClientValue(
    () =>
      typeof navigator === "undefined"
        ? "en-US"
        : suggestLanguage(navigator.languages),
    "en-US",
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const selected = chosen ?? suggested;
  const disclosure = useCounterDisclosure();

  const ordered = useMemo(() => {
    const priority = new Set<string>(PRIORITY_LANGUAGES);
    const first = COUNTER_LANGUAGES.filter((l) => priority.has(l.code));
    const rest = COUNTER_LANGUAGES.filter((l) => !priority.has(l.code));
    const list = [...first, ...rest];
    return list.sort((a, b) => Number(b.code === suggested) - Number(a.code === suggested));
  }, [suggested]);

  const t = stringsFor(selected);

  return (
    <div data-surface="launcher" className="min-h-[100dvh] w-full">
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 pt-[max(16px,var(--safe-top))]">
      <header className="flex items-center justify-center gap-3 text-center">
        <Mark size={32} title="ASAD" />
        <div>
          <h1 className="text-xl font-semibold text-[var(--fg)]">
            Choose your language
          </h1>
          <p className="mt-1 text-sm text-[var(--fg-muted)]">
            언어를 선택하세요 · 选择语言 · 言語を選択 · Chọn ngôn ngữ
          </p>
        </div>
      </header>

      <div className="gu-panel ruled-grid grid max-h-[46dvh] grid-cols-2 overflow-y-auto">
        {ordered.map((language) => {
          const active = language.code === selected;
          return (
            <button
              key={language.code}
              type="button"
              lang={language.code}
              dir={language.rtl ? "rtl" : undefined}
              onClick={() => setChosen(language.code)}
              aria-pressed={active}
              className={cn(
                "min-h-14 min-w-0 px-3 py-3.5 text-center transition-colors",
                active
                  ? "bg-[color-mix(in_srgb,var(--accent)_8%,var(--bg-raised))] shadow-[inset_0_0_0_2px_var(--accent)]"
                  : "bg-[var(--bg-raised)]",
              )}
            >
              <span className="block truncate text-base font-medium text-[var(--fg)]">
                {language.endonym}
              </span>
            </button>
          );
        })}
      </div>

      {error && (
        <p
          role="alert"
          className="flex items-start justify-center gap-2 rounded-md border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] px-3 py-2 text-center text-sm text-[var(--danger)]"
        >
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className="mt-0.5 size-4 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          >
            <path d="M12 3 22 21H2z" />
            <path d="M12 10v4" strokeLinecap="round" />
            <path d="M12 17.5h.01" strokeLinecap="round" />
          </svg>
          {error}
        </p>
      )}

      <div
        className="bg-[var(--bg)]"
        style={{ paddingBottom: "calc(0.75rem + var(--safe-bottom))" }}
        // Everything below the grid is written in the language the visitor has
        // highlighted, so it takes that language's direction rather than the
        // page's — otherwise a right-to-left hint hangs its punctuation and its
        // warning icon off the wrong end.
        dir={findLanguage(selected)?.rtl ? "rtl" : "ltr"}
      >
        <p className="mb-1 text-center font-semibold" lang={selected}>{findLanguage(selected)?.endonym}</p>
        <p className="mb-2 text-center text-sm text-[var(--fg-dim)]">
          {t.pickLanguageHint}
        </p>
        <ProviderNotice disclosure={disclosure} strings={t} className="mb-2.5" />

        <button
          type="button"
          disabled={joining}
          onClick={() => onChoose(selected)}
          className="gu-action w-full rounded-lg border border-[var(--accent)] bg-[var(--accent)] px-5 py-4 text-lg font-semibold text-[var(--accent-contrast)] disabled:pointer-events-none disabled:opacity-40"
        >
          {joining ? t.connecting : t.start}
        </button>
        <p className="brand-caption mt-2 text-center">{formatCode(code)}</p>
      </div>
    </div>
    </div>
  );
}
