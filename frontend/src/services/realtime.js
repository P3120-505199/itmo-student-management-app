const peers = new Map();
let socket;
let peerId;
let stopped = false;
const seenEvents = new Set();

function signalingUrl() {
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    return `${scheme}//${location.host}/ws/signaling`;
}
function sendSignal(message) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}
function emitRagProgress(event) {
    if (!event?.jobId) return;
    window.dispatchEvent(new CustomEvent('rag:progress', { detail: event }));
}
function emitStudentEvent(event) {
    if (event?.eventId && seenEvents.has(event.eventId)) return;
    if (event?.eventId) {
        seenEvents.add(event.eventId);
        if (seenEvents.size > 500) seenEvents.delete(seenEvents.values().next().value);
    }
    window.dispatchEvent(new CustomEvent("students:changed", { detail: event }));
}
function relayOverDataChannels(event, type = 'student-event') {
    const payload = JSON.stringify({ type, event });
    for (const entry of peers.values()) {
        const channel = entry.channel;
        if (channel?.readyState === "open") channel.send(payload);
        else {
            entry.pending.push({ type, event });
            if (entry.pending.length > 100) entry.pending.shift();
        }
    }
}
function createPeer(id, initiator = false) {
    if (peers.has(id)) return peers.get(id);
    const iceServers = [{ urls: import.meta.env.VITE_STUN_URL || "stun:stun.l.google.com:19302" }];
    if (import.meta.env.VITE_TURN_URL) {
        iceServers.push({
            urls: import.meta.env.VITE_TURN_URL,
            username: import.meta.env.VITE_TURN_USERNAME || "",
            credential: import.meta.env.VITE_TURN_CREDENTIAL || ""
        });
    }
    const pc = new RTCPeerConnection({ iceServers });
    const entry = { pc, channel: null, pending: [] };
    peers.set(id, entry);
    pc.onicecandidate = e => {
        if (e.candidate) sendSignal({ type: "ice-candidate", to: id, candidate: e.candidate });
    };
    pc.ondatachannel = e => attachChannel(entry, e.channel);
    if (initiator) attachChannel(entry, pc.createDataChannel("student-notifications", { ordered: true }));
    pc.onconnectionstatechange = () => {
        if (["failed", "closed"].includes(pc.connectionState)) {
            pc.close(); peers.delete(id);
        }
    };
    return entry;
}
function attachChannel(entry, channel) {
    entry.channel = channel;
    channel.onopen = () => {
        for (const pending of entry.pending.splice(0)) {
            if (channel.readyState === "open") channel.send(JSON.stringify(pending));
        }
    };
    channel.onmessage = e => {
        try {
            const message = JSON.parse(e.data);
            if (message.type === "student-event") emitStudentEvent(message.event);
            else if (message.type === "rag-progress") emitRagProgress(message.event);
        } catch { /* ignore malformed peer messages */ }
    };
}
async function offerTo(id) {
    const entry = createPeer(id, true);
    try {
        const offer = await entry.pc.createOffer();
        await entry.pc.setLocalDescription(offer);
        sendSignal({ type: "offer", to: id, description: entry.pc.localDescription });
    } catch (error) { console.error("WebRTC offer failed", error); }
}
async function handleSignal(message) {
    if (message.type === "peers") {
        for (const id of message.peers) if (peerId < id) await offerTo(id);
    } else if (message.type === "peer-joined") {
        await offerTo(message.peerId);
    } else if (message.type === "peer-left") {
        const entry = peers.get(message.peerId);
        entry?.pc.close(); peers.delete(message.peerId);
    } else if (message.type === "offer") {
        const entry = createPeer(message.from, false);
        await entry.pc.setRemoteDescription(message.description);
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        sendSignal({ type: "answer", to: message.from, description: entry.pc.localDescription });
    } else if (message.type === "answer") {
        const entry = peers.get(message.from);
        if (entry) await entry.pc.setRemoteDescription(message.description);
    } else if (message.type === "ice-candidate") {
        const entry = peers.get(message.from);
        if (entry && message.candidate) {
            try { await entry.pc.addIceCandidate(message.candidate); } catch (e) { console.warn(e); }
        }
    } else if (message.type === "student-event") {
        emitStudentEvent(message.event);
        relayOverDataChannels(message.event);
    } else if (message.type === "rag-progress") {
        emitRagProgress(message.event);
        relayOverDataChannels(message.event, 'rag-progress');
    }
}
export function startRealtime() {
    stopped = false;
    if (socket) return;
    peerId = crypto.randomUUID();
    socket = new WebSocket(signalingUrl()); // HttpOnly access_token cookie is sent by browser
    socket.onopen = () => sendSignal({ type: "register", peerId });
    socket.onmessage = async e => {
        try { await handleSignal(JSON.parse(e.data)); }
        catch (error) { console.error("Realtime signaling error", error); }
    };
    socket.onclose = () => {
        socket = null;
        for (const entry of peers.values()) entry.pc.close();
        peers.clear();
        if (!stopped) setTimeout(startRealtime, 2500);
    };
    socket.onerror = () => socket?.close();
}
export function stopRealtime() {
    stopped = true;
    socket?.close(); socket = null;
    for (const entry of peers.values()) entry.pc.close();
    peers.clear();
}
