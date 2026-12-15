export async function fetchActiveRooms() {
  const res = await fetch("/chat/v2/api/rooms");
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || "一覧の取得に失敗しました。");
  }
  return data.rooms;
 cache: "no-store"
}

export async function createRoom(payload) {
  const res = await fetch("/chat/v2/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || "ルームの作成に失敗しました。");
  }
  return data.room;
}

export async function joinRoom(roomId, password, tabId) {
  const res = await fetch(`/chat/v2/api/rooms/${encodeURIComponent(roomId)}/join`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Client-Tab-Id": tabId,
    },
    body: JSON.stringify({ password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || "入室に失敗しました。");
  }
  return data;
}

export async function rejoinRoom(roomId, seatToken) {
  const res = await fetch(`/chat/v2/api/rooms/${encodeURIComponent(roomId)}/rejoin`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Seat-Token": seatToken,
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || "再入室に失敗しました。");
  }
  return data;
}

export async function leaveRoom(roomId, seatToken) {
  const res = await fetch(`/chat/v2/api/rooms/${encodeURIComponent(roomId)}/leave`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Seat-Token": seatToken,
    },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.message || "退出処理に失敗しました。");
  }
}

export async function fetchRoomMessages(roomId, seatToken) {
  const res = await fetch(`/chat/v2/api/rooms/${encodeURIComponent(roomId)}/messages`, {
    headers: {
      "X-Seat-Token": seatToken,
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || "履歴の取得に失敗しました。");
  }
  return data.messages;
}