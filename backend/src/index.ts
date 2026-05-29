import express from "express";
import http from "http";
import { WebSocketServer } from "ws";
import cors from "cors";
import fs from "fs";
import path from "path";
import crypto from "crypto";

type User = {
  id: string;
  username: string;
  passwordHash: string;
  salt: string;
};

type Session = {
  token: string;
  userId: string;
  createdAt: number;
};

const DATA_DIR = path.join(process.cwd(), "backend", "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, JSON.stringify([]));
  if (!fs.existsSync(SESSIONS_FILE)) fs.writeFileSync(SESSIONS_FILE, JSON.stringify([]));
}

ensureDataDir();

function readUsers(): User[] {
  return JSON.parse(fs.readFileSync(USERS_FILE, "utf8")) as User[];
}
function writeUsers(users: User[]) {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

function readSessions(): Session[] {
  return JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8")) as Session[];
}
function writeSessions(sessions: Session[]) {
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2));
}

function hashPassword(password: string, salt: string) {
  // scrypt sync is available in Node.js; keylen 64
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function createUser(username: string, password: string): User {
  const users = readUsers();
  const exists = users.find((u) => u.username === username);
  if (exists) throw new Error("user_exists");
  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = hashPassword(password, salt);
  const user: User = { id, username, passwordHash, salt };
  users.push(user);
  writeUsers(users);
  return user;
}

function authenticateUser(username: string, password: string): User | null {
  const users = readUsers();
  const u = users.find((x) => x.username === username);
  if (!u) return null;
  const candidate = hashPassword(password, u.salt);
  return candidate === u.passwordHash ? u : null;
}

function createSession(userId: string): Session {
  const sessions = readSessions();
  const token = crypto.randomBytes(32).toString("hex");
  const session: Session = { token, userId, createdAt: Date.now() };
  sessions.push(session);
  writeSessions(sessions);
  return session;
}

function getSession(token: string): Session | null {
  const sessions = readSessions();
  return sessions.find((s) => s.token === token) || null;
}

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.post("/auth/register", (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: "username_and_password_required" });
  try {
    const user = createUser(username, password);
    const session = createSession(user.id);
    res.json({ user: { id: user.id, username: user.username }, token: session.token });
  } catch (err: any) {
    if (err.message === "user_exists") return res.status(409).json({ error: "user_exists" });
    console.error(err);
    res.status(500).json({ error: "internal_error" });
  }
});

app.post("/auth/login", (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: "username_and_password_required" });
  const user = authenticateUser(username, password);
  if (!user) return res.status(401).json({ error: "invalid_credentials" });
  const session = createSession(user.id);
  res.json({ user: { id: user.id, username: user.username }, token: session.token });
});

function authMiddleware(req: express.Request, res: express.Response, next: express.NextFunction) {
  const auth = req.header("authorization") || "";
  const m = auth.match(/^Bearer (.+)$/);
  if (!m) return res.status(401).json({ error: "missing_token" });
  const token = m[1];
  const session = getSession(token);
  if (!session) return res.status(401).json({ error: "invalid_token" });
  const users = readUsers();
  const user = users.find((u) => u.id === session.userId);
  if (!user) return res.status(401).json({ error: "invalid_token" });
  (req as any).user = { id: user.id, username: user.username };
  next();
}

app.get("/api/me", authMiddleware, (req, res) => {
  res.json({ user: (req as any).user });
});

// minimal game session management placeholder
type GameSession = {
  id: string;
  players: string[]; // user ids
  createdAt: number;
  mode: "sea-farers" | "catan" | "go" | "custom";
  map?: any;
};

const GAME_FILE = path.join(DATA_DIR, "games.json");
if (!fs.existsSync(GAME_FILE)) fs.writeFileSync(GAME_FILE, JSON.stringify([]));
function readGames(): GameSession[] {
  return JSON.parse(fs.readFileSync(GAME_FILE, "utf8")) as GameSession[];
}
function writeGames(games: GameSession[]) {
  fs.writeFileSync(GAME_FILE, JSON.stringify(games, null, 2));
}

