import crypto from "crypto";
import { promisify } from "util";
import { RoomModel, ActiveRoomRow, RoomAuthRow } from "../models/roomModel";

const scryptAsync = promisify(crypto.scrypt);

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export class RateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RateLimitError";
  }
}

interface AttemptRecord {
  count: number;
  lockedUntil: number;
}

export class RoomService {
  private readonly roomModel = new RoomModel();
  private readonly MAX_ROOMS = 5;
  private readonly MAX_FAILED_ATTEMPTS = 5;
  private readonly LOCK_DURATION_MS = 30 * 1000;
  private readonly failedAttempts = new Map<string, AttemptRecord>();

  async listActiveRooms(): Promise<ActiveRoomRow[]> {
    return this.roomModel.findActiveRooms();
  }

  async createRoom(input: {
    roomName: unknown;
    password: unknown;
    durationMinutes: unknown;
  }): Promise<ActiveRoomRow> {
    if (typeof input.roomName !== "string") {
      throw new ValidationError("ルーム名を入力してください。");
    }
    const trimmedName = input.roomName.trim();
    if (trimmedName.length < 1 || trimmedName.length > 30) {
      throw new ValidationError("ルーム名は1〜30文字（空白のみ不可）で入力してください。");
    }

    if (typeof input.password !== "string" || input.password.trim().length === 0) {
      throw new ValidationError("パスワードを入力してください（空白のみ不可）。");
    }
    if (input.password.length < 4 || input.password.length > 32) {
      throw new ValidationError("パスワードは4〜32文字で入力してください。");
    }

    const duration = Number(input.durationMinutes);
    if (
      input.durationMinutes === "" ||
      input.durationMinutes === null ||
      input.durationMinutes === undefined ||
      !Number.isInteger(duration) ||
      duration < 1 ||
      duration > 60
    ) {
      throw new ValidationError("維持時間は1〜60の整数（分）で指定してください。");
    }

    const passwordHash = await this.hashPassword(input.password);

    try {
      return await this.roomModel.createRoomWithLimit({
        roomName: trimmedName,
        passwordHash,
        durationMinutes: duration,
        maxRooms: this.MAX_ROOMS,
      });
    } catch (err: any) {
      if (err?.message === "ROOM_LIMIT_EXCEEDED") {
        throw new ConflictError("開催中のルームが上限（5部屋）に達しているため作成できません。");
      }
      if (err?.message === "DUPLICATE_ROOM_NAME") {
        throw new ConflictError("同じ名前のルームがすでに開催中です。別の名前を指定してください。");
      }
      throw err;
    }
  }

  async verifyRoomPassword(params: {
    roomId: string;
    password: unknown;
    clientKey: string;
  }): Promise<RoomAuthRow> {
    if (typeof params.password !== "string" || params.password.trim().length === 0) {
      throw new ValidationError("パスワードを入力してください。");
    }

    const attemptKey = `${params.roomId}:${params.clientKey}`;
    const now = Date.now();
    const record = this.failedAttempts.get(attemptKey);

    if (record && record.lockedUntil > now) {
      const remainSec = Math.ceil((record.lockedUntil - now) / 1000);
      throw new RateLimitError(`パスワードの入力失敗が続いたためロック中です。${remainSec}秒後に再試行してください。`);
    }

    const room = await this.roomModel.findRoomByIdForAuth(params.roomId);
    if (!room || room.closed_at !== null || new Date(room.expires_at) <= new Date()) {
      throw new ConflictError("指定されたルームはすでに終了しているか存在しません。");
    }

    const isMatch = await this.comparePassword(params.password, room.password_hash);
    if (!isMatch) {
      const currentCount = (record && record.lockedUntil <= now ? 0 : record?.count ?? 0) + 1;
      if (currentCount >= this.MAX_FAILED_ATTEMPTS) {
        this.failedAttempts.set(attemptKey, {
          count: currentCount,
          lockedUntil: now + this.LOCK_DURATION_MS,
        });
        throw new RateLimitError("パスワードを5回連続で間違えたため、30秒間入室を制限します。");
      }
      this.failedAttempts.set(attemptKey, { count: currentCount, lockedUntil: 0 });
      throw new AuthError("パスワードが一致しません。");
    }

    this.failedAttempts.delete(attemptKey);
    return room;
  }

  async closeRoom(roomId: string): Promise<void> {
    await this.roomModel.closeRoomAndReleaseSeats(roomId);
  }

  private async hashPassword(plainPassword: string): Promise<string> {
    const salt = crypto.randomBytes(16).toString("hex");
    const derivedKey = (await scryptAsync(plainPassword, salt, 64)) as Buffer;
    return `${salt}:${derivedKey.toString("hex")}`;
  }

  private async comparePassword(plainPassword: string, storedHash: string): Promise<boolean> {
    const [salt, keyHex] = storedHash.split(":");
    if (!salt || !keyHex) return false;
    const keyBuf = Buffer.from(keyHex, "hex");
    const derivedKey = (await scryptAsync(plainPassword, salt, 64)) as Buffer;
    if (keyBuf.length !== derivedKey.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedKey);
  }
}