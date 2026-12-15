import { Request, Response } from "express";
import {
  RoomService,
  ValidationError,
  ConflictError,
  AuthError,
  RateLimitError,
} from "../services/roomService";
import { SeatService } from "../services/seatService";
import { MessageService, ForbiddenError } from "../services/messageService";

export class ChatV2Controller {
  private readonly roomService = new RoomService();
  private readonly seatService = new SeatService();
  private readonly messageService = new MessageService();

  renderIndex = (_req: Request, res: Response): void => {
    res.render("chat/v2/index");
  };

  getRooms = async (_req: Request, res: Response): Promise<void> => {
    try {
      const rooms = await this.roomService.listActiveRooms();
      res.status(200).json({ rooms });
    } catch (err) {
      console.error("[chatV2Controller.getRooms] error");
      res.status(503).json({ message: "ルーム一覧の取得に失敗しました。" });
    }
  };

  createRoom = async (req: Request, res: Response): Promise<void> => {
    try {
      const { roomName, password, durationMinutes } = req.body ?? {};
      const room = await this.roomService.createRoom({
        roomName,
        password,
        durationMinutes,
      });
      res.status(201).json({ room });
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(400).json({ message: err.message });
        return;
      }
      if (err instanceof ConflictError) {
        res.status(409).json({ message: err.message });
        return;
      }
      console.error("[chatV2Controller.createRoom] error");
      res.status(503).json({ message: "ルームの作成に失敗しました。時間をおいて再試行してください。" });
    }
  };

  joinRoom = async (req: Request, res: Response): Promise<void> => {
    try {
      const roomId = String(req.params.roomId ?? "");
      const { password } = req.body ?? {};
      const clientKey = String(req.headers["x-client-tab-id"] || req.ip || "unknown");

      const result = await this.seatService.joinRoom({
        roomId,
        password,
        clientKey,
      });
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(400).json({ message: err.message });
        return;
      }
      if (err instanceof AuthError) {
        res.status(401).json({ message: err.message });
        return;
      }
      if (err instanceof ConflictError) {
        res.status(409).json({ message: err.message });
        return;
      }
      if (err instanceof RateLimitError) {
        res.status(429).json({ message: err.message });
        return;
      }
      console.error("[chatV2Controller.joinRoom] error");
      res.status(503).json({ message: "入室処理に失敗しました。時間をおいて再試行してください。" });
    }
  };

  rejoinRoom = async (req: Request, res: Response): Promise<void> => {
    try {
      const roomId = String(req.params.roomId ?? "");
      const seatToken = req.headers["x-seat-token"];
      const result = await this.seatService.rejoinRoom({ roomId, seatToken });
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof ConflictError) {
        res.status(409).json({ message: err.message });
        return;
      }
      console.error("[chatV2Controller.rejoinRoom] error");
      res.status(503).json({ message: "再入室処理に失敗しました。" });
    }
  };

  leaveRoom = async (req: Request, res: Response): Promise<void> => {
    try {
      const roomId = String(req.params.roomId ?? "");
      const seatToken = req.headers["x-seat-token"];
      await this.seatService.leaveRoom({ roomId, seatToken });
      res.status(200).json({ ok: true });
    } catch (err) {
      console.error("[chatV2Controller.leaveRoom] error");
      res.status(503).json({ message: "退出処理に失敗しました。" });
    }
  };

  closeRoom = async (req: Request, res: Response): Promise<void> => {
    try {
      const roomId = String(req.params.roomId ?? "");
      await this.roomService.closeRoom(roomId);
      const io = req.app.get("io");
      if (io) {
        io.of("/chat-v2").to(`room:${roomId}`).emit("chat:v2:room_closed", {
          message: "このルームは終了しました。残席を解放し一覧へ戻ります。",
        });
      }
      res.status(200).json({ ok: true });
    } catch (err) {
      console.error("[chatV2Controller.closeRoom] error");
      res.status(503).json({ message: "ルーム終了処理に失敗しました。" });
    }
  };

  getMessages = async (req: Request, res: Response): Promise<void> => {
    try {
      const roomId = String(req.params.roomId ?? "");
      const seatToken = req.headers["x-seat-token"];
      const messages = await this.messageService.getRoomHistory({ roomId, seatToken });
      res.status(200).json({ messages });
    } catch (err) {
      if (err instanceof ForbiddenError) {
        res.status(403).json({ message: err.message });
        return;
      }
      console.error("[chatV2Controller.getMessages] error");
      res.status(503).json({ message: "履歴の取得に失敗しました。" });
    }
  };
}