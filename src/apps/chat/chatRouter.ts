import { Router } from 'express';
import { renderChatIndex } from './chatController';

export const chatPageRouter = Router();
chatPageRouter.get('/', renderChatIndex);

export const chatApiRouter = Router();
