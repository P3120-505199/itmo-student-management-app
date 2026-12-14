import { WebSocketServer } from 'ws';
import { extractAccessToken, verifyAccessToken } from './auth.js';

const peers = new Map();

/** WebSocket is used only for WebRTC signaling / peer discovery between ADMIN browsers. */
export function attachRealtime(server) {
  const wss = new WebSocketServer({ server, path: '/ws/signaling' });
  wss.on('connection', (ws, req) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const token = url.searchParams.get('token') || extractAccessToken(req.headers);
      const user = verifyAccessToken(token);
      if (user.role !== 'ADMIN') throw new Error('ADMIN access token required');
      ws.user = { username: user.username, role: user.role, peerId: null };
      ws.authExpiry = setTimeout(() => ws.close(4401, 'Access token expired'),
        Math.max(0, user.exp * 1000 - Date.now()));
    } catch {
      ws.close(4401, 'Unauthorized ADMIN session');
      return;
    }
    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'register' && typeof msg.peerId === 'string') {
        ws.user.peerId = msg.peerId;
        peers.set(msg.peerId, ws);
        ws.send(JSON.stringify({ type: 'peers', peers: [...peers.keys()].filter(x => x !== msg.peerId) }));
        for (const [id, p] of peers) {
          if (id !== msg.peerId && p.readyState === 1) p.send(JSON.stringify({ type: 'peer-joined', peerId: msg.peerId }));
        }
        return;
      }
      if (['offer', 'answer', 'ice-candidate'].includes(msg.type) && typeof msg.to === 'string') {
        const target = peers.get(msg.to);
        if (target?.readyState === 1) target.send(JSON.stringify({ ...msg, from: ws.user.peerId }));
      }
    });
    ws.on('close', () => {
      clearTimeout(ws.authExpiry);
      const id = ws.user.peerId;
      if (id && peers.get(id) === ws) peers.delete(id);
      if (id) {
        for (const p of peers.values()) {
          if (p.readyState === 1) p.send(JSON.stringify({ type: 'peer-left', peerId: id }));
        }
      }
    });
  });
  return {
    broadcast(event, type = 'student-event') {
      // One connected ADMIN acts as publisher. The browser relays this event to
      // the other ADMIN browsers over their established RTCDataChannels.
      for (const ws of peers.values()) {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type, event }));
          break;
        }
      }
    },
    get count() { return peers.size; }
  };
}
