import { useEffect, useId, useRef, useState } from "react";
import { MessageCircle, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { intelligenceApi } from "../../api/intelligence.js";
import { useI18n } from "../../components/I18nProvider.jsx";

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
  documentId = "",
  page = 1,
  messages = [],
  onMessagesChange,
  onShowIdea = null,
  onClose,
  onMotionPhase,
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
    ? (isAr ? ["اشرح خطتي اليوم", "أنهيت مبكرًا، اسحب المهمة التالية", "أجّل مهمتي إلى الغد"] : ["Explain today's plan", "I finished early — pull next task", "Defer my next task to tomorrow"])
    : STARTER_PROMPTS[isAr ? "ar" : "en"];

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const headingId = useId();
  const inputRef = useRef(null);
  const threadRef = useRef(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const node = threadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages.length, sending]);

  useEffect(() => {
    onMotionPhase?.(sending ? "thinking" : messages.length ? "speaking" : "idle");
  }, [sending, messages.length, onMotionPhase]);

  async function sendText(rawText) {
    const clean = String(rawText || "").trim();
    if (!clean || sending || disabledReason) return;
    const reqId = ++requestIdRef.current;
    const history = messages.slice(-4).map((item) => ({
      role: item.role,
      text: item.text,
    }));
    const userMsg = {
      id: `u-${Date.now()}-${reqId}`,
      role: "user",
      text: clean,
    };
    onMessagesChange((current) => [...current, userMsg]);
    setDraft("");
    setError("");
    setSending(true);
    try {
      const res = planContext ? await sendPlanMessage(clean) : await intelligenceApi.starmoMessage(clean, {
        document_id: documentId || undefined,
        page: Number.isInteger(page) && page > 0 ? page : undefined,
        companion: companionKey,
        language: isAr ? "ar" : "en",
        history,
        surface: "sheet_chat",
      });
      if (reqId !== requestIdRef.current) return;
      const replyText =
        res?.reply
        || (isAr ? res?.reply_ar || res?.reply_en : res?.reply_en || res?.reply_ar)
        || (isAr ? "لم أتمكن من توليد رد الآن، حاول مرة أخرى." : "Could not generate a reply right now. Please try again.");
      onMessagesChange((current) => [
        ...current,
        {
          id: `a-${Date.now()}-${reqId}`,
          role: "assistant",
          text: replyText,
          isAi: Boolean(res?.is_ai_generated),
          source: res?.source || "",
          ...(planContext ? { planAction: res?.planAction } : {}),
        },
      ]);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      if (err?.status === 403) {
        setError(
          isAr
            ? "دردشة الذكاء الاصطناعي متاحة مع اشتراكك المفعّل."
            : "AI chat requires an active subscription."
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
      if (reqId === requestIdRef.current) setSending(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    void sendText(draft);
  }

  function handleKeyDown(event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendText(draft);
    }
  }

  return (
    <section
      className="study-companion-panel study-companion-chat"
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

      {(!embedded || messages.length > 0) && <div className="study-companion-mode-tabs" role={embedded ? "group" : "tablist"} aria-label={t("studyCompanion.name")}>
        {onShowIdea && (
          <button
            type="button"
            role="tab"
            aria-selected="false"
            onClick={onShowIdea}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>{isAr ? "بطاقة الصفحة" : "Page Card"}</span>
          </button>
        )}
        {!embedded && <button
          type="button"
          role="tab"
          aria-selected="true"
          className="is-active"
        >
          <MessageCircle size={14} aria-hidden="true" />
          <span>{isAr ? `دردشة ${companionName}` : `${companionName} AI Chat`}</span>
        </button>}
        {messages.length > 0 && (
          <button
            type="button"
            className="study-companion-chat-clear"
            onClick={() => {
              requestIdRef.current += 1;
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
        {messages.length === 0 ? (
          <div className="study-companion-chat-empty">
            <p dir="auto">
              {planContext ? (isAr ? "اسألني عن خطة اليوم، أو المهام القادمة، أو تعديل وقت دراستك." : "Ask me about today’s plan, upcoming tasks, or changing your study time.") : isAr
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
          messages.map((msg) => (
            <article
              key={msg.id}
              className={`study-companion-chat-msg is-${msg.role}`}
              dir="auto"
            >
              <div className="study-companion-chat-msg-body">{msg.text}</div>
              {msg.role === "assistant" && (
                <span className="study-companion-chat-msg-meta">
                  {msg.isAi
                    ? `${companionName} · AI`
                    : `${companionName} · ${planContext ? (isAr ? "الخطة الدراسية" : "Study plan") : (isAr ? "مرشد الشيت" : "Sheet guide")}`}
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
            planContext ? (isAr ? `تحدث مع ${companionName} عن خطتك...` : `Talk to ${companionName} about your plan...`) : isAr
              ? `اسأل ${companionName} عن الشيت...`
              : `Ask ${companionName} about this sheet...`
          }
          aria-label={
            isAr
              ? `اكتب سؤالك لـ ${companionName}`
              : `Type your question for ${companionName}`
          }
          disabled={sending || Boolean(disabledReason)}
          maxLength={600}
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
