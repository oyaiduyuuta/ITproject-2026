import { Request, Response, NextFunction } from 'express';

export const renderChatIndex = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  try {
    res.render('chat/index', {
      title: 'リアルタイムチャット',
    });
  } catch (error) {
    next(error);
  }
};
