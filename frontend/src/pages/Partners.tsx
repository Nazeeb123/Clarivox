import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { del, errorMessage, get, patch, post } from "../api";
import { Heading } from "../components/Shell";
import "./partners.css";

type Tab = "feed" | "messages" | "solve" | "leaderboard";
type FeedPost = {
  id: number;
  author: string;
  is_me: boolean;
  kind: string;
  body: string;
  created_at: string;
  likes: number;
  liked: boolean;
};
type Conversation = {
  id: number;
  with: string;
  problem_id: string | null;
  last_message: string | null;
};
type UnreadSummary = { total: number; by_conversation: Record<string, number> };
type ChatMessage = {
  id: number;
  sender: string;
  is_me: boolean;
  body: string;
  created_at: string;
};
type ProblemSummary = {
  id: string;
  title: string;
  topic: string;
  difficulty: string;
};
type ProblemDetail = ProblemSummary & {
  statement: string;
  examples: { input: string; output: string }[];
};
type Workspace = {
  conversation_id: number;
  notes: string;
  code: string;
  updated_at: string | null;
};
type RunResult = { status: string; passed: number; total: number; message?: string };
type PartnerRequest = { id: number; topic: string; status: string; matched_with_id: number | null };
type RankEntry = {
  name: string;
  is_me: boolean;
  solved: number;
  total: number;
  finished: boolean;
  rank: number | null;
};

const EMPTY_WORKSPACE: Workspace = {
  conversation_id: 0,
  notes: "",
  code: "",
  updated_at: null,
};

const TABS: { id: Tab; label: string }[] = [
  { id: "feed", label: "Community feed" },
  { id: "messages", label: "Messages" },
  { id: "solve", label: "Solve together" },
  { id: "leaderboard", label: "Rankings" },
];

