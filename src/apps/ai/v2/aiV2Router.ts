import express, { Router, Request, Response, NextFunction } from 'express';
import {
  renderV2Index,
  getConversations,
  postConversation,
  getTurns,
  postTurn,
} from './aiV2Controller';

export const aiV2PageRouter = Router();
aiV2PageRouter.get('/', renderV2Index);

export const aiV2ApiRouter = Router();

const checkAiV2Enabled = (_req: Request, res: Response, next: NextFunction): void => {
  if (process.env.AI_V2_ENABLED !== 'true') {
    res.status(503).json({
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: '現在AI V2 APIは停止中です。',
      },
    });
    return;
  }
  next();
};

aiV2ApiRouter.use(express.json({ limit: '16kb' }));
aiV2ApiRouter.use(checkAiV2Enabled);

aiV2ApiRouter.get('/conversations', getConversations);
aiV2ApiRouter.post('/conversations', postConversation);
aiV2ApiRouter.get('/conversations/:id/turns', getTurns);
aiV2ApiRouter.post('/conversations/:id/turns', postTurn);