app.post("/api/games", authMiddleware, (req, res) => {
  const body = req.body || {};
  const id = crypto.randomUUID();
  const game: GameSession = {
    id,
    players: [(req as any).user.id],
    createdAt: Date.now(),
    mode: body.mode || "custom",
    map: body.map || null,
  };
  const games = readGames();
  games.push(game);
  writeGames(games);
  res.json({ game });
});

app.get("/api/games/:id", authMiddleware, (req, res) => {
  const games = readGames();
  const g = games.find((x) => x.id === req.params.id);
  if (!g) return res.status(404).json({ error: "not_found" });
  res.json({ game: g });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

// Simple room + Sea Farers micro-engine implementation.
// Connections must provide ?token=...&game=GAME_ID
const wsToUser = new Map<any, { userId: string; username: string; gameId?: string }>();
const rooms = new Map<string, Set<any>>(); // gameId -> Set<WebSocket>
const gameStates = new Map<string, any>(); // gameId -> GameState

function broadcastToGame(gameId: string, payload: any) {
  const clients = rooms.get(gameId);
  if (!clients) return;
  const msg = JSON.stringify(payload);
  for (const c of clients) {
    if (c && (c as any).readyState === 1) (c as any).send(msg);
  }
}

function loadOrCreateGameState(gameId: string) {
  if (gameStates.has(gameId)) return gameStates.get(gameId);
  // try to load persisted game from games.json
  const persisted = readGames().find((g) => g.id === gameId);
  const state = persisted?.map?.engineState || {
    id: gameId,
    mode: "sea-farers",
    players: [] as { id: string; username: string }[],
    currentTurnIndex: 0,
    turnNumber: 0,
    started: false,
    ships: [] as { id: string; owner: string; r: number; c: number }[],
    settlements: [] as { owner: string; r: number; c: number }[],
    map: persisted?.map || { tiles: [] },
  };
  gameStates.set(gameId, state);
  return state;
}

function persistGameState(gameId: string) {
  try {
    const games = readGames();
    const idx = games.findIndex((g) => g.id === gameId);
    const state = gameStates.get(gameId);
    if (idx >= 0) {
      games[idx].map = { ...games[idx].map, engineState: state };
    } else {
      games.push({
        id: gameId,
        players: state.players.map((p: any) => p.id),
        createdAt: Date.now(),
        mode: "sea-farers",
        map: { engineState: state },
      });
    }
    writeGames(games);
  } catch (e) {
    console.error("persistGameState failed", e);
  }
}

wss.on("connection", (ws: any, req: any) => {
  const url = new URL(req.url || "", `http://${req.headers.host}`);
  const token = url.searchParams.get("token");
  const gameId = url.searchParams.get("game");
  const session = token ? getSession(token) : null;
  if (!session) {
    ws.send(JSON.stringify({ type: "error", message: "missing_or_invalid_token" }));
    ws.close();
    return;
  }
  const users = readUsers();
  const user = users.find((u) => u.id === session.userId);
  if (!user) {
    ws.send(JSON.stringify({ type: "error", message: "invalid_user" }));
    ws.close();
    return;
  }

  wsToUser.set(ws, { userId: user.id, username: user.username, gameId: gameId || undefined });

  if (gameId) {
    if (!rooms.has(gameId)) rooms.set(gameId, new Set());
    rooms.get(gameId)!.add(ws);
    const state = loadOrCreateGameState(gameId);
    // auto-add player to game state if not present (joining)
    if (!state.players.find((p: any) => p.id === user.id)) {
      state.players.push({ id: user.id, username: user.username });
      persistGameState(gameId);
    }
    // send current state to newly connected client
    ws.send(JSON.stringify({ type: "state", state }));
    // notify others
    broadcastToGame(gameId, { type: "presence", user: { id: user.id, username: user.username } });
  } else {
    // no game specified, allow simple presence connection
    ws.send(JSON.stringify({ type: "connected", user: { id: user.id, username: user.username } }));
  }

  ws.on("message", (msg: any) => {
    try {
      const parsed = typeof msg === "string" ? JSON.parse(msg) : JSON.parse(msg.toString());
      const meta = wsToUser.get(ws);
      if (!meta) {
        ws.send(JSON.stringify({ type: "error", message: "unknown_connection" }));
        return;
      }
      const uid = meta.userId;
      const uname = meta.username;
      const gid = parsed.gameId || meta.gameId;

      // keep-alive / ping
      if (parsed.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
        return;
      }

      // join a game by id (alternative to ?game=)
      if (parsed.type === "join" && parsed.gameId) {
        const joinId = parsed.gameId;
        meta.gameId = joinId;
        if (!rooms.has(joinId)) rooms.set(joinId, new Set());
        rooms.get(joinId)!.add(ws);
        const state = loadOrCreateGameState(joinId);
        if (!state.players.find((p: any) => p.id === uid)) {
          state.players.push({ id: uid, username: uname });
          persistGameState(joinId);
        }
        ws.send(JSON.stringify({ type: "state", state }));
        broadcastToGame(joinId, { type: "presence", user: { id: uid, username: uname } });
        return;
      }

      // game actions for sea-farers
      if (parsed.type === "action" && gid) {
        const state = loadOrCreateGameState(gid);

        // helper to broadcast updated state after changes
        const saveAndBroadcast = () => {
          persistGameState(gid);
          broadcastToGame(gid, { type: "state", state });
        };

        const action = parsed.action || {};
        switch (action.type) {
          case "start_game":
            if (!state.started) {
              state.started = true;
              state.currentTurnIndex = 0;
              state.turnNumber = 1;
              saveAndBroadcast();
            }
            break;
          case "end_turn":
            state.currentTurnIndex = (state.currentTurnIndex + 1) % Math.max(1, state.players.length);
            state.turnNumber += 1;
            saveAndBroadcast();
            break;
          case "build_ship":
            // basic: place ship at given coords, ensure owner provided
            {
              const { r, c } = action;
              const id = crypto.randomBytes(8).toString("hex");
              state.ships.push({ id, owner: uid, r: Number(r), c: Number(c) });
              saveAndBroadcast();
            }
            break;
          case "move_ship":
            {
              const { shipId, r, c } = action;
              const ship = state.ships.find((s: any) => s.id === shipId && s.owner === uid);
              if (ship) {
                ship.r = Number(r);
                ship.c = Number(c);
                saveAndBroadcast();
              } else {
                ws.send(JSON.stringify({ type: "error", message: "ship_not_found_or_not_owner" }));
              }
            }
            break;
          case "place_settlement":
            {
              const { r, c } = action;
              // naive check: prevent duplicate at same coords
              const exists = state.settlements.find((s: any) => s.r === Number(r) && s.c === Number(c));
              if (!exists) {
                state.settlements.push({ owner: uid, r: Number(r), c: Number(c) });
                saveAndBroadcast();
              } else {
                ws.send(JSON.stringify({ type: "error", message: "tile_occupied" }));
              }
            }
            break;
          default:
            ws.send(JSON.stringify({ type: "error", message: "unknown_action" }));
            break;
        }
        return;
      }

      // generic broadcast within the same game (chat, events)
      if (parsed.type === "chat" && gid) {
        broadcastToGame(gid, { type: "chat", from: { id: uid, username: uname }, text: parsed.text });
        return;
      }

      ws.send(JSON.stringify({ type: "error", message: "unhandled_message" }));
    } catch (e) {
      ws.send(JSON.stringify({ type: "error", message: "invalid_message" }));
    }
  });

  ws.on("close", () => {
    const meta = wsToUser.get(ws);
    if (meta?.gameId) {
      const set = rooms.get(meta.gameId);
      if (set) {
        set.delete(ws);
        broadcastToGame(meta.gameId, { type: "presence", user: { id: meta.userId, username: meta.username, left: true } });
        if (set.size === 0) {
          rooms.delete(meta.gameId);
        }
      }
    }
    wsToUser.delete(ws);
    console.log("ws closed");
  });
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
server.listen(PORT, () => console.log(`Backend listening on ${PORT}`));