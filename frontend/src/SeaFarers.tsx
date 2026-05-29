import React, { useEffect, useRef, useState } from "react";

type EngineState = {
  id: string;
  mode: string;
  players: { id: string; username: string }[];
  currentTurnIndex: number;
  turnNumber: number;
  started: boolean;
  ships: { id: string; owner: string; r: number; c: number }[];
  settlements: { owner: string; r: number; c: number }[];
  map: { tiles?: string[][]; [k: string]: any };
};

export default function SeaFarers({
  token,
  gameId,
  onBack,
}: {
  token: string | null;
  gameId: string;
  onBack: () => void;
}) {
  const [state, setState] = useState<EngineState | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [shipCoord, setShipCoord] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [moveTarget, setMoveTarget] = useState<{ shipId: string; r: number; c: number }>({ shipId: "", r: 0, c: 0 });
  const [settlementCoord, setSettlementCoord] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [chat, setChat] = useState("");
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!token || !gameId) return;
    const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?token=${encodeURIComponent(token)}&game=${encodeURIComponent(gameId)}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;
    ws.addEventListener("open", () => appendLog("ws open"));
    ws.addEventListener("message", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        handleMessage(data);
      } catch {
        appendLog("raw: " + String(ev.data));
      }
    });
    ws.addEventListener("close", () => appendLog("ws closed"));
    ws.addEventListener("error", (e) => appendLog("ws error"));
    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [token, gameId]);

  function appendLog(s: string) {
    setLog((l) => [...l.slice(-200), `${new Date().toLocaleTimeString()} ${s}`]);
  }

  function handleMessage(msg: any) {
    switch (msg.type) {
      case "state":
        setState(msg.state);
        appendLog("state received");
        break;
      case "chat":
        appendLog(`[chat] ${msg.from?.username}: ${msg.text}`);
        break;
      case "presence":
        appendLog(`[presence] ${msg.user.username}${msg.user.left ? " left" : " joined"}`);
        break;
      case "error":
        appendLog(`[error] ${msg.message}`);
        break;
      default:
        appendLog(`unknown msg: ${JSON.stringify(msg)}`);
        break;
    }
  }

  function send(payload: any) {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    } else {
      appendLog("ws not open");
    }
  }

  function startGame() {
    send({ type: "action", gameId, action: { type: "start_game" } });
  }
  function endTurn() {
    send({ type: "action", gameId, action: { type: "end_turn" } });
  }
  function buildShip() {
    send({ type: "action", gameId, action: { type: "build_ship", r: shipCoord.r, c: shipCoord.c } });
  }
  function moveShip() {
    send({ type: "action", gameId, action: { type: "move_ship", shipId: moveTarget.shipId, r: moveTarget.r, c: moveTarget.c } });
  }
  function placeSettlement() {
    send({ type: "action", gameId, action: { type: "place_settlement", r: settlementCoord.r, c: settlementCoord.c } });
  }
  function sendChat() {
    if (!chat.trim()) return;
    send({ type: "chat", gameId, text: chat });
    setChat("");
  }

  return (
    <div style={{ padding: 12 }}>
      <h2>Sea Farers — Game {gameId}</h2>
      <div style={{ display: "flex", gap: 12 }}>
        <div style={{ minWidth: 320 }}>
          <h3>Players</h3>
          <ol>
            {state?.players.map((p) => (
              <li key={p.id}>
                {p.username} {state?.players[state.currentTurnIndex]?.id === p.id && <strong>(turn)</strong>}
              </li>
            )) ?? <li>none</li>}
          </ol>

          <div style={{ marginTop: 8 }}>
            <button onClick={startGame}>Start Game</button>{" "}
            <button onClick={endTurn}>End Turn</button>{" "}
            <button onClick={onBack}>Leave</button>
          </div>

          <h4 style={{ marginTop: 12 }}>Build Ship</h4>
          <label>r: <input type="number" value={shipCoord.r} onChange={(e) => setShipCoord({ ...shipCoord, r: Number(e.target.value) })} style={{ width: 60 }} /></label>{" "}
          <label>c: <input type="number" value={shipCoord.c} onChange={(e) => setShipCoord({ ...shipCoord, c: Number(e.target.value) })} style={{ width: 60 }} /></label>{" "}
          <button onClick={buildShip}>Build</button>

          <h4 style={{ marginTop: 8 }}>Move Ship</h4>
          <label>shipId: <input value={moveTarget.shipId} onChange={(e) => setMoveTarget({ ...moveTarget, shipId: e.target.value })} /></label><br />
          <label>r: <input type="number" value={moveTarget.r} onChange={(e) => setMoveTarget({ ...moveTarget, r: Number(e.target.value) })} style={{ width: 60 }} /></label>{" "}
          <label>c: <input type="number" value={moveTarget.c} onChange={(e) => setMoveTarget({ ...moveTarget, c: Number(e.target.value) })} style={{ width: 60 }} /></label>{" "}
          <button onClick={moveShip}>Move</button>

          <h4 style={{ marginTop: 8 }}>Place Settlement</h4>
          <label>r: <input type="number" value={settlementCoord.r} onChange={(e) => setSettlementCoord({ ...settlementCoord, r: Number(e.target.value) })} style={{ width: 60 }} /></label>{" "}
          <label>c: <input type="number" value={settlementCoord.c} onChange={(e) => setSettlementCoord({ ...settlementCoord, c: Number(e.target.value) })} style={{ width: 60 }} /></label>{" "}
          <button onClick={placeSettlement}>Place</button>

          <h4 style={{ marginTop: 12 }}>Ships</h4>
          <ul>
            {state?.ships.map((s) => (
              <li key={s.id}>
                {s.id} — owner: {s.owner} at ({s.r},{s.c})
              </li>
            )) ?? <li>no ships</li>}
          </ul>

          <h4 style={{ marginTop: 12 }}>Settlements</h4>
          <ul>
            {state?.settlements.map((s, i) => (
              <li key={i}>
                owner: {s.owner} at ({s.r},{s.c})
              </li>
            )) ?? <li>none</li>}
          </ul>
        </div>

        <div style={{ flex: 1 }}>
          <h3>Map</h3>
          <div>
            {state?.map?.tiles && Array.isArray(state.map.tiles) ? (
              <div style={{ display: "grid", gridTemplateColumns: `repeat(${state.map.tiles[0]?.length || 0}, 28px)`, gap: 2 }}>
                {state.map.tiles.flatMap((row: string[], r: number) =>
                  row.map((t: string, c: number) => {
                    const hasShip = state?.ships.find((s) => s.r === r && s.c === c);
                    const hasSettlement = state?.settlements.find((s) => s.r === r && s.c === c);
                    return (
                      <div key={`${r}-${c}`} style={{ width: 28, height: 28, background: t === "sea" ? "#7ec8ff" : "#d2b48c", border: "1px solid #333", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10 }}>
                        {hasSettlement ? "H" : hasShip ? "⛵" : ""}
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              <div>No map tiles</div>
            )}
          </div>

          <h4 style={{ marginTop: 12 }}>Chat</h4>
          <div style={{ display: "flex", gap: 8 }}>
            <input value={chat} onChange={(e) => setChat(e.target.value)} style={{ flex: 1 }} />
            <button onClick={sendChat}>Send</button>
          </div>

          <h4 style={{ marginTop: 12 }}>Log</h4>
          <div style={{ maxHeight: 240, overflow: "auto", background: "#111", color: "#eee", padding: 8 }}>
            {log.map((l, i) => (
              <div key={i} style={{ fontFamily: "monospace", fontSize: 12 }}>{l}</div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}