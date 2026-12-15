import { Router } from "express";
import { ChatV2Controller } from "../controllers/chatV2Controller";

const router = Router();
const controller = new ChatV2Controller();

router.get("/", controller.renderIndex);
router.get("/api/rooms", controller.getRooms);
router.post("/api/rooms", controller.createRoom);
router.post("/api/rooms/:roomId/join", controller.joinRoom);
router.post("/api/rooms/:roomId/rejoin", controller.rejoinRoom);
router.post("/api/rooms/:roomId/leave", controller.leaveRoom);
router.post("/api/rooms/:roomId/close", controller.closeRoom);
router.get("/api/rooms/:roomId/messages", controller.getMessages);

export default router;