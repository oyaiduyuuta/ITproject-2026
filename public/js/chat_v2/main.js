import {
  fetchActiveRooms,
  createRoom,
  joinRoom,
  rejoinRoom,
  leaveRoom,
  fetchRoomMessages,
} from "./apiClient.js";
import { RoomListView } from "./roomListView.js";
import { ChatRoomView } from "./chatRoomView.js";
import { ChatV2SocketClient } from "./socketClient.js";

const SESSION_KEY = "chat_v2_session";
const TAB_ID_KEY = "chat_v2_tab_id";

const listView = new RoomListView();
const roomView = new ChatRoomView();
const socketClient = new ChatV2SocketClient();
let activeRoomId = null;

function getTabId() {
  let tabId = sessionStorage.getItem(TAB_ID_KEY);
  if (!tabId) {
    tabId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    sessionStorage.setItem(TAB_ID_KEY, tabId);
  }
  return tabId;
}

async function loadRooms() {
  try {
    const rooms = await fetchActiveRooms();
    listView.renderRooms(rooms, (room) => {
      listView.openJoinForm(room);
    });
  } catch (err) {
    listView.showAlert(err.message, "error");
  }
}

async function handleRoomEnded(noticeMessage) {
  socketClient.disconnect();
  activeRoomId = null;
  sessionStorage.removeItem(SESSION_KEY);
  roomView.exitToLobby();
  listView.showAlert(noticeMessage, "error");
  await loadRooms();
}

async function activateRoomSession(session) {
  activeRoomId = session.roomId;
  roomView.enterRoom(session, () => {
    handleRoomEnded("このルームは終了時刻に達したため終了しました。");
  });

  // 1. 履歴20件を古い順で取得・描画
  const history = await fetchRoomMessages(session.roomId, session.seatToken);
  if (activeRoomId !== session.roomId) return;
  roomView.renderHistory(history);

  // 2. Socket.IO (/chat-v2) へ接続
  socketClient.connect({
    roomId: session.roomId,
    seatToken: session.seatToken,
    onConnect: async () => {
      roomView.setConnectionState(true, "オンライン（接続済み）");
      // 再接続時も最新履歴を再取得（renderedMessageIds により重複描画を防止）
      try {
        const latestHistory = await fetchRoomMessages(session.roomId, session.seatToken);
        if (activeRoomId === session.roomId) {
          roomView.renderHistory(latestHistory);
        }
      } catch (_e) {
        // 終了時などは onRoomClosed 側で処理
      }
    },
    onDisconnect: () => {
      roomView.setConnectionState(false, "切断中（送信停止）");
    },
    onMessage: (msg) => {
      if (msg.room_id !== activeRoomId) return;
      roomView.appendLiveMessage(msg);
    },
    onRoomClosed: (msg) => {
      handleRoomEnded(msg);
    },
    onError: (errMsg) => {
      listView.showAlert(errMsg, "error");
    },
  });
}

listView.bindCreateSubmit(async (payload) => {
  try {
    const created = await createRoom(payload);
    listView.resetCreateForm();
    listView.showAlert(
      `ルーム「${created.room_name}」を作成しました。入室するには一覧から選択してパスワードを入力してください。`,
      "success"
    );
    await loadRooms();
  } catch (err) {
    listView.showAlert(err.message, "error");
  }
});

listView.bindJoinSubmit(async (roomId, password) => {
  try {
    socketClient.disconnect();
    activeRoomId = null;
    const existingRaw = sessionStorage.getItem(SESSION_KEY);
    if (existingRaw) {
      const existing = JSON.parse(existingRaw);
      await leaveRoom(existing.roomId, existing.seatToken).catch(() => {});
      sessionStorage.removeItem(SESSION_KEY);
    }

    const session = await joinRoom(roomId, password, getTabId());
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    listView.hideJoinForm();
    listView.clearAlert();
    await activateRoomSession(session);
  } catch (err) {
    listView.showAlert(err.message, "error");
  }
});

roomView.bindSendSubmit(({ content, senderName }) => {
  try {
    listView.clearAlert();
    socketClient.sendMessage({ content, senderName });
  } catch (err) {
    listView.showAlert(err.message, "error");
  }
});

roomView.bindLeave(async () => {
  socketClient.disconnect();
  activeRoomId = null;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) {
      const session = JSON.parse(raw);
      await leaveRoom(session.roomId, session.seatToken);
    }
  } catch (err) {
    listView.showAlert(err.message, "error");
  } finally {
    sessionStorage.removeItem(SESSION_KEY);
    roomView.exitToLobby();
    await loadRooms();
  }
});

listView.bindRefresh(() => {
  listView.clearAlert();
  loadRooms();
});

// 初期起動時：有効な入室情報が同一タブにあれば同じ席で自動再入室
async function init() {
  const existingRaw = sessionStorage.getItem(SESSION_KEY);
  if (existingRaw) {
    try {
      const saved = JSON.parse(existingRaw);
      const restored = await rejoinRoom(saved.roomId, saved.seatToken);
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(restored));
      await activateRoomSession(restored);
      return;
    } catch (err) {
      sessionStorage.removeItem(SESSION_KEY);
      listView.showAlert(err.message, "error");
    }
  }
  await loadRooms();
}

init();