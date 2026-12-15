export class RoomListView {
  constructor() {
    this.alertEl = document.getElementById("v2-alert");
    this.formEl = document.getElementById("create-room-form");
    this.tbodyEl = document.getElementById("room-list-tbody");
    this.countEl = document.getElementById("active-room-count");
    this.refreshBtn = document.getElementById("refresh-rooms-btn");

    this.joinCard = document.getElementById("join-room-card");
    this.joinTargetNameEl = document.getElementById("join-target-room-name");
    this.joinFormEl = document.getElementById("join-room-form");
    this.joinPasswordEl = document.getElementById("join-password");
    this.cancelJoinBtn = document.getElementById("cancel-join-btn");
    this.selectedRoomId = null;

    this.cancelJoinBtn.addEventListener("click", () => this.hideJoinForm());
  }

  showAlert(message, type = "error") {
    this.alertEl.textContent = message;
    this.alertEl.className = `alert ${type}`;
  }

  clearAlert() {
    this.alertEl.textContent = "";
    this.alertEl.className = "alert";
  }

  openJoinForm(room) {
    this.clearAlert();
    this.selectedRoomId = room.id;
    this.joinTargetNameEl.textContent = room.room_name;
    this.joinFormEl.reset();
    this.joinCard.classList.remove("hidden");
    this.joinPasswordEl.focus();
  }

  hideJoinForm() {
    this.selectedRoomId = null;
    this.joinFormEl.reset();
    this.joinCard.classList.add("hidden");
  }

  bindJoinSubmit(handler) {
    this.joinFormEl.addEventListener("submit", async (e) => {
      e.preventDefault();
      this.clearAlert();
      if (!this.selectedRoomId) return;

      const password = this.joinPasswordEl.value;
      if (!password.trim()) {
        this.showAlert("パスワードを入力してください。");
        return;
      }
      await handler(this.selectedRoomId, password);
    });
  }

  bindCreateSubmit(handler) {
    this.formEl.addEventListener("submit", async (e) => {
      e.preventDefault();
      this.clearAlert();
      const formData = new FormData(this.formEl);
      const roomName = String(formData.get("roomName") || "");
      const password = String(formData.get("password") || "");
      const durationRaw = String(formData.get("durationMinutes") || "");

      if (!roomName.trim()) {
        this.showAlert("ルーム名を入力してください（空白のみ不可）。");
        return;
      }
      if (!password.trim()) {
        this.showAlert("パスワードを入力してください（空白のみ不可）。");
        return;
      }
      const durationMinutes = Number(durationRaw);
      if (!durationRaw || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 60) {
        this.showAlert("維持時間は1〜60の整数で入力してください。");
        return;
      }

      await handler({ roomName, password, durationMinutes });
    });
  }

  bindRefresh(handler) {
    this.refreshBtn.addEventListener("click", () => handler());
  }

  resetCreateForm() {
    this.formEl.reset();
    document.getElementById("room-duration").value = "30";
  }

  renderRooms(rooms, onSelectJoin) {
    this.countEl.textContent = String(rooms.length);
    this.tbodyEl.innerHTML = "";

    if (rooms.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 4;
      td.textContent = "現在開催中のルームはありません。";
      tr.appendChild(td);
      this.tbodyEl.appendChild(tr);
      return;
    }

    for (const room of rooms) {
      const tr = document.createElement("tr");

      const nameTd = document.createElement("td");
      nameTd.textContent = room.room_name;

      const seatTd = document.createElement("td");
      seatTd.textContent = `${room.active_seats} / 5 席`;

      const expTd = document.createElement("td");
      expTd.textContent = new Date(room.expires_at).toLocaleTimeString("ja-JP", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });

      const actionTd = document.createElement("td");
      const joinBtn = document.createElement("button");
      joinBtn.type = "button";
      joinBtn.textContent = room.active_seats >= 5 ? "満席" : "入室する";
      joinBtn.disabled = room.active_seats >= 5;
      joinBtn.addEventListener("click", () => onSelectJoin(room));
      actionTd.appendChild(joinBtn);

      tr.appendChild(nameTd);
      tr.appendChild(seatTd);
      tr.appendChild(expTd);
      tr.appendChild(actionTd);
      this.tbodyEl.appendChild(tr);
    }
  }
}