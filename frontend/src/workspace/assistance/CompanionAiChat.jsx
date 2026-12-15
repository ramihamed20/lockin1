import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { RotateCcw, Send, Sparkles, X } from "lucide-react";
import { intelligenceApi } from "../../api/intelligence.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { expressionDuration } from "../../lib/companionExpression.js";

const STARTER_PROMPTS = {
  ar: [
    "اشرح هذه الصفحة ببساطة",
    "لخّص أهم النقاط للامتحان",
    "اختبرني بسؤال سريع من هذه الصفحة",
  ],
  en: [
    "Explain this page simply",
    "Summarize key exam points",
    "Quiz me quickly on this page",
  ],
};

/**
 * Sheet-scoped AI chat powered by Starmo / Starsea via the Unified AI Gateway.
 * Never owns PDF navigation, zoom, or annotation state.
 */
export function CompanionAiChat({
  character = "boy",
  avatar = "",
  readerSource = null,
  page = 1,
  messages = [],
  onMessagesChange,
  onClose,
  onMotionPhase = null,
  planContext = false,
  sendPlanMessage = null,
  renderMessageActions = null,
  disabledReason = "",
  embedded = false,
  guidance = null,
}) {
  const { t, locale } = useI18n();
  const isAr = locale === "ar";
  const companionKey = character === "girl" ? "starsea" : "starmo";
  const companionName = t(character === "girl" ? "studyCompanion.girl" : "studyCompanion.boy");
  const prompts = planContext
    ? (isAr ? ["اشرح خطتي اليوم", "ما أولوياتي قبل الامتحان؟", "كيف تؤثر أيام الراحة على خطتي؟"] : ["Explain today's plan", "What should I prioritize before my exam?", "How do rest days affect my plan?"])
    : STARTER_PROMPTS[isAr ? "ar" : "en"];

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [pendingMessage, setPendingMessage] = useState(null);
  const headingId = useId();
  const inputRef = useRef(null);
  const threadRef = useRef(null);
  const requestIdRef = useRef(0);
  const readerRequestRef = useRef(null);
  const readerScope = readerSource
    ? JSON.stringify([readerSource.documentId, readerSource.versionId, readerSource.fileId, readerSource.edition, readerSource.view, page, companionKey])
    : "";
  const visibleMessages = pendingMessage ? [...messages, pendingMessage] : messages;

  useLayoutEffect(() => {
    if (!readerScope && !planContext) return undefined;
    setPendingMessage(null);
    setSending(false);
    setError("");
    return () => {
      readerRequestRef.current?.abort();
      readerRequestRef.current = null;
      requestIdRef.current += 1;
    };
  }, [readerScope, planContext]);

  useEffect(() => {
    if (!embedded && window.matchMedia("(pointer: fine)").matches) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [embedded]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight + 2, 120) + "px";
  }, [draft]);
  useEffect(() => {
    const node = threadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [visibleMessages.length, sending]);

  const reply = messages.at(-1);
  useEffect(() => {
    if (!onMotionPhase) return undefined;
    const speaking = reply?.role === "assistant" && (planContext || reply.page === page);
    onMotionPhase(sending ? "thinking" : speaking ? "speaking" : "idle");
    if (sending || !speaking) return undefined;
    const timer = window.setTimeout(() => onMotionPhase("idle"), expressionDuration("speaking"));
    return () => window.clearTimeout(timer);
  }, [sending, reply, page, planContext, onMotionPhase]);

  async function sendText(rawText) {
    const clean = String(rawText || "").trim();
    if (!clean || sending || disabledReason || readerRequestRef.current) return;
    const reqId = ++requestIdRef.current;
    const controller = new AbortController();
    readerRequestRef.current = controller;
    const userMsg = {
      id: `u-${Date.now()}-${reqId}`,
      role: "user",
      text: clean,
      ...(readerSource ? { page } : {}),
    };
    if (planContext) onMessagesChange((current) => [...current, userMsg]);
    else setPendingMessage(userMsg);
    setDraft("");
    setError("");
    setSending(true);
    try {
      const res = planContext ? await sendPlanMessage(clean, {
        threadToken: messages.at(-1)?.planAction?.thread_token,
        signal: controller.signal,
      }) : await intelligenceApi.starmoMessage(clean, {
        document_id: readerSource.documentId,
        version_id: readerSource.versionId,
        file_id: readerSource.fileId,
        edition: readerSource.edition,
        view: readerSource.view,
        page,
        companion: companionKey,
        language: isAr ? "ar" : "en",
        thread_token: messages.at(-1)?.threadToken,
        surface: "sheet_chat",
        signal: controller.signal,
      });
      if (reqId !== requestIdRef.current) return;
      if (!planContext && (res?.status !== "answered" || !res?.is_ai_generated)) {
        setError(res?.reply || (isAr ? "الدردشة غير متاحة الآن. حاول مرة أخرى." : "AI chat is unavailable. Please try again."));
        setDraft((current) => current || clean);
        return;
      }
      const replyText =
        res?.reply
        || (isAr ? res?.reply_ar || res?.reply_en : res?.reply_en || res?.reply_ar)
        || (isAr ? "لم أتمكن من توليد رد الآن، حاول مرة أخرى." : "Could not generate a reply right now. Please try again.");
      onMessagesChange((current) => [
        ...current,
        ...(planContext ? [] : [userMsg]),
        {
          id: `a-${Date.now()}-${reqId}`,
          role: "assistant",
          text: replyText,
          isAi: Boolean(res?.is_ai_generated),
          source: res?.source || "",
          ...(readerSource ? { page, threadToken: res?.thread_token } : {}),
          ...(planContext ? { planAction: res?.planAction } : {}),
        },
      ]);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      if (!planContext) setDraft((current) => current || clean);
      if (!planContext && err?.status === 404) {
        setError(isAr ? "الملف غير متاح أو تغيّر. أعد فتح الشيت وحاول مرة أخرى." : "This PDF changed or is unavailable. Reopen the sheet and try again.");
      } else if (err?.status === 403) {
        setError(
          isAr
            ? "تحقق من اشتراكك وصلاحية الوصول إلى الشيت."
            : "Check your subscription and access to this sheet."
        );
      } else {
        setError(
          err?.message
            || (isAr
              ? "تعذّر الاتصال بـ AI الآن. تحقق من اتصالك وحاول مجدداً."
              : "Could not reach AI right now. Check your connection and try again.")
        );
      }
    } finally {
      if (reqId === requestIdRef.current) {
        readerRequestRef.current = null;
        setPendingMessage(null);
        setSending(false);
      }
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    void sendText(draft);
  }

  function handleKeyDown(event) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
      event.preventDefault();
      void sendText(draft);
    }
  }

  return (
    <section
      className={`study-companion-panel study-companion-chat${embedded ? "" : " is-reader-chat"}`}
      role={embedded ? "region" : "dialog"}
      aria-modal={embedded ? undefined : false}
      aria-labelledby={embedded ? undefined : headingId}
      aria-label={embedded ? companionName : undefined}
      data-testid="study-companion-ai-chat"
    >
      {!embedded && <header>
        <span id={headingId} className="study-companion-chat-title">
          {avatar && <img src={avatar} alt="" className="study-companion-chat-avatar" />}
          <strong>{companionName}</strong>
          <span className="study-companion-chat-pill">
            <Sparkles size={12} aria-hidden="true" />
            AI
          </span>
          {Number.isInteger(page) && page > 0 && (
            <span className="study-companion-chat-page">
              {isAr ? `ص ${page}` : `p.${page}`}
            </span>
          )}
        </span>
        <button type="button" onClick={onClose} aria-label={t("studyCompanion.close")}>
          <X size={18} />
        </button>
      </header>}

      {messages.length > 0 && <div className="study-companion-mode-tabs study-companion-chat-tools" role="group">
        {(
          <button
            type="button"
            className="study-companion-chat-clear"
            onClick={() => {
              requestIdRef.current += 1;
              readerRequestRef.current?.abort();
              readerRequestRef.current = null;
              setPendingMessage(null);
              setSending(false);
              setError("");
              onMessagesChange([]);
            }}
            aria-label={isAr ? "بدء محادثة جديدة" : "New chat"}
            title={isAr ? "محادثة جديدة" : "New chat"}
          >
            <RotateCcw size={14} aria-hidden="true" />
          </button>
        )}
      </div>}

      <div className="study-companion-chat-messages" ref={threadRef} role="log" aria-live="polite">
        {visibleMessages.length === 0 ? (
          <div className="study-companion-chat-empty">
            <p dir="auto">
              {planContext ? (isAr ? "اسألني عن خطة اليوم، أو المهام القادمة، أو أيام الراحة." : "Ask me about today’s plan, upcoming tasks, or rest days.") : isAr
                ? `اسأل ${companionName} عن أي مفهوم في هذا الشيت (صفحة ${page}) وسأشرحه لك ببساطة.`
                : `Ask ${companionName} anything about this sheet (page ${page}) for a quick study explanation.`}
            </p>
            <div className="study-companion-chat-prompts">
              {prompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={sending || Boolean(disabledReason)}
                  onClick={() => void sendText(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          visibleMessages.map((msg) => (
            <article
              key={msg.id}
              className={`study-companion-chat-msg is-${msg.role}`}
              dir="auto"
            >
              <div className="study-companion-chat-msg-body">{msg.text}</div>
              {msg.role === "assistant" && (
                <span className="study-companion-chat-msg-meta">
                  {msg.isAi
                    ? `${companionName} · AI${msg.page ? ` · ${isAr ? "صفحة" : "Page"} ${msg.page}` : ""}`
                    : `${companionName} · ${isAr ? "الخطة الدراسية" : "Study plan"}`}
                </span>
              )}
              {renderMessageActions?.(msg)}
            </article>
          ))
        )}
        {guidance}
        {sending && (
          <div className="study-companion-chat-msg is-assistant is-typing" role="status">
            <span>{isAr ? `${companionName} يفكّر...` : `${companionName} is thinking...`}</span>
          </div>
        )}
      </div>

      {error && (
        <p className="study-companion-chat-error" role="alert" dir="auto">
          {error}
        </p>
      )}

      {disabledReason && <p className="study-companion-chat-error" role="status">{disabledReason}</p>}
      <form className="study-companion-chat-form" onSubmit={handleSubmit}>
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            planContext ? (isAr ? "اكتب سؤالك عن خطتك…" : `Talk to ${companionName} about your plan...`) : isAr
              ? "اكتب سؤالك عن الشيت…"
              : `Ask ${companionName} about this sheet...`
          }
          aria-label={
            isAr
              ? `اكتب سؤالك لـ ${companionName}`
              : `Type your question for ${companionName}`
          }
          disabled={sending || Boolean(disabledReason)}
          maxLength={planContext ? 600 : 1600}
          dir="auto"
        />
        <button
          type="submit"
          className="btn btn-primary study-companion-chat-send"
          disabled={sending || Boolean(disabledReason) || !draft.trim()}
          aria-label={isAr ? "إرسال" : "Send"}
        >
          <Send size={16} aria-hidden="true" />
        </button>
      </form>
    </section>
  );
}
