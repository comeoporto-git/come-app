"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { sendEnquiry, type EnquiryState } from "@/app/[lang]/enquire/actions";
import type { Dictionary } from "@/content/dictionary";
import type { Locale } from "@/lib/i18n";
import { site } from "@/content/site";

type Msg = { role: "user" | "assistant"; content: string };
type Props = {
  locale: Locale;
  dict: Dictionary["enquire"];
  options: { slug: string; name: string }[];
  conciergeOn: boolean;
};

const MAX_TURNS = 16;
const noop = () => () => {};

export function Enquire({ locale, dict, options, conciergeOn }: Props) {
  const [transcript, setTranscript] = useState("");
  return (
    <>
      {conciergeOn && (
        <div className="split" style={{ alignItems: "start", marginBottom: "clamp(80px, 10vw, 140px)" }}>
          <div className="stack" data-reveal="">
            <span className="eyebrow">{dict.concierge.eyebrow}</span>
            <h2 className="h2">{dict.concierge.title}</h2>
            <p className="body muted">{dict.concierge.text}</p>
          </div>
          <Concierge locale={locale} dict={dict.concierge} onUse={setTranscript} used={!!transcript} />
        </div>
      )}
      <EnquiryForm
        locale={locale}
        dict={dict.form}
        options={options}
        transcript={transcript}
        clearTranscript={() => setTranscript("")}
      />
    </>
  );
}

