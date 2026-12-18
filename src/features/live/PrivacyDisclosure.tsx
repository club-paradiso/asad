"use client";

/**
 * One-time free-tier privacy disclosure.
 *
 * Live interpretation and Prep are separate disclosure surfaces. A live
 * transcript is already sensitive, but Prep may send an entire outline or
 * script. Acknowledging one therefore must not silently count as acknowledging
 * the other.
 */
import { useCallback, useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/primitives";
import { useCapability } from "@/hooks/useCapability";

export type PrivacyDisclosureContext = "live" | "prep";
export type PrivacyDisclosureChoice = "cloud" | "local-only";

const ACK_KEYS: Record<PrivacyDisclosureContext, string> = {
  // v2 adds microphone-audio/STT disclosure. A browser that accepted the old
  // transcript-only notice has not yet accepted that materially broader use.
  live: "tong-yuck:free-tier-privacy-ack-v2",
  prep: "tong-yuck:prep-free-tier-privacy-ack",
};

export interface DisclosureProvider {
  label: string;
  note: string;
}

export function privacyAcknowledgementKey(context: PrivacyDisclosureContext): string {
  return ACK_KEYS[context];
}

/**
 * Only choosing the cloud path is consent for later cloud use. Selecting the
 * local-only alternative proves the opposite and must never be persisted as a
 * cloud permission.
 */
export function privacyChoicePersistsCloudAcceptance(
  choice: PrivacyDisclosureChoice,
): boolean {
  return choice === "cloud";
}

/** Whether this browser has already accepted this workflow's cloud disclosure. */
export function hasAcknowledged(context: PrivacyDisclosureContext = "live"): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(ACK_KEYS[context]) === "1";
  } catch {
    // Private mode: show it rather than assume consent.
    return false;
  }
}

const prepCopy = {
    label: "Before using AI preparation",
    title: "This brief may send your prep material to a free AI service",
    intro:
      "With the current configuration, the speaker, title, notes and outline you entered may be sent to:",
    sensitivity:
      "Prep material can contain names, testimonies, pastoral notes or an unpublished sermon manuscript. If you do not want that material sent to an AI provider, build the local-only brief instead.",
    accept: "I understand — build brief",
    localOnly: "Build local-only brief",
    detailsDoc: "docs/prep-privacy.md",
};

export function PrivacyDisclosure({
  providers,
  onAccept,
  onUseLocalOnly,
  context = "live",
  onCancel,
}: {
  providers: DisclosureProvider[];
  onAccept: () => void;
  onUseLocalOnly: () => void;
  context?: PrivacyDisclosureContext;
  onCancel?: () => void;
}) {
  // Derived, not stored: whether the disclosure is due is a function of the
  // configured providers and what this browser has already accepted. Setting
  // it in an effect would cost an extra render on every session start.
  const acknowledged = useCapability(() => hasAcknowledged(context), true);
  const [dismissed, setDismissed] = useState(false);
  const visible = providers.length > 0 && !acknowledged && !dismissed;
  const copy = prepCopy;

  const acknowledge = useCallback(() => {
    try {
      window.localStorage.setItem(ACK_KEYS[context], "1");
    } catch {
      // Nothing to do; the disclosure simply shows again next time.
    }
    setDismissed(true);
  }, [context]);

  const choose = (choice: PrivacyDisclosureChoice) => {
    if (privacyChoicePersistsCloudAcceptance(choice)) acknowledge();
    else setDismissed(true);

    if (choice === "cloud") onAccept();
    else onUseLocalOnly();
  };

  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = modal.current;
    if (!visible || !element) return;
    if (element.showModal) element.showModal();
    else element.setAttribute("open", "");
    return () => element.close?.();
  }, [visible]);

  if (!visible) return null;
  if (context === "live") {
    return (
      <dialog ref={modal} onCancel={onCancel} aria-labelledby="live-privacy-title"
        className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg bg-white p-5 text-[var(--fg)] backdrop:bg-black/60">
        <h2 id="live-privacy-title" className="text-xl font-bold">마이크를 켜기 전에</h2>
        <p className="mt-3 text-sm leading-relaxed">
          음성이나 발언 내용이 외부 서비스로 전송될 수 있어요. 민감한 내용은 말하지 마세요.
        </p>
        <ul className="my-4 grid gap-3 text-sm leading-relaxed">
          {providers.map((provider) => (
            <li key={provider.label}>
              {provider.label === "Browser speech-recognition service" ? (
                <p>브라우저가 음성을 인식하기 위해 마이크 소리를 브라우저 제공사로 보낼 수 있어요.</p>
              ) : (
                <><strong>{provider.label}</strong>
                <p>{provider.label === "Cloud interpretation provider"
                  ? "제공자 정보를 불러오지 못했어요. 전송 대상을 확인할 수 없습니다."
                  : provider.label === "Deepgram speech recognition" || provider.label === "OpenAI speech recognition"
                    ? "음성을 글로 바꾸기 위해 마이크 소리를 실시간 전송해요."
                    : "무료 서비스가 발언 내용과 번역을 제품 개선에 사용할 수 있어요."}</p>
                <p lang="en" className="mt-1 text-xs text-[var(--fg-muted)]">{provider.note}</p></>
              )}
            </li>
          ))}
        </ul>
        <p className="mb-4 text-sm text-[var(--fg-muted)]">동의하면 이 브라우저에 선택을 기억해요.</p>
        <div className="grid gap-2">
          <Button tone="primary" onClick={() => choose("cloud")}>동의하고 통역 시작</Button>
          <Button onClick={() => choose("local-only")}>전송 없이 데모로 전환</Button>
          <button type="button" onClick={onCancel} className="min-h-11 text-sm">설정으로 돌아가기</button>
        </div>
      </dialog>
    );
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-disclosure-title"
    >
      <div className="scroll-y max-h-full w-full max-w-lg rounded-lg border border-[var(--line-strong)] bg-[var(--bg-raised)] p-5">
        <h2 id="privacy-disclosure-title" className="text-lg font-semibold">
          {copy.title}
        </h2>

        <p className="mt-3 text-sm leading-relaxed text-[var(--fg-muted)]">
          Free tiers are not free of consequences. {copy.intro}
        </p>

        <ul className="mt-3 space-y-2.5">
          {providers.map((provider) => (
            <li
              key={provider.label}
              className="rounded-md border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[color-mix(in_srgb,var(--warn)_7%,transparent)] px-3 py-2.5"
            >
              <p className="text-sm font-medium text-[var(--warn)]">{provider.label}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--fg-muted)]">
                {provider.note}
              </p>
            </li>
          ))}
        </ul>

        <p className="mt-3 text-sm leading-relaxed text-[var(--fg-muted)]">
          {copy.sensitivity}
        </p>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Button tone="primary" className="flex-1" onClick={() => choose("cloud")}>
            {copy.accept}
          </Button>
          <Button className="flex-1" onClick={() => choose("local-only")}>
            {copy.localOnly}
          </Button>
        </div>

        <p className="mt-3 text-xs text-[var(--fg-dim)]">
          Cloud acceptance is remembered once per browser for this workflow. Choosing local-only is not stored as cloud consent. Full details in {copy.detailsDoc}.
        </p>
      </div>
    </div>
  );
}
