export class ChatRoomView {
  constructor() {
    this.lobbySection = document.getElementById("v2-lobby-section");
    this.roomSection = document.getElementById("v2-room-section");
    this.titleEl = document.getElementById("current-room-title");
    this.seatNumEl = document.getElementById("current-seat-number");
    this.expiresEl = document.getElementById("current-room-expires");
    this.statusEl = document.getElementById("socket-status-text");
    this.leaveBtn = document.getElementById("leave-room-btn");

    this.scrollArea = document.getElementById("message-scroll-area");
    this.historyListEl = document.getElementById("history-messages-list");
    this.liveListEl = document.getElementById("live-messages-list");
    this.sendFormEl = document.getElementById("send-message-form");
    this.senderNameInput = document.getElementById("sender-name-input");
    this.contentInput = document.getElementById("message-content-input");
    this.sendBtn = document.getElementById("send-message-btn");

    this.renderedMessageIds = new Set();
    this.expiryTimerId = null;
  }

  enterRoom(session, onExpired) {
    this.clearMessages();
    this.stopExpiryTimer();

    this.titleEl.textContent = session.roomName;
    this.seatNumEl.textContent = String(session.seatNumber);
    this.expiresEl.textContent = new Date(session.expiresAt).toLocaleTimeString("ja-JP", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    this.setConnectionState(false, "接続中...");
    this.lobbySection.classList.add("hidden");
    this.roomSection.classList.remove("hidden");

    const expireMs = new Date(session.expiresAt).getTime();
    this.expiryTimerId = window.setInterval(() => {
      if (Date.now() >= expireMs) {
        this.stopExpiryTimer();
        if (onExpired) onExpired();
      }
    }, 1000);
  }

  stopExpiryTimer() {
    if (this.expiryTimerId !== null) {
      window.clearInterval(this.expiryTimerId);
      this.expiryTimerId = null;
    }
  }

  exitToLobby() {
    this.stopExpiryTimer();
    this.clearMessages();
    this.roomSection.classList.add("hidden");
    this.lobbySection.classList.remove("hidden");
  }

  clearMessages() {
    this.renderedMessageIds.clear();
    this.historyListEl.innerHTML = "";
    this.liveListEl.innerHTML = "";
    this.contentInput.value = "";
  }

  setConnectionState(isConnected, labelText) {
    this.statusEl.textContent = labelText;
    this.sendBtn.disabled = !isConnected;
  }

  renderHistory(messages) {
    for (const msg of messages) {
      this.appendMessageElement(this.historyListEl, msg);
    }
    this.scrollToBottom();
  }

  appendLiveMessage(msg) {
    this.appendMessageElement(this.liveListEl, msg);
    this.scrollToBottom();
  }

  appendMessageElement(container, msg) {
    const msgId = Number(msg.id);
    if (this.renderedMessageIds.has(msgId)) {
      return;
    }
    this.renderedMessageIds.add(msgId);

    const item = document.createElement("div");
    item.className = "msg-item";

    const meta = document.createElement("div");
    meta.className = "msg-meta";
    const timeStr = new Date(msg.created_at).toLocaleTimeString("ja-JP", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    meta.textContent = `${msg.sender_name} (${timeStr})`;

    const body = document.createElement("div");
    body.className = "msg-body";
    body.textContent = msg.content;

    item.appendChild(meta);
    item.appendChild(body);
    container.appendChild(item);
  }

  scrollToBottom() {
    this.scrollArea.scrollTop = this.scrollArea.scrollHeight;
  }

  bindLeave(handler) {
    this.leaveBtn.addEventListener("click", () => handler());
  }

  bindSendSubmit(handler) {
    this.sendFormEl.addEventListener("submit", (e) => {
      e.preventDefault();
      const content = this.contentInput.value;
      const senderName = this.senderNameInput.value;
      if (!content.trim()) return;
      handler({ content, senderName });
      this.contentInput.value = "";
      this.contentInput.focus();
    });
  }
}