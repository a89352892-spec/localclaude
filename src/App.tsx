import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { streamChat, SYSTEM_PROMPT, type Msg } from "./agent";
import { TOOLS, CMD } from "./tools";

const C = {
  bg: "#1c1b19", panel: "#242220", border: "#3b3833",
  text: "#e5e3d7", accent: "#d97757", user: "#8ab4f8", tool: "#a09f99",
};

type Ui = { role: "user" | "assistant" | "tool"; content: string; tool?: string };

interface Provider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
}

const DEFAULT_PROVIDERS: Provider[] = [
  {
    id: "local",
    name: "Local (Ollama/llama.cpp)",
    baseUrl: "http://localhost:11434",
    apiKey: "",
    models: ["lfm2.5-1.2b-thinking", "devstral", "qwen2.5-coder"],
  },
  {
    id: "openai",
    name: "OpenAI API",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    models: ["gpt-4o-mini", "gpt-4o"],
  }
];

export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [workdir, setWorkdir] = useState("");
  
  const [providers, setProviders] = useState<Provider[]>(() => {
    const saved = localStorage.getItem("lc_providers");
    return saved ? JSON.parse(saved) : DEFAULT_PROVIDERS;
  });
  const [activeProviderId, setActiveProviderId] = useState<string>(() => {
    return localStorage.getItem("lc_active_provider") || DEFAULT_PROVIDERS[0].id;
  });
  const [activeModel, setActiveModel] = useState<string>(() => {
    return localStorage.getItem("lc_active_model") || DEFAULT_PROVIDERS[0].models[0];
  });

  const [messages, setMessages] = useState<Msg[]>([{ role: "system", content: SYSTEM_PROMPT }]);
  const [ui, setUi] = useState<Ui[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    invoke<string>("get_workdir").then(setWorkdir).catch(() => {});
  }, []);

  useEffect(() => {
    localStorage.setItem("lc_providers", JSON.stringify(providers));
    localStorage.setItem("lc_active_provider", activeProviderId);
    localStorage.setItem("lc_active_model", activeModel);
  }, [providers, activeProviderId, activeModel]);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth" }); }, [ui]);

  function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (username.length > 1) setIsLoggedIn(true);
  }

  async function pickFolder() {
    const p = await open({ directory: true });
    if (typeof p === "string") {
      const real = await invoke<string>("set_workdir", { path: p });
      setWorkdir(real);
    }
  }

  function addProvider() {
    const newId = `provider-${Date.now()}`;
    setProviders([...providers, {
      id: newId,
      name: "New Provider",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      models: ["gpt-4o"],
    }]);
  }

  function removeProvider(id: string) {
    if (providers.length <= 1) return alert("Нельзя удалить последнего провайдера");
    const newProvs = providers.filter(p => p.id !== id);
    setProviders(newProvs);
    if (activeProviderId === id) {
      setActiveProviderId(newProvs[0].id);
      setActiveModel(newProvs[0].models[0]);
    }
  }

  function updateProvider(id: string, field: keyof Provider, value: any) {
    setProviders(providers.map(p => p.id === id ? { ...p, [field]: value } : p));
  }

  const activeProvider = providers.find(p => p.id === activeProviderId) || providers[0];

  async function runAgent(text: string) {
    if (!activeProvider) {
      alert("Выберите провайдера и модель в настройках!");
      return;
    }
    setBusy(true);
    let msgs: Msg[] = [...messages, { role: "user", content: text }];
    setMessages(msgs);
    setUi(prev => [...prev, { role: "user", content: text }]);

    for (let iter = 0; iter < 30; iter++) {
      let idx = 0;
      setUi(prev => { idx = prev.length; return [...prev, { role: "assistant", content: "" }]; });

      const a = await streamChat(
        activeProvider.baseUrl,
        activeModel,
        activeProvider.apiKey,
        msgs,
        TOOLS as any,
        (delta) => {
          setUi(prev => {
            const c = [...prev];
            c[idx] = { ...c[idx], content: (c[idx].content || "") + delta };
            return c;
          });
        }
      );

      msgs = [...msgs, a];
      setMessages(msgs);

      if (!a.tool_calls?.length) break;

      for (const tc of a.tool_calls) {
        const name = tc.function.name;
        let args: any = {};
        try { args = JSON.parse(tc.function.arguments || "{}"); } catch {}
        setUi(prev => [...prev, { role: "tool", content: "", tool: `${name}(${Object.values(args)[0] ?? ""})` }]);
        let result: string;
        try { result = await invoke<string>(CMD[name], args); }
        catch (e) { result = `Error: ${e}`; }
        msgs = [...msgs, { role: "tool", tool_call_id: tc.id, content: String(result) }];
        setMessages(msgs);
      }
    }
    setBusy(false);
  }

  function submit() {
    if (!input.trim() || busy) return;
    const t = input; setInput(""); runAgent(t);
  }

  if (!isLoggedIn) {
    return (
      <div style={{ background: C.bg, color: C.text, height: "100vh", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "ui-monospace, Menlo" }}>
        <form onSubmit={handleLogin} style={{ background: C.panel, padding: 40, borderRadius: 8, border: `1px solid ${C.border}`, width: 300, textAlign: "center" }}>
          <h2 style={{ color: C.accent, marginTop: 0, fontWeight: "normal" }}>✻ LC</h2>
          <p style={{ fontSize: 12, color: C.tool }}>Local Claude Code</p>
          <input placeholder="Имя пользователя" value={username} onChange={e => setUsername(e.target.value)} style={{ width: "90%", padding: 10, marginBottom: 10, background: C.bg, border: `1px solid ${C.border}`, color: C.text, borderRadius: 4 }} />
          <input placeholder="Пароль" type="password" value={password} onChange={e => setPassword(e.target.value)} style={{ width: "90%", padding: 10, marginBottom: 15, background: C.bg, border: `1px solid ${C.border}`, color: C.text, borderRadius: 4 }} />
          <button type="submit" style={{ width: "100%", padding: 10, background: C.accent, color: "white", border: "none", borderRadius: 4, cursor: "pointer", fontWeight: "bold" }}>Войти</button>
        </form>
      </div>
    );
  }

  return (
    <div style={{ background: C.bg, color: C.text, height: "100vh", display: "flex", flexDirection: "column", fontFamily: "ui-monospace, Menlo", position: "relative" }}>
      
      <div style={{ padding: "10px 20px", borderBottom: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 15 }}>
          <span style={{ color: C.accent, fontSize: 20, fontWeight: "bold" }}>✻ LC</span>
          <div style={{ fontSize: 12, color: C.tool, cursor: "pointer" }} onClick={() => setShowSettings(true)}>
            Модель: <span style={{ color: C.text }}>{activeModel}</span> ({activeProvider?.name})
          </div>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={pickFolder} style={{ background: C.panel, color: C.text, border: `1px solid ${C.border}`, padding: "4px 12px", borderRadius: 4, cursor: "pointer", fontSize: 12 }}>
            📁 {workdir ? workdir.split(/[\\/]/).pop() : "Workdir"}
          </button>
          <button onClick={() => setShowSettings(true)} style={{ background: "transparent", color: C.tool, border: "none", cursor: "pointer", fontSize: 16 }}>⚙️</button>
        </div>
      </div>

      {showSettings && (
        <div style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", background: "rgba(0,0,0,0.8)", zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, width: 500, maxHeight: "80vh", display: "flex", flexDirection: "column" }}>
            <div style={{ padding: "15px 20px", borderBottom: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: "bold", fontSize: 16 }}>Настройки провайдеров</span>
              <button onClick={() => setShowSettings(false)} style={{ background: "transparent", border: "none", color: C.accent, fontSize: 14, cursor: "pointer", fontWeight: "bold" }}>Готово</button>
            </div>
            <div style={{ padding: 20, overflowY: "auto", flex: 1 }}>
              {providers.map(p => (
                <div key={p.id} style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 8, padding: 15, marginBottom: 15 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
                    <input value={p.name} onChange={e => updateProvider(p.id, "name", e.target.value)} style={{ background: "transparent", border: "none", color: C.text, fontWeight: "bold", fontSize: 14, outline: "none" }} />
                    <button onClick={() => removeProvider(p.id)} style={{ background: "transparent", color: "red", border: "none", cursor: "pointer", fontSize: 12 }}>Удалить</button>
                  </div>
                  <div style={{ fontSize: 11, color: C.tool, marginBottom: 5 }}>Base URL</div>
                  <input value={p.baseUrl} onChange={e => updateProvider(p.id, "baseUrl", e.target.value)} style={{ width: "100%", padding: 8, background: C.panel, border: `1px solid ${C.border}`, color: C.text, borderRadius: 4, marginBottom: 10, boxSizing: "border-box", fontSize: 12 }} />
                  <div style={{ fontSize: 11, color: C.tool, marginBottom: 5 }}>API Key</div>
                  <input type="password" value={p.apiKey} onChange={e => updateProvider(p.id, "apiKey", e.target.value)} placeholder="(optional)" style={{ width: "100%", padding: 8, background: C.panel, border: `1px solid ${C.border}`, color: C.text, borderRadius: 4, marginBottom: 10, boxSizing: "border-box", fontSize: 12 }} />
                  <div style={{ fontSize: 11, color: C.tool, marginBottom: 5 }}>Модели (через запятую)</div>
                  <input value={p.models.join(", ")} onChange={e => updateProvider(p.id, "models", e.target.value.split(",").map(s => s.trim()).filter(Boolean))} style={{ width: "100%", padding: 8, background: C.panel, border: `1px solid ${C.border}`, color: C.text, borderRadius: 4, marginBottom: 10, boxSizing: "border-box", fontSize: 12 }} />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 10 }}>
                    {p.models.map(m => (
                      <button key={m} onClick={() => { setActiveProviderId(p.id); setActiveModel(m); }} style={{ background: activeProviderId === p.id && activeModel === m ? C.accent : C.panel, color: activeProviderId === p.id && activeModel === m ? "#fff" : C.text, border: `1px solid ${C.border}`, padding: "4px 10px", borderRadius: 4, cursor: "pointer", fontSize: 11 }}>
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <button onClick={addProvider} style={{ width: "100%", padding: 10, background: C.panel, color: C.text, border: `1px dashed ${C.border}`, borderRadius: 8, cursor: "pointer", fontWeight: "bold" }}>+ Добавить провайдера</button>
            </div>
          </div>
        </div>
      )}

      <div style={{ flex: 1, overflow: "auto", padding: "40px 10%" }}>
        {ui.length === 0 && (
          <div style={{ marginTop: 50, textAlign: "center" }}>
            <h1 style={{ color: C.accent, fontSize: 24, fontWeight: "normal" }}>✻ Local Claude Code</h1>
            <p style={{ color: C.tool, fontSize: 14 }}>Мы справимся с любой задачей. (v2.2)</p>
          </div>
        )}
        {ui.map((m, i) => (
          <div key={i} style={{ marginBottom: 24, display: "flex", gap: 16 }}>
            <div style={{ minWidth: 80, fontSize: 13, fontWeight: "bold", marginTop: 2, color: m.role === "user" ? C.user : m.role === "tool" ? C.tool : C.accent }}>
              {m.role === "user" ? "Ты" : m.role === "tool" ? "Инструмент" : "Claude"}
            </div>
            <div style={{ whiteSpace: "pre-wrap", flex: 1, fontSize: 14, lineHeight: 1.6 }}>
              {m.tool ? (
                <div style={{ background: C.panel, border: `1px solid ${C.border}`, padding: "10px 15px", borderRadius: 6, fontSize: 13, color: C.tool, fontStyle: "italic" }}>
                  ⚙️ {m.tool}
                </div>
              ) : m.content}
              {busy && i === ui.length - 1 && <span style={{ color: C.accent, animation: "blink 1s infinite" }}>▋</span>}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>

      <div style={{ padding: "0 10% 40px 10%" }}>
        <div style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, overflow: "hidden", boxShadow: "0 10px 30px rgba(0,0,0,0.5)" }}>
          <textarea 
            value={input} 
            disabled={busy}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); } }}
            placeholder={busy ? "Claude печатает..." : "Какую задачу нужно выполнить?"}
            style={{ width: "100%", minHeight: 80, background: "transparent", border: "none", color: C.text, padding: 16, resize: "none", fontFamily: "inherit", fontSize: 14, outline: "none" }}
          />
          <div style={{ padding: "10px 16px", borderTop: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", background: C.bg }}>
            <span style={{ fontSize: 11, color: C.tool }}>{activeModel}</span>
            <button onClick={submit} disabled={busy} style={{ background: C.accent, color: "white", border: "none", padding: "6px 20px", borderRadius: 4, cursor: busy ? "not-allowed" : "pointer", fontWeight: "bold", opacity: busy ? 0.5 : 1 }}>
              Отправить
            </button>
          </div>
        </div>
      </div>
      
      <style>{`@keyframes blink { 0% { opacity: 1; } 50% { opacity: 0; } 100% { opacity: 1; } } ::-webkit-scrollbar { width: 8px; } ::-webkit-scrollbar-thumb { background: ${C.border}; border-radius: 4px; }`}</style>
    </div>
  );
}