export default function Partners() {
  const [tab, setTab] = useState<Tab>("feed");
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [postText, setPostText] = useState("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [unread, setUnread] = useState<UnreadSummary>({ total: 0, by_conversation: {} });
  const [selectedConversationId, setSelectedConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messageText, setMessageText] = useState("");
  const [email, setEmail] = useState("");
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>(EMPTY_WORKSPACE);
  const [language, setLanguage] = useState<"python" | "java" | "cpp">("python");
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [leaderboard, setLeaderboard] = useState<RankEntry[]>([]);
  const [topic, setTopic] = useState("");
  const [topics, setTopics] = useState<string[]>([]);
  const [requests, setRequests] = useState<PartnerRequest[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadFeed() {
    setPosts(await get<FeedPost[]>("/api/partners/feed"));
  }

  async function loadConversations() {
    const result = await get<Conversation[]>("/api/partners/conversations");
    setConversations(result);
    return result;
  }

  async function loadUnread() {
    setUnread(await get<UnreadSummary>("/api/partners/unread"));
  }

  async function loadMessages(conversationId = selectedConversationId) {
    if (conversationId === null) return;
    setMessages(await get<ChatMessage[]>(`/api/partners/conversations/${conversationId}/messages`));
    await loadUnread();
    window.dispatchEvent(new Event("clarivox:partners-unread-refresh"));
  }

  async function refreshRoom() {
    if (selectedConversationId === null) return;
    setBusy("refresh-room");
    clearFeedback();
    try {
      const [latestMessages, latestWorkspace] = await Promise.all([
        get<ChatMessage[]>(`/api/partners/conversations/${selectedConversationId}/messages`),
        get<Workspace>(`/api/partners/conversations/${selectedConversationId}/workspace`),
      ]);
      setMessages(latestMessages);
      setWorkspace(latestWorkspace);
      loadUnread().catch((err) => setError(errorMessage(err)));
      window.dispatchEvent(new Event("clarivox:partners-unread-refresh"));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function loadRequests() {
    setRequests(await get<PartnerRequest[]>("/api/partners"));
  }

  useEffect(() => {
    loadFeed().catch((err) => setError(errorMessage(err)));
    loadConversations().catch((err) => setError(errorMessage(err)));
    loadUnread().catch((err) => setError(errorMessage(err)));
    get<ProblemSummary[]>("/api/problems").then(setProblems).catch((err) => setError(errorMessage(err)));
    get<string[]>("/api/topics")
      .then((items) => {
        setTopics(items);
        if (items.length) setTopic(items[0]);
      })
      .catch((err) => setError(errorMessage(err)));
    loadRequests().catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    if (tab !== "messages" && tab !== "solve") return;
    const refresh = () => {
      loadConversations().catch((err) => setError(errorMessage(err)));
      loadUnread().catch((err) => setError(errorMessage(err)));
    };
    refresh();
    const interval = window.setInterval(refresh, 15000);
    return () => window.clearInterval(interval);
  }, [tab]);

  useEffect(() => {
    if (selectedConversationId === null || (tab !== "messages" && tab !== "solve")) return;
    const interval = window.setInterval(() => {
      loadMessages(selectedConversationId).catch((err) => setError(errorMessage(err)));
    }, 5000);
    return () => window.clearInterval(interval);
  }, [selectedConversationId, tab]);

  useEffect(() => {
    if (tab !== "leaderboard") return;
    get<RankEntry[]>("/api/partners/rank")
      .then(setLeaderboard)
      .catch((err) => setError(errorMessage(err)));
  }, [tab]);

  useEffect(() => {
    if (selectedConversationId === null) {
      setMessages([]);
      setWorkspace(EMPTY_WORKSPACE);
      setProblem(null);
      return;
    }
    let active = true;
    const conversation = conversations.find((item) => item.id === selectedConversationId);
    setMessages([]);
    setRunResult(null);
    if (tab === "messages" || tab === "solve") {
      get<ChatMessage[]>(`/api/partners/conversations/${selectedConversationId}/messages`)
        .then((result) => {
          if (active) {
            setMessages(result);
            loadUnread().catch((err) => setError(errorMessage(err)));
            window.dispatchEvent(new Event("clarivox:partners-unread-refresh"));
          }
        })
        .catch((err) => {
          if (active) setError(errorMessage(err));
        });
    }
    get<Workspace>(`/api/partners/conversations/${selectedConversationId}/workspace`)
      .then((result) => {
        if (active) setWorkspace(result);
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      });
    if (conversation?.problem_id) {
      get<ProblemDetail>(`/api/problems/${encodeURIComponent(conversation.problem_id)}`)
        .then((result) => {
          if (active) setProblem(result);
        })
        .catch((err) => {
          if (active) setError(errorMessage(err));
        });
    } else {
      setProblem(null);
    }
    return () => {
      active = false;
    };
  }, [selectedConversationId, conversations, tab]);

  function clearFeedback() {
    setError("");
    setNotice("");
  }

  async function submitPost(event: FormEvent) {
    event.preventDefault();
    const content = postText.trim();
    if (!content) return;
    setBusy("post");
    clearFeedback();
    try {
      await post("/api/partners/posts", { body: content });
      setPostText("");
      await loadFeed();
      setNotice("Achievement shared with the community.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function shareProgress() {
    setBusy("progress");
    clearFeedback();
    try {
      await post("/api/partners/share-progress", {});
      await loadFeed();
      setNotice("Your verified coding progress was shared.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function toggleLike(postId: number) {
    clearFeedback();
    try {
      const result = await post<{ likes: number; liked: boolean }>(
        `/api/partners/posts/${postId}/like`,
        {},
      );
      setPosts((items) =>
        items.map((item) =>
          item.id === postId ? { ...item, likes: result.likes, liked: result.liked } : item,
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function removePost(postId: number) {
    setBusy(`delete-post-${postId}`);
    clearFeedback();
    try {
      await del(`/api/partners/posts/${postId}`);
      setPosts((items) => items.filter((item) => item.id !== postId));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function findByEmail(event: FormEvent) {
    event.preventDefault();
    const exactEmail = email.trim();
    if (!exactEmail) return;
    setBusy("find");
    clearFeedback();
    try {
      const conversation = await post<Conversation>("/api/partners/conversations", { email: exactEmail });
      const updated = await loadConversations();
      if (!updated.some((item) => item.id === conversation.id)) {
        setConversations((items) => [conversation, ...items]);
      }
      setSelectedConversationId(conversation.id);
      setEmail("");
      setTab("messages");
      setNotice(`Chat opened with ${conversation.with}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    const body = messageText.trim();
    if (!body || selectedConversationId === null) return;
    setBusy("message");
    clearFeedback();
    try {
      await post(`/api/partners/conversations/${selectedConversationId}/messages`, { body });
      setMessageText("");
      await loadMessages();
      await loadConversations();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function hideConversation(conversationId: number) {
    setBusy(`hide-${conversationId}`);
    clearFeedback();
    try {
      await del(`/api/partners/conversations/${conversationId}`);
      const updated = await loadConversations();
      if (selectedConversationId === conversationId) {
        setSelectedConversationId(updated[0]?.id ?? null);
      }
      setNotice("Chat removed from your inbox.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function updateProblem(problemId: string) {
    if (selectedConversationId === null) return;
    clearFeedback();
    setBusy("problem");
    try {
      const updated = await patch<Conversation>(
        `/api/partners/conversations/${selectedConversationId}/problem`,
        { problem_id: problemId || null },
      );
      setConversations((items) =>
        items.map((item) => (item.id === updated.id ? updated : item)),
      );
      setProblem(
        problemId
          ? await get<ProblemDetail>(`/api/problems/${encodeURIComponent(problemId)}`)
          : null,
      );
      setNotice(problemId ? "Problem selected for this shared room." : "Problem removed from this room.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function saveWorkspace() {
    if (selectedConversationId === null) return;
    setBusy("workspace");
    clearFeedback();
    try {
      const saved = await patch<Workspace>(
        `/api/partners/conversations/${selectedConversationId}/workspace`,
        { notes: workspace.notes, code: workspace.code },
      );
      setWorkspace(saved);
      setNotice("Shared notes and code saved for both partners.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function runSharedCode() {
    if (!problem || !workspace.code.trim()) return;
    setBusy("run");
    clearFeedback();
    try {
      const result = await post<RunResult>(
        `/api/problems/${encodeURIComponent(problem.id)}/run`,
        { code: workspace.code, language },
      );
      setRunResult(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function sendTopicRequest(event: FormEvent) {
    event.preventDefault();
    if (!topic) return;
    setBusy("topic");
    clearFeedback();
    try {
      const request = await post<PartnerRequest>("/api/partners", { topic });
      setRequests((items) => [request, ...items.filter((item) => item.id !== request.id)]);
      setNotice(
        request.status === "matched"
          ? `Matched on ${request.topic}. You can now chat by searching your partner's email.`
          : `You're on the list for ${request.topic}.`,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function cancelTopicRequest(id: number) {
    setBusy(`cancel-${id}`);
    clearFeedback();
    try {
      await del(`/api/partners/${id}`);
      setRequests((items) => items.filter((item) => item.id !== id));
      setNotice("Partner request cancelled.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  const selectedConversation = conversations.find((item) => item.id === selectedConversationId) ?? null;

  return (
    <div className="partners-page">
      <Heading label="Community" title="Study partners" />

      <div className="partners-privacy">
        Posts are visible to signed-in members. Private messages and shared-room notes/code are stored for the participants only and are never sent to AI.
      </div>

      {error && <div className="error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}

      <nav className="partners-tabs" aria-label="Partners sections">
        {TABS.map((item) => (
          <button
            key={item.id}
            className={tab === item.id ? "partners-tab active" : "partners-tab"}
            type="button"
            onClick={() => setTab(item.id)}
            aria-pressed={tab === item.id}
          >
            {item.label}
            {item.id === "messages" && unread.total > 0 && (
              <span className="partners-unread-badge" aria-label={`${unread.total} unread messages`}>
                {unread.total > 99 ? "99+" : unread.total}
              </span>
            )}
          </button>
        ))}
      </nav>

      {tab === "feed" && (
        <div className="partners-feed-layout">
          <section className="card">
            <div className="label">Share an achievement</div>
            <form onSubmit={submitPost} className="partners-compose">
              <textarea
                className="textarea"
                rows={3}
                maxLength={1000}
                placeholder="What have you been working on?"
                value={postText}
                onChange={(event) => setPostText(event.target.value)}
              />
              <div className="row row-between wrap">
                <span className="muted" style={{ fontSize: 12 }}>Share study wins with the Clarivox community.</span>
                <div className="row wrap">
                  <button className="btn" type="button" onClick={shareProgress} disabled={busy !== ""}>
                    {busy === "progress" ? "Sharing..." : "Share verified progress"}
                  </button>
                  <button className="btn btn-primary" type="submit" disabled={busy !== "" || !postText.trim()}>
                    {busy === "post" ? "Posting..." : "Post"}
                  </button>
                </div>
              </div>
            </form>
          </section>

          <section className="partners-feed">
            {posts.length === 0 && (
              <div className="card partners-empty">
                <strong>Start the feed</strong>
                <span className="muted">Share your first study achievement with other members.</span>
              </div>
            )}
            {posts.map((item) => (
              <article className="card partners-post" key={item.id}>
                <div className="row row-between wrap">
                  <div>
                    <strong>{item.author}{item.is_me ? " · You" : ""}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>{new Date(item.created_at).toLocaleString()}</div>
                  </div>
                  {item.kind === "milestone" && <span className="partners-badge">Verified milestone</span>}
                </div>
                <p className="partners-post-body">{item.body}</p>
                <div className="row row-between">
                  <button className="partners-like" type="button" onClick={() => toggleLike(item.id)} aria-pressed={item.liked}>
                    {item.liked ? "♥ Liked" : "♡ Like"} · {item.likes}
                  </button>
                  {item.is_me && (
                    <button className="link-btn" type="button" onClick={() => removePost(item.id)} disabled={busy !== ""}>
                      {busy === `delete-post-${item.id}` ? "Removing..." : "Delete post"}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </section>
        </div>
      )}

      {tab === "messages" && (
        <div className="partners-messages-layout">
          <aside className="partners-side">
            <section className="card">
              <div className="label">Find someone by email</div>
              <form className="partners-search" onSubmit={findByEmail}>
                <input
                  className="input"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="Their account email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
                <button className="btn btn-primary" type="submit" disabled={busy !== ""}>
                  {busy === "find" ? "Opening..." : "Open chat"}
                </button>
              </form>
              <div className="muted" style={{ fontSize: 12 }}>Lookup is exact; email addresses are not shown in the feed.</div>
            </section>

            <section className="card">
              <div className="row row-between">
                <div className="label">Your chats</div>
                <button className="link-btn" type="button" onClick={() => loadConversations().catch((err) => setError(errorMessage(err)))}>
                  Refresh
                </button>
              </div>
              {conversations.length === 0 && <div className="muted">Search for a member to start a chat.</div>}
              <div className="partners-conversation-list">
                {conversations.map((conversation) => (
                  <div
                    className={selectedConversationId === conversation.id ? "partners-conversation active" : "partners-conversation"}
                    key={conversation.id}
                  >
                    <button type="button" className="partners-conversation-select" onClick={() => setSelectedConversationId(conversation.id)}>
                      <strong>{conversation.with}</strong>
                      <span className="muted">{conversation.last_message || "No messages yet"}</span>
                    </button>
                    {(unread.by_conversation[String(conversation.id)] || 0) > 0 && (
                      <span className="partners-unread-badge" aria-label={`${unread.by_conversation[String(conversation.id)]} unread messages`}>
                        {unread.by_conversation[String(conversation.id)]}
                      </span>
                    )}
                    <button
                      type="button"
                      className="link-btn"
                      title="Remove from your inbox"
                      aria-label={`Remove chat with ${conversation.with} from your inbox`}
                      onClick={() => hideConversation(conversation.id)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <details className="card">
              <summary className="label">Find a study partner by topic</summary>
              <form className="partners-search" onSubmit={sendTopicRequest}>
                <select className="select" value={topic} onChange={(event) => setTopic(event.target.value)}>
                  {topics.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
                <button className="btn" type="submit" disabled={busy !== "" || !topic}>
                  {busy === "topic" ? "Looking..." : "Find"}
                </button>
              </form>
              {requests.map((request) => (
                <div className="row row-between" key={request.id}>
                  <span>{request.topic} · {request.status}</span>
                  {request.status === "open" && (
                    <button className="link-btn" type="button" onClick={() => cancelTopicRequest(request.id)} disabled={busy !== ""}>
                      Cancel
                    </button>
                  )}
                </div>
              ))}
            </details>
          </aside>

          <section className="card partners-chat">
            {selectedConversation ? (
              <>
                <div className="row row-between">
                  <div>
                    <div className="h">{selectedConversation.with}</div>
                    {selectedConversation.problem_id && <div className="muted">Working on {problem?.title || selectedConversation.problem_id}</div>}
                  </div>
                  <div className="row wrap">
                    <button className="btn btn-small" type="button" onClick={() => loadMessages().catch((err) => setError(errorMessage(err)))}>Refresh</button>
                    <button className="btn btn-small" type="button" onClick={() => setTab("solve")}>Solve together</button>
                  </div>
                </div>
                <div className="partners-messages">
                  {messages.length === 0 && <div className="muted">This is the start of your private chat.</div>}
                  {messages.map((message) => (
                    <div className={message.is_me ? "partners-message mine" : "partners-message"} key={message.id}>
                      {!message.is_me && <strong>{message.sender}</strong>}
                      <span>{message.body}</span>
                      <small>{new Date(message.created_at).toLocaleString()}</small>
                    </div>
                  ))}
                </div>
                <form className="partners-send" onSubmit={sendMessage}>
                  <input
                    className="input"
                    maxLength={2000}
                    placeholder="Write a private message"
                    value={messageText}
                    onChange={(event) => setMessageText(event.target.value)}
                  />
                  <button className="btn btn-primary" type="submit" disabled={busy !== "" || !messageText.trim()}>
                    {busy === "message" ? "Sending..." : "Send"}
                  </button>
                </form>
              </>
            ) : (
              <div className="partners-empty">
                <strong>Your private chats</strong>
                <span className="muted">Search for a member's exact account email to start a conversation.</span>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "solve" && (
        <div className="partners-solve-layout">
          <section className="card">
            <div className="label">Choose a partner chat</div>
            <select
              className="select"
              value={selectedConversationId ?? ""}
              onChange={(event) => setSelectedConversationId(event.target.value ? Number(event.target.value) : null)}
            >
              <option value="">Select a chat</option>
              {conversations.map((item) => <option key={item.id} value={item.id}>{item.with}</option>)}
            </select>
            {selectedConversation && (
              <>
                <div className="label">Choose a coding problem</div>
                <select
                  className="select"
                  value={selectedConversation.problem_id || ""}
                  disabled={busy === "problem"}
                  onChange={(event) => updateProblem(event.target.value)}
                >
                  <option value="">Select a problem</option>
                  {problems.map((item) => (
                    <option key={item.id} value={item.id}>{item.title} · {item.difficulty}</option>
                  ))}
                </select>
              </>
            )}
          </section>

          {selectedConversation && problem && (
            <>
              <section className="card">
                <div className="row row-between wrap">
                  <div>
                    <div className="label">{problem.topic} · {problem.difficulty}</div>
                    <h2 className="h" style={{ margin: "4px 0" }}>{problem.title}</h2>
                  </div>
                  <span className="muted">Solving with {selectedConversation.with}</span>
                </div>
                <p className="partners-problem-statement">{problem.statement}</p>
                {problem.examples.length > 0 && (
                  <details>
                    <summary className="label">Examples</summary>
                    <pre className="partners-example">{JSON.stringify(problem.examples, null, 2)}</pre>
                  </details>
                )}
              </section>

              <div className="partners-workspace-grid">
                <section className="card">
                  <div className="row row-between wrap">
                    <div className="label">Shared notes · visible to both partners</div>
                    <button className="link-btn" type="button" onClick={refreshRoom} disabled={busy !== ""}>
                      {busy === "refresh-room" ? "Refreshing..." : "Refresh shared changes"}
                    </button>
                  </div>
                  <textarea
                    className="textarea partners-notes"
                    maxLength={10000}
                    placeholder="Discuss an approach, edge cases, and complexity..."
                    value={workspace.notes}
                    onChange={(event) => setWorkspace((old) => ({ ...old, notes: event.target.value }))}
                  />
                </section>
                <section className="card">
                  <div className="row row-between wrap">
                    <div className="label">Shared code draft</div>
                    <select className="select partners-language" value={language} onChange={(event) => setLanguage(event.target.value as "python" | "java" | "cpp")}>
                      <option value="python">Python</option>
                      <option value="java">Java</option>
                      <option value="cpp">C++</option>
                    </select>
                  </div>
                  <textarea
                    className="textarea partners-code"
                    maxLength={20000}
                    spellCheck={false}
                    placeholder="Write and save a code draft together..."
                    value={workspace.code}
                    onChange={(event) => setWorkspace((old) => ({ ...old, code: event.target.value }))}
                  />
                  <div className="row wrap">
                    <button className="btn btn-primary" type="button" onClick={saveWorkspace} disabled={busy !== ""}>
                      {busy === "workspace" ? "Saving..." : "Save shared work"}
                    </button>
                    <button className="btn" type="button" onClick={runSharedCode} disabled={busy !== "" || !workspace.code.trim()}>
                      {busy === "run" ? "Running..." : "Run shared draft"}
                    </button>
                  </div>
                  {runResult && (
                    <div className={runResult.status === "Accepted" ? "notice" : "error"}>
                      {runResult.status}: {runResult.passed}/{runResult.total} tests passed{runResult.message ? ` · ${runResult.message}` : ""}
                    </div>
                  )}
                </section>
              </div>
              <section className="card">
                <div className="label">Room chat · private and never sent to AI</div>
                <div className="partners-messages partners-room-messages">
                  {messages.map((message) => (
                    <div className={message.is_me ? "partners-message mine" : "partners-message"} key={message.id}>
                      {!message.is_me && <strong>{message.sender}</strong>}
                      <span>{message.body}</span>
                      <small>{new Date(message.created_at).toLocaleString()}</small>
                    </div>
                  ))}
                  {messages.length === 0 && <div className="muted">Use this private chat to work through the problem together.</div>}
                </div>
                <form className="partners-send" onSubmit={sendMessage}>
                  <input
                    className="input"
                    maxLength={2000}
                    placeholder="Discuss the problem"
                    value={messageText}
                    onChange={(event) => setMessageText(event.target.value)}
                  />
                  <button className="btn btn-primary" type="submit" disabled={busy !== "" || !messageText.trim()}>
                    {busy === "message" ? "Sending..." : "Send"}
                  </button>
                </form>
              </section>
            </>
          )}
          {selectedConversation && !problem && (
            <div className="card partners-empty">
              <strong>Choose a problem to open the shared room.</strong>
              <span className="muted">Once selected, both partners can chat, save shared notes/code, and run the draft.</span>
            </div>
          )}
          {!selectedConversation && (
            <div className="card partners-empty">
              <strong>No partner chat selected.</strong>
              <span className="muted">Start a private chat first, then choose a problem to solve together.</span>
            </div>
          )}
        </div>
      )}

      {tab === "leaderboard" && (
        <section className="card">
          <div className="row row-between wrap">
            <div>
              <div className="label">Coding leaderboard</div>
              <h2 className="h" style={{ margin: "4px 0" }}>Finish every problem to earn a rank</h2>
            </div>
            <button className="btn btn-small" type="button" onClick={() => get<RankEntry[]>("/api/partners/rank").then(setLeaderboard).catch((err) => setError(errorMessage(err)))}>
              Refresh
            </button>
          </div>
          <p className="muted">Solved counts come from accepted submissions checked by the app. Members who have not finished all listed problems are shown as working toward a rank.</p>
          <div className="partners-rank-table">
            <div className="partners-rank-row partners-rank-head">
              <span>Rank</span><span>Member</span><span>Progress</span><span>Status</span>
            </div>
            {leaderboard.map((entry, index) => (
              <div className="partners-rank-row" key={`${entry.name}-${index}`}>
                <strong>{entry.rank ? `#${entry.rank}` : "—"}</strong>
                <span>{entry.name}{entry.is_me ? " · You" : ""}</span>
                <span>{entry.solved} / {entry.total}</span>
                <span>{entry.finished ? "Completed" : "In progress"}</span>
              </div>
            ))}
            {leaderboard.length === 0 && <div className="muted">No completed problems yet. Solve one to appear on the board.</div>}
          </div>
        </section>
      )}
    </div>
  );
}