function Concierge({
  locale,
  dict,
  onUse,
  used,
}: {
  locale: Locale;
  dict: Dictionary["enquire"]["concierge"];
  onUse: (t: string) => void;
  used: boolean;
}) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  const limitReached = messages.length >= MAX_TURNS - 1;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim().slice(0, 1200);
    if (!text || busy || limitReached) return;
    const next: Msg[] = [...messages, { role: "user", content: text }];
    setMessages(next);
    setInput("");
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/concierge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ locale, messages: next }),
      });
      if (!res.ok || !res.body) {
        setNotice(res.status === 429 ? dict.limit : dict.error);
        setMessages(messages);
        setInput(text);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let reply = "";
      setMessages([...next, { role: "assistant", content: "" }]);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        reply += decoder.decode(value, { stream: true });
        setMessages([...next, { role: "assistant", content: reply }]);
      }
      if (!reply.trim()) {
        setMessages(messages);
        setInput(text);
        setNotice(dict.error);
      }
    } catch {
      setMessages(messages);
      setInput(text);
      setNotice(dict.error);
    } finally {
      setBusy(false);
    }
  }

  function use() {
    const t = messages
      .map((m) => `${m.role === "user" ? dict.you : dict.come}: ${m.content.trim()}`)
      .join("\n\n");
    onUse(t);
    document.getElementById("enquiry")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="concierge" data-reveal="">
      <div className="concierge-head">
        <span className="caption">{dict.note}</span>
        {messages.some((m) => m.role === "assistant" && m.content) && (
          <button type="button" className="arrow" onClick={use} disabled={used}>
            {used ? dict.used : dict.use}
          </button>
        )}
      </div>
      <div className="log" ref={logRef} aria-live="polite">
        <div className="msg come">
          <span className="who">{dict.come}</span>
          <p className="text">{dict.starter}</p>
        </div>
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role === "user" ? "user" : "come"}`}>
            <span className="who">{m.role === "user" ? dict.you : dict.come}</span>
            {m.content ? (
              <p className="text">{m.content}</p>
            ) : (
              <p className="text muted">
                <span className="dots">{dict.thinking.replace(/[.…]+$/, "")}</span>
              </p>
            )}
          </div>
        ))}
        {busy && messages.at(-1)?.role === "user" && (
          <div className="msg come">
            <span className="who">{dict.come}</span>
            <p className="text muted">
              <span className="dots">{dict.thinking.replace(/[.…]+$/, "")}</span>
            </p>
          </div>
        )}
        {(notice || limitReached) && <p className="caption" role="status">{notice ?? dict.limit}</p>}
      </div>
      <form onSubmit={send}>
        <label htmlFor="concierge-input" className="sr-only">
          {dict.placeholder}
        </label>
        <input
          id="concierge-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={dict.placeholder}
          maxLength={1200}
          autoComplete="off"
          disabled={limitReached}
        />
        <button type="submit" disabled={busy || !input.trim() || limitReached}>
          {dict.send}
        </button>
      </form>
    </div>
  );
}

function EnquiryForm({
  locale,
  dict,
  options,
  transcript,
  clearTranscript,
}: {
  locale: Locale;
  dict: Dictionary["enquire"]["form"];
  options: { slug: string; name: string }[];
  transcript: string;
  clearTranscript: () => void;
}) {
  const [state, action, pending] = useActionState<EnquiryState, FormData>(sendEnquiry, { status: "idle" });
  // Set at the visitor's first touch of the form; the server rejects instant submissions.
  const [started, setStarted] = useState("");
  const markStarted = () => {
    if (!started) setStarted(String(Date.now()));
  };
  const search = useSyncExternalStore(noop, () => window.location.search, () => "");
  const q = new URLSearchParams(search).get("experience") ?? "";
  const preset = options.some((o) => o.slug === q) ? q : "";
  const statusRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state.status !== "idle" && state.status !== "sent") statusRef.current?.focus();
  }, [state]);

  if (state.status === "sent") {
    return (
      <div className="form-done" id="enquiry" role="status" tabIndex={-1}>
        {dict.sent}
      </div>
    );
  }

  const bad = (k: keyof NonNullable<EnquiryState["fields"]>) => (state.status === "invalid" && state.fields?.[k] ? true : undefined);
  const v = state.values ?? {};
  const mail = (
    <a className="link" href={`mailto:${site.email}`}>
      {site.email}
    </a>
  );

  return (
    <form action={action} className="form" id="enquiry" onFocusCapture={markStarted} onPointerDownCapture={markStarted}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="started" value={started} />
      <input type="hidden" name="conversation" value={transcript} />
      <div className="hp" aria-hidden="true">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>

      <div className="field" data-invalid={bad("name")}>
        <label htmlFor="f-name">{dict.name}</label>
        <input id="f-name" name="name" defaultValue={v.name} required minLength={2} maxLength={120} autoComplete="name" aria-invalid={bad("name")} />
      </div>
      <div className="field" data-invalid={bad("email")}>
        <label htmlFor="f-email">{dict.email}</label>
        <input id="f-email" name="email" defaultValue={v.email} type="email" required maxLength={200} autoComplete="email" aria-invalid={bad("email")} />
      </div>
      <div className="field" data-invalid={bad("phone")}>
        <label htmlFor="f-phone">{dict.phone}</label>
        <input id="f-phone" name="phone" defaultValue={v.phone} type="tel" maxLength={40} autoComplete="tel" aria-invalid={bad("phone")} />
      </div>
      <div className="field">
        <label htmlFor="f-exp">{dict.experience}</label>
        <select id="f-exp" name="experience" key={`${preset}-${v.experience ?? ""}`} defaultValue={v.experience ?? preset}>
          <option value="">{dict.experienceAny}</option>
          {options.map((o) => (
            <option key={o.slug} value={o.slug}>
              {o.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field" data-invalid={bad("date")}>
        <label htmlFor="f-date">{dict.date}</label>
        <input id="f-date" name="date" defaultValue={v.date} maxLength={120} placeholder={dict.datePlaceholder} />
      </div>
      <div className="field" data-invalid={bad("guests")}>
        <label htmlFor="f-guests">{dict.guests}</label>
        <input id="f-guests" name="guests" defaultValue={v.guests} inputMode="numeric" maxLength={20} />
      </div>
      <div className="field full" data-invalid={bad("message")}>
        <label htmlFor="f-msg">{dict.message}</label>
        <textarea id="f-msg" name="message" defaultValue={v.message} maxLength={4000} rows={5} placeholder={dict.messagePlaceholder} />
      </div>

      {transcript && (
        <p className="form-status small muted">
          {dict.conversationAttached}{" "}
          <button type="button" className="link" style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }} onClick={clearTranscript}>
            {dict.removeConversation}
          </button>
        </p>
      )}

      <label className="check" data-invalid={bad("consent")}>
        <input type="checkbox" name="consent" required aria-invalid={bad("consent")} />
        <span>
          {dict.consent.replace(dict.privacy, "").trim().replace(/[.,]$/, "")}{" "}
          <Link className="link" href={`/${locale}/privacy`}>
            {dict.privacy}
          </Link>
          .
        </span>
      </label>

      <p className="form-status" role="status" tabIndex={-1} ref={statusRef} data-tone={state.status === "idle" ? undefined : "error"}>
        {state.status === "invalid" && dict.invalid}
        {state.status === "error" && (
          <>
            {dict.error} {mail}.
          </>
        )}
        {state.status === "limited" && (
          <>
            {dict.tooMany} {mail}.
          </>
        )}
        {state.status === "unavailable" && (
          <>
            {dict.unavailable} {mail}.
          </>
        )}
      </p>

      <div style={{ gridColumn: "1 / -1" }}>
        <button type="submit" className="button" disabled={pending}>
          {pending ? dict.sending : dict.submit}
        </button>
      </div>
    </form>
  );
}
