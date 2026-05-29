import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import SeaFarers from "./SeaFarers";

/**
 * Minimal frontend scaffold for colonst.io
 * - Lobby (create/join games)
 * - Map editor placeholder
 * - Friend list / invite link
 * - Basic WebSocket connection using ?token= for auth
 */

const WS_URL = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

function useWs(token: string | null) {
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!token) return;
    const url = `${WS_URL}?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.addEventListener("open", () => console.debug("ws open"));
    ws.addEventListener("message", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        console.debug("ws message", data);
      } catch {
        console.debug("ws raw", ev.data);
      }
    });
    ws.addEventListener("close", () => console.debug("ws closed"));
    ws.addEventListener("error", (e) => console.error("ws error", e));

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [token]);

  const send = (payload: any) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  };

  return { send };
}

function AuthPane({ onToken }: { onToken: (t: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const api = (path: string, body: any) =>
    fetch(`/auth/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => r.json());

  const handleRegister = async () => {
    setLoading(true);
    const res = await api("register", { username, password });
    setLoading(false);
    if (res.token) {
      localStorage.setItem("token", res.token);
      onToken(res.token);
    } else {
      alert(res.error || "register failed");
    }
  };
  const handleLogin = async () => {
    setLoading(true);
    const res = await api("login", { username, password });
    setLoading(false);
    if (res.token) {
      localStorage.setItem("token", res.token);
      onToken(res.token);
    } else {
      alert(res.error || "login failed");
    }
  };

  return (
    <div style={{ padding: 12, maxWidth: 420 }}>
      <h3>Sign in / Register</h3>
      <input placeholder="username" value={username} onChange={(e) => setUsername(e.target.value)} />
      <br />
      <input placeholder="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <br />
      <button onClick={handleLogin} disabled={loading}>
        Login
      </button>{" "}
      <button onClick={handleRegister} disabled={loading}>
        Register
      </button>
    </div>
  );
}

function Lobby({
  token,
  onCreate,
  onOpenMapEditor,
  onPlayGo,
}: {
  token: string | null;
  onCreate: (mode: string) => void;
  onOpenMapEditor: () => void;
  onPlayGo: () => void;
}) {
  const [games, setGames] = useState<any[]>([]);
  const fetchGames = async () => {
    if (!token) return;
    const r = await fetch("/api/games", { headers: { authorization: `Bearer ${token}` } });
    if (r.ok) {
      const json = await r.json();
      // backend doesn't implement list route yet; keep local cache
      setGames((g) => g);
    }
  };
  return (
    <div style={{ padding: 12 }}>
      <h2>Lobby</h2>
      <div>
        <button onClick={() => onCreate("sea-farers")}>Create Sea Farers Game</button>{" "}
        <button onClick={() => onCreate("go")}>Create Go Game</button>{" "}
        <button onClick={onOpenMapEditor}>Open Map Editor</button>
      </div>
      <h4>Available games (placeholder)</h4>
      <ul>
        {games.length === 0 && <li>No public games yet</li>}
        {games.map((g) => (
          <li key={g.id}>{g.mode} — {g.id}</li>
        ))}
      </ul>
      <div style={{ marginTop: 12 }}>
        <h4>Friend / Invite</h4>
        <FriendInvite token={token} />
      </div>
    </div>
  );
}

function FriendInvite({ token }: { token: string | null }) {
  const [link, setLink] = useState("");
  useEffect(() => {
    const t = token || localStorage.getItem("token");
    if (!t) return;
    // create a shareable invite link to a new game (client-side shortcut)
    const id = Math.random().toString(36).slice(2, 9);
    setLink(`${location.origin}/join/${id}`);
  }, [token]);
  return (
    <div>
      <input readOnly value={link} style={{ width: 300 }} />
      <button onClick={() => navigator.clipboard?.writeText(link)}>Copy</button>
    </div>
  );
}

function MapEditor({ onBack }: { onBack: () => void }) {
  const [tiles, setTiles] = useState<string[][]>(() => {
    const rows = 6, cols = 9;
    return Array.from({ length: rows }, () => Array.from({ length: cols }, () => "sea"));
  });

  const toggle = (r: number, c: number) => {
    setTiles((t) => {
      const copy = t.map((row) => row.slice());
      copy[r][c] = copy[r][c] === "sea" ? "land" : "sea";
      return copy;
    });
  };

  const exportMap = () => {
    const json = JSON.stringify({ tiles });
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "map.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ padding: 12 }}>
      <h2>Map Editor (very small prototype)</h2>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${tiles[0].length}, 32px)`, gap: 4 }}>
        {tiles.flatMap((row, r) =>
          row.map((t, c) => (
            <div
              key={`${r}-${c}`}
              onClick={() => toggle(r, c)}
              style={{
                width: 32,
                height: 32,
                background: t === "sea" ? "#7ec8ff" : "#d2b48c",
                border: "1px solid #333",
                cursor: "pointer",
              }}
              title={`${r},${c}`}
            />
          ))
        )}
      </div>
      <div style={{ marginTop: 8 }}>
        <button onClick={exportMap}>Export Map</button>{" "}
        <button onClick={onBack}>Back</button>
      </div>
    </div>
  );
}

function GameView({ mode, token, onBack }: { mode: string; token: string | null; onBack: () => void }) {
  const { send } = useWs(token);
  return (
    <div style={{ padding: 12 }}>
      <h2>Game: {mode}</h2>
      <div>
        <button onClick={() => send({ type: "ping" })}>Ping Server</button>{" "}
        <button onClick={onBack}>Leave</button>
      </div>
      <div style={{ marginTop: 12 }}>
        <em>Game UI is a work-in-progress. Sea Farers and Go engines will be added here.</em>
      </div>
    </div>
  );
}

function AppRoot() {
  const [token, setToken] = useState<string | null>(localStorage.getItem("token"));
  const [view, setView] = useState<{ name: "auth" | "lobby" | "map" | "game" | "go"; payload?: any }>(
    token ? { name: "lobby" } : { name: "auth" }
  );

  useEffect(() => {
    if (token) setView({ name: "lobby" });
  }, [token]);

  const handleCreate = (mode: string) => {
    // create game via API
    if (!token) return alert("not authenticated");
    fetch("/api/games", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ mode }),
    })
      .then((r) => r.json())
      .then((json) => {
        const id = json?.game?.id;
        if (id) {
          setView({ name: "game", payload: { id, mode } });
        } else {
          alert("failed to create game");
        }
      })
      .catch((e) => {
        console.error(e);
        alert("create failed");
      });
  };

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", maxWidth: 900, margin: "12px auto" }}>
      <header style={{ marginBottom: 12 }}>
        <h1>colonst.io — prototype</h1>
      </header>

      {view.name === "auth" && <AuthPane onToken={(t) => setToken(t)} />}

      {view.name === "lobby" && <Lobby token={token} onCreate={handleCreate} onOpenMapEditor={() => setView({ name: "map" })} onPlayGo={() => setView({ name: "go" })} />}

      {view.name === "map" && <MapEditor onBack={() => setView({ name: "lobby" })} />}

      {view.name === "game" && (view.payload?.mode === "sea-farers" ? <SeaFarers token={token} gameId={view.payload?.id} onBack={() => setView({ name: "lobby" })} /> : <GameView token={token} mode={view.payload?.mode || "unknown"} onBack={() => setView({ name: "lobby" })} />)}

      {view.name === "go" && <GameView token={token} mode={"go"} onBack={() => setView({ name: "lobby" })} />}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<AppRoot />);