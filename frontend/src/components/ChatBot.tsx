import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { errorMessage, post } from "../api";
import "./chat-drawer.css";

type Turn = { role: "user" | "assistant"; content: string };
type SavedChat = { id: string; title: string; turns: Turn[]; updatedAt: number };

const STORAGE_KEY = "ai-chats:clarivox";
const LEGACY_KEY = "ai-chat:clarivox";
const ASK_PREFIX = "[Quick answer] Keep the answer short and clear. ";

function newChat(): SavedChat {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, title: "New chat", turns: [], updatedAt: Date.now() };
}

function loadChats(): SavedChat[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((chat) => chat && typeof chat.id === "string" && Array.isArray(chat.turns));
    }
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) return [{ ...newChat(), title: "Previous chat", turns: JSON.parse(legacy) as Turn[] }];
  } catch {
    // storage can be blocked; use a temporary in-memory chat instead
  }
  return [newChat()];
}

function saveChats(chats: SavedChat[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(chats));
  } catch {
    // storage blocked: the chat still works, it just won't be remembered on this screen
  }
}

export default function ChatBot({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const [chats, setChats] = useState<SavedChat[]>(() => loadChats());
  const [activeId, setActiveId] = useState(() => chats[0]?.id ?? "");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const activeChat = chats.find((chat) => chat.id === activeId) ?? chats[0];
  const turns = activeChat?.turns ?? [];

  // Keep the Clarivox AI conversation on this device between visits.
  useEffect(() => {
    saveChats(chats);
  }, [chats]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, open]);

  function updateActive(turnsForChat: Turn[]) {
    if (!activeChat) return;
    const title = activeChat.title === "New chat" && turnsForChat[0]?.role === "user"
      ? turnsForChat[0].content.slice(0, 34) || "New chat"
      : activeChat.title;
    setChats((all) => all.map((chat) => chat.id === activeChat.id ? { ...chat, title, turns: turnsForChat, updatedAt: Date.now() } : chat));
  }

  function createChat() {
    const chat = newChat();
    setChats((all) => [chat, ...all]);
    setActiveId(chat.id);
    setError("");
  }

  function deleteChat(id: string) {
    if (busy) return;
    setChats((all) => {
      const remaining = all.filter((chat) => chat.id !== id);
      const next = remaining.length ? remaining : [newChat()];
      if (id === activeId) setActiveId(next[0].id);
      return next;
    });
    setError("");
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;

    const updated: Turn[] = [...turns, { role: "user", content: text }];

    updateActive(updated);
    setInput("");
    setBusy(true);
    setError("");
    try {
      const res = await post<{ reply: string }>("/api/chat", { message: ASK_PREFIX + text });
      updateActive([...updated, { role: "assistant", content: res.reply }]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {open && (
        <aside className="chat-drawer" aria-label="AI assistant">
          <div className="row row-between">
            <div className="row" style={{ gap: 9, minWidth: 0 }}>
              <img src="/clarivox-logo.png" alt="Clarivox" width={30} height={30} style={{ borderRadius: 8, objectFit: "cover", flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}><div className="h" style={{ fontSize: 18 }}>Clarivox AI</div><div className="muted" style={{ fontSize: 11 }}>Your interview assistant</div></div>
            </div>
            <div className="row" style={{ flexShrink: 0 }}>
              <button className="btn btn-small btn-primary" onClick={createChat} disabled={busy}>New chat</button>
              <button className="btn btn-small" onClick={onToggle}>Close</button>
            </div>
          </div>

          <div className="chat-history" aria-label="Saved chats">
            {chats.map((chat) => (
              <div key={chat.id} className={`chat-history-item ${chat.id === activeChat?.id ? "on" : ""}`}>
                <button className="chat-history-title" onClick={() => !busy && setActiveId(chat.id)} disabled={busy}>{chat.title}</button>
                <button className="chat-history-delete" onClick={() => deleteChat(chat.id)} disabled={busy} aria-label={`Delete ${chat.title}`}>×</button>
              </div>
            ))}
          </div>

          <div className="chat-list" ref={listRef}>
            {turns.length === 0 && (
              <div className="muted" style={{ fontSize: 13 }}>
                Start a conversation. Your messages are saved on this device.
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className={`bubble ${t.role}`}>{t.content}</div>
            ))}
            {busy && <div className="bubble assistant">Thinking...</div>}
          </div>

          {error && <div className="error">{error}</div>}

          <form onSubmit={send} className="row chat-form">
            <input
              className="input input-pill"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything..."
            />
            <button className="btn btn-primary btn-small" type="submit" disabled={busy || !input.trim()}>
              Send
            </button>
          </form>
          <div className="muted" style={{ fontSize: 11, textAlign: "center" }}>Chats are saved on this device. Select × to remove one.</div>
        </aside>
      )}

      <button className="bot-button" onClick={onToggle} aria-label="Open AI chat" title="AI chat">
        <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
          <g className="legs" stroke="#7dd3fc" strokeWidth="1.6" strokeLinecap="round" fill="none">
            <path d="M16 9 L12 4M24 9 L28 4" />
            <path d="M12 18 L5 14M12 24 L4 25M13 30 L6 35M28 18 L35 14M28 24 L36 25M27 30 L34 35" />
          </g>
          <ellipse cx="20" cy="22" rx="8" ry="11" fill="#0e7490" stroke="#7dd3fc" strokeWidth="1.4" />
          <circle cx="20" cy="12" r="5" fill="#000000" stroke="#7dd3fc" strokeWidth="1.4" />
          <circle cx="18" cy="11.5" r="1.2" fill="#f87171" />
          <circle cx="22" cy="11.5" r="1.2" fill="#f87171" />
        </svg>
      </button>
    </>
  );
}
