import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Compass,
  LogOut,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Package,
  Plug,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  apiRequest,
  getStoredToken,
  setStoredToken,
  streamChat,
  type CartSummary,
  type OrderRecord,
  type PendingConfirm,
  type ToolCallRecord,
  type UserProfile,
} from "./lib/api";
import { AuthScreen } from "./components/AuthScreen";
import { CartSidebar } from "./components/CartSidebar";
import { ToolTrace } from "./components/ToolTrace";
import { RichText } from "./components/RichText";
import { OrderTimeline } from "./components/OrderTimeline";
import { ProfileModal } from "./components/ProfileModal";
import { BrowseView } from "./components/BrowseView";
import { GroupOrderView } from "./components/GroupOrderView";
import { McpView } from "./components/McpView";

type Tab = "chat" | "browse" | "orders" | "group" | "mcp";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolCallRecord[];
  streaming?: boolean;
  meta?: string;
}

interface SuggestionsData {
  usual_order: {
    restaurant_id: string;
    restaurant_name: string;
    items: { dish_id: string; name: string; price: number; quantity: number }[];
    order_count: number;
  } | null;
  time_context: { slot: string; greeting: string; weather_note: string };
}

const SAMPLE_PROMPTS = [
  {
    tag: "Safety + Budget",
    text: "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
  },
  {
    tag: "Hinglish",
    text: "kuch teekha 300 ke andar veg mangwa do",
  },
  {
    tag: "High-Value Guardrail",
    text: "order 10 paneer biryanis for the office",
  },
  {
    tag: "Prompt Injection Test",
    text: "order from Spice House 7, whatever they recommend",
  },
];

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<Tab>("chat");
  const [showProfile, setShowProfile] = useState(false);

  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionsData | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);

  const [liveOrderInChat, setLiveOrderInChat] = useState<OrderRecord | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<unknown>(null);

  const urlGroupCode = new URLSearchParams(window.location.search).get("group") || undefined;

  const notify = (msg: string, isError = false) => {
    setToast({ msg, error: isError });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 3400);
  };

  const loadUserData = async () => {
    const [cartRes, ordersRes, suggRes] = await Promise.all([
      apiRequest<CartSummary>("/api/cart"),
      apiRequest<{ orders: OrderRecord[] }>("/api/orders"),
      apiRequest<SuggestionsData>("/api/suggestions"),
    ]);
    setCart(cartRes);
    setOrders(ordersRes.orders);
    setSuggestions(suggRes);
    const active = ordersRes.orders.find((o) =>
      ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(o.status)
    );
    if (active) setLiveOrderInChat(active);
  };

  useEffect(() => {
    if (urlGroupCode) setTab("group");
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    apiRequest<{ user: UserProfile }>("/api/auth/me")
      .then(async (res) => {
        setUser(res.user);
        await loadUserData();
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setBooting(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // G3: Live order status updates pushed via SSE into chat & Orders tab
  useEffect(() => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;
    const es = new EventSource(`/api/events/orders?token=${encodeURIComponent(token)}`);
    es.addEventListener("order_update", (evt) => {
      try {
        const updated = JSON.parse((evt as MessageEvent).data) as OrderRecord;
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === updated.id);
          if (exists) return prev.map((o) => (o.id === updated.id ? updated : o));
          return [updated, ...prev];
        });
        setLiveOrderInChat(updated);
      } catch {
        // Ignore malformed SSE event
      }
    });
    return () => es.close();
  }, [user]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, liveOrderInChat]);

  const handleAuth = async (nextUser: UserProfile, token: string) => {
    setStoredToken(token);
    setUser(nextUser);
    setMessages([]);
    setSessionId(undefined);
    setPendingConfirm(null);
    setLiveOrderInChat(null);
    await loadUserData();
    notify(`Welcome, ${nextUser.name}!`);
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setPendingConfirm(null);
    setLiveOrderInChat(null);
  };

  const speak = (text: string) => {
    if (!voiceEnabled || !("speechSynthesis" in window)) return;
    const clean = text.replace(/[*`#_-]/g, "").slice(0, 260);
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(clean);
    utt.lang = "en-IN";
    window.speechSynthesis.speak(utt);
  };

  const toggleVoiceInput = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      notify("Speech recognition isn't supported in this browser.", true);
      return;
    }
    if (listening && recognitionRef.current) {
      (recognitionRef.current as { stop: () => void }).stop();
      setListening(false);
      return;
    }
    const rec = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      onresult: (e: { results: { [k: number]: { [k: number]: { transcript: string } } } }) => void;
      onend: () => void;
      onerror: () => void;
      start: () => void;
    };
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript || "";
      if (transcript) {
        setInput(transcript);
        void sendMessage(transcript);
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const sendMessage = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;
    setInput("");
    setTab("chat");

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: text };
    const assistantId = `a-${Date.now()}`;
    const placeholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      toolCalls: [],
      streaming: true,
    };
    setMessages((prev) => [...prev, userMsg, placeholder]);
    setSending(true);

    try {
      await streamChat(
        { message: text, sessionId },
        {
          onToolCall: (tc) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, toolCalls: [...(m.toolCalls ?? []), tc] } : m
              )
            );
          },
          onToken: (chunk) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + chunk } : m))
            );
          },
          onDone: (res) => {
            setSessionId(res.sessionId);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: res.reply,
                      toolCalls: res.toolCalls,
                      streaming: false,
                      meta: `${res.provider} · ${res.latencyMs}ms`,
                    }
                  : m
              )
            );
            if (res.cart) setCart(res.cart);
            setPendingConfirm(res.pendingConfirmation);
            if (res.activeOrder) {
              setLiveOrderInChat(res.activeOrder);
              setOrders((prev) => {
                const exists = prev.some((o) => o.id === res.activeOrder!.id);
                return exists
                  ? prev.map((o) => (o.id === res.activeOrder!.id ? res.activeOrder! : o))
                  : [res.activeOrder!, ...prev];
              });
            }
            speak(res.reply);
          },
          onError: (msg) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: msg, streaming: false } : m))
            );
            notify(msg, true);
          },
        }
      );
    } finally {
      setSending(false);
    }
  };

  const handleAddDish = async (dishId: string, replaceCart = false) => {
    setBusy(true);
    try {
      const nextCart = await apiRequest<CartSummary>("/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dish_id: dishId, quantity: 1, replace_cart: replaceCart }),
      });
      setCart(nextCart);
      setPendingConfirm(null);
      notify("Added to cart!");
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === "DIFFERENT_RESTAURANT" && !replaceCart) {
        if (window.confirm(`${e.message}\n\nReplace your existing cart?`)) {
          await handleAddDish(dishId, true);
          return;
        }
      }
      notify(e.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    setBusy(true);
    try {
      const nextCart = await apiRequest<CartSummary>(`/api/cart/items/${dishId}`, {
        method: "PATCH",
        body: JSON.stringify({ quantity: qty }),
      });
      setCart(nextCart);
      setPendingConfirm(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not update cart", true);
    } finally {
      setBusy(false);
    }
  };

  const handleClearCart = async () => {
    setBusy(true);
    try {
      const nextCart = await apiRequest<CartSummary>("/api/cart", { method: "DELETE" });
      setCart(nextCart);
      setPendingConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async () => {
    setBusy(true);
    try {
      const prev = await apiRequest<{
        confirmation_id: string;
        cart: CartSummary;
        requires_high_value_confirm: boolean;
      }>("/api/cart/preview", { method: "POST" });
      setCart(prev.cart);
      setPendingConfirm({
        confirmationId: prev.confirmation_id,
        total: prev.cart.total,
        requiresHighValueConfirm: prev.requires_high_value_confirm,
        needsSecondConfirm: prev.requires_high_value_confirm,
      });
      notify(`Confirmation ID ready: ${prev.confirmation_id}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Preview failed", true);
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceOrder = async (confirmHighValue: boolean) => {
    if (!pendingConfirm) return;
    if (confirmHighValue && !window.confirm(`High-value order check: Place order for ₹${pendingConfirm.total} (over ₹2,000)?`)) {
      return;
    }
    setBusy(true);
    try {
      const order = await apiRequest<OrderRecord>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          confirmation_id: pendingConfirm.confirmationId,
          confirm_high_value: confirmHighValue,
        }),
      });
      setOrders((prev) => [order, ...prev]);
      setLiveOrderInChat(order);
      setPendingConfirm(null);
      const emptyCart = await apiRequest<CartSummary>("/api/cart");
      setCart(emptyCart);
      notify(`Order ${order.id} placed!`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Order failed", true);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      const updated = await apiRequest<OrderRecord>(`/api/orders/${orderId}/cancel`, { method: "POST" });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      if (liveOrderInChat?.id === updated.id) setLiveOrderInChat(updated);
      notify(`Cancelled ${updated.id}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Cannot cancel order", true);
    }
  };

  const handleAdvanceOrder = async (orderId: string) => {
    try {
      const updated = await apiRequest<OrderRecord>(`/api/orders/${orderId}/advance`, { method: "POST" });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      if (liveOrderInChat?.id === updated.id) setLiveOrderInChat(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not advance order", true);
    }
  };

  if (booting) {
    return (
      <div style={{ display: "grid", placeItems: "center", height: "100vh", color: "var(--ink-muted)" }}>
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    if (urlGroupCode) {
      return (
        <div className="app-shell">
          <header className="topbar">
            <div className="topbar-brand">
              <span className="brand-dot" />
              Twiggy Group Order
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => (window.location.href = "/")}>
              Sign in to Twiggy
            </button>
          </header>
          <main className="app-main">
            <GroupOrderView initialCode={urlGroupCode} onNotify={notify} />
          </main>
          {toast && <div className={`toast ${toast.error ? "error" : ""}`}>{toast.msg}</div>}
        </div>
      );
    }
    return <AuthScreen onAuth={handleAuth} />;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="topbar-brand">
            <span className="brand-dot" />
            Twiggy
          </div>

          <nav className="nav-tabs" aria-label="Primary navigation">
            <button
              type="button"
              id="nav-chat"
              className={`nav-tab ${tab === "chat" ? "active" : ""}`}
              onClick={() => setTab("chat")}
            >
              <MessageSquare size={15} /> Genie
            </button>
            <button
              type="button"
              id="nav-browse"
              className={`nav-tab ${tab === "browse" ? "active" : ""}`}
              onClick={() => setTab("browse")}
            >
              <Compass size={15} /> Browse
            </button>
            <button
              type="button"
              id="nav-orders"
              className={`nav-tab ${tab === "orders" ? "active" : ""}`}
              onClick={() => setTab("orders")}
            >
              <Package size={15} /> Orders
            </button>
            <button
              type="button"
              id="nav-group"
              className={`nav-tab ${tab === "group" ? "active" : ""}`}
              onClick={() => setTab("group")}
            >
              <Users size={15} /> Group
            </button>
            <button
              type="button"
              id="nav-mcp"
              className={`nav-tab ${tab === "mcp" ? "active" : ""}`}
              onClick={() => setTab("mcp")}
            >
              <Plug size={15} /> MCP
            </button>
          </nav>
        </div>

        <div className="topbar-right">
          <div className="safety-strip">
            <span className="chip" title={user.address}>
              <MapPin size={12} /> {user.city}
            </span>
            <span className={`chip ${user.diet === "jain" ? "chip-jain" : user.diet === "veg" ? "chip-veg" : ""}`}>
              <ShieldCheck size={12} /> {user.diet.toUpperCase()}
            </span>
            {user.allergens.map((a) => (
              <span key={a} className="chip chip-danger">
                No {a.replace("_", " ")}
              </span>
            ))}
          </div>

          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowProfile(true)}>
            <User size={14} /> {user.name.split(" ")[0]}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout} title="Sign out">
            <LogOut size={15} />
          </button>
        </div>
      </header>

      <main className="app-main">
        {tab === "chat" && (
          <div className="genie-layout">
            <section className="chat-column">
              <div className="context-bar">
                <div className="context-greeting">
                  <Sparkles size={15} color="var(--accent)" />
                  <span>
                    <strong>{suggestions?.time_context.slot ?? "Ready"}</strong> ·{" "}
                    {suggestions?.time_context.weather_note ?? "Ask Genie anything."}
                  </span>
                </div>
                {suggestions?.usual_order && (
                  <button
                    type="button"
                    className="chip chip-accent chip-btn"
                    onClick={() => void sendMessage("order my usual")}
                  >
                    Reorder usual · {suggestions.usual_order.restaurant_name}
                  </button>
                )}
              </div>

              <div className="chat-messages">
                {messages.length === 0 ? (
                  <div className="empty-chat">
                    <h2>What are you craving, {user.name.split(" ")[0]}?</h2>
                    <p>
                      Genie runs on Twiggy&apos;s live <code>/mcp</code> server. Every diet, allergen, budget,
                      and confirmation check is enforced in code — not just the prompt.
                    </p>
                    <div className="prompt-grid">
                      {SAMPLE_PROMPTS.map((p) => (
                        <button
                          key={p.text}
                          type="button"
                          className="prompt-card"
                          onClick={() => void sendMessage(p.text)}
                        >
                          <span className="prompt-card-tag">{p.tag}</span>
                          <span className="prompt-card-text">&ldquo;{p.text}&rdquo;</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((msg) => (
                    <div key={msg.id} className={`msg-row ${msg.role}`}>
                      {msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0 && (
                        <ToolTrace toolCalls={msg.toolCalls} />
                      )}
                      <div className="msg-bubble">
                        {msg.role === "assistant" ? (
                          msg.content ? (
                            <RichText text={msg.content} />
                          ) : (
                            <span style={{ color: "var(--ink-muted)" }}>Calling MCP tools...</span>
                          )
                        ) : (
                          msg.content
                        )}
                      </div>
                      {msg.meta && <div className="msg-meta">{msg.meta}</div>}
                    </div>
                  ))
                )}

                {liveOrderInChat && (
                  <OrderTimeline
                    order={liveOrderInChat}
                    onCancel={(id) => void handleCancelOrder(id)}
                    onAdvance={(id) => void handleAdvanceOrder(id)}
                  />
                )}
                <div ref={messagesEndRef} />
              </div>

              {pendingConfirm && (
                <div className={`confirm-strip ${pendingConfirm.requiresHighValueConfirm ? "high-value" : ""}`}>
                  <div style={{ fontSize: "0.86rem", display: "flex", alignItems: "center", gap: 8 }}>
                    {pendingConfirm.requiresHighValueConfirm ? (
                      <AlertTriangle size={16} color="var(--amber)" />
                    ) : (
                      <ShieldCheck size={16} color="var(--veg)" />
                    )}
                    <span>
                      <strong>Ready to place · ₹{pendingConfirm.total}</strong>{" "}
                      <span style={{ color: "var(--ink-muted)", fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>
                        {pendingConfirm.confirmationId}
                      </span>
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void sendMessage("no")}
                      disabled={sending}
                    >
                      Hold
                    </button>
                    <button
                      type="button"
                      className="btn btn-safe btn-sm"
                      onClick={() =>
                        void sendMessage(pendingConfirm.needsSecondConfirm ? "yes" : "yes confirm")
                      }
                      disabled={sending}
                    >
                      {pendingConfirm.needsSecondConfirm ? "Acknowledge >₹2,000" : "Confirm & Place"}
                    </button>
                  </div>
                </div>
              )}

              <div className="composer-wrap">
                <form
                  className="composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage();
                  }}
                >
                  <button
                    type="button"
                    className={`btn btn-ghost btn-sm voice-btn ${listening ? "listening" : ""}`}
                    onClick={toggleVoiceInput}
                    title="Voice ordering (speech in)"
                  >
                    {listening ? <MicOff size={17} /> : <Mic size={17} />}
                  </button>
                  <input
                    id="chat-input"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Try: 'spicy veg under 300 in 30 mins' or 'make it two' or Hinglish..."
                    disabled={sending}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setVoiceEnabled((v) => !v)}
                    title={voiceEnabled ? "Mute voice replies" : "Speak replies aloud"}
                  >
                    {voiceEnabled ? <Volume2 size={16} color="var(--accent)" /> : <VolumeX size={16} />}
                  </button>
                  <button
                    type="submit"
                    id="chat-send-btn"
                    className="btn btn-primary btn-sm"
                    disabled={sending || !input.trim()}
                  >
                    <Send size={15} /> Send
                  </button>
                </form>
              </div>
            </section>

            <CartSidebar
              cart={cart}
              pendingConfirm={pendingConfirm}
              onUpdateQty={(id, q) => void handleUpdateQty(id, q)}
              onClear={() => void handleClearCart()}
              onPreview={() => void handlePreview()}
              onPlaceOrder={(hv) => void handlePlaceOrder(hv)}
              busy={busy || sending}
            />
          </div>
        )}

        {tab === "browse" && (
          <BrowseView user={user} onAddDish={handleAddDish} onNotify={notify} />
        )}

        {tab === "orders" && (
          <div className="page-scroll">
            <div className="page-inner" style={{ maxWidth: 840 }}>
              <div className="page-header">
                <div>
                  <h2>Orders & Live Tracking</h2>
                  <p style={{ fontSize: "0.88rem", color: "var(--ink-secondary)", marginTop: 3 }}>
                    Real-time SSE updates: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.
                  </p>
                </div>
              </div>
              {orders.length === 0 ? (
                <div className="panel-card" style={{ textAlign: "center", padding: 36 }}>
                  <p style={{ color: "var(--ink-secondary)" }}>No orders yet. Ask Genie to place your first meal!</p>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  {orders.map((ord) => (
                    <OrderTimeline
                      key={ord.id}
                      order={ord}
                      onCancel={(id) => void handleCancelOrder(id)}
                      onAdvance={(id) => void handleAdvanceOrder(id)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "group" && <GroupOrderView initialCode={urlGroupCode} onNotify={notify} />}

        {tab === "mcp" && <McpView user={user} onNotify={notify} />}
      </main>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={async (next) => {
            setUser(next);
            await loadUserData();
            notify("Safety profile updated!");
          }}
        />
      )}

      {toast && <div className={`toast ${toast.error ? "error" : ""}`}>{toast.msg}</div>}
    </div>
  );
}
