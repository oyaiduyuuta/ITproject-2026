import { Request, Response, NextFunction } from 'express';
import {
  listConversations,
  createConversation,
  findConversationById,
  getRecentTurnsOldestFirst,
  createTurn,
} from './aiV2Model';
import { generateContextualAnswer } from './aiV2Service';
import { ConfigError, AiServiceError } from '../aiService';

const MAX_TITLE_CODEPOINTS = 50;
const MAX_PROMPT_CODEPOINTS = 2000;
const DISPLAY_TURNS_LIMIT = 20;
const CONTEXT_TURNS_LIMIT = 5;

const parsePositiveInt = (raw: unknown): number | null => {
  if (typeof raw !== 'string' || !/^[1-9][0-9]*$/.test(raw)) {
    return null;
  }
  const num = Number(raw);
  return Number.isSafeInteger(num) ? num : null;
};

const countCodePoints = (str: string): number => Array.from(str).length;

export const renderV2Index = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  try {
    res.render('ai/v2/index', {
      title: 'AI質問アシスタント V2',
    });
  } catch (error) {
    next(error);
  }
};

export const getConversations = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const items = await listConversations();
    res.status(200).json({ items });
  } catch (error) {
    next(error);
  }
};

export const postConversation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const rawTitle: unknown = req.body?.title;
    if (typeof rawTitle !== 'string') {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: '会話名は1〜50文字で入力してください。',
        },
      });
      return;
    }

    const trimmedTitle = rawTitle.trim();
    const len = countCodePoints(trimmedTitle);
    if (len < 1 || len > MAX_TITLE_CODEPOINTS) {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: '会話名は1〜50文字で入力してください。',
        },
      });
      return;
    }

    const item = await createConversation(trimmedTitle);
    res.status(201).json({ item });
  } catch (error) {
    next(error);
  }
};

export const getTurns = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const conversationId = parsePositiveInt(req.params.id);
    if (conversationId === null) {
      res.status(400).json({
        error: {
          code: 'INVALID_ID',
          message: '会話IDが不正です。',
        },
      });
      return;
    }

    const conversation = await findConversationById(conversationId);
    if (!conversation) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: '指定された会話が見つかりません。',
        },
      });
      return;
    }

    const items = await getRecentTurnsOldestFirst(conversationId, DISPLAY_TURNS_LIMIT);
    res.status(200).json({ items });
  } catch (error) {
    next(error);
  }
};

export const postTurn = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const conversationId = parsePositiveInt(req.params.id);
    if (conversationId === null) {
      res.status(400).json({
        error: {
          code: 'INVALID_ID',
          message: '会話IDが不正です。',
        },
      });
      return;
    }

    const rawPrompt: unknown = req.body?.prompt;
    if (typeof rawPrompt !== 'string') {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: '質問内容は1〜2,000文字で入力してください。',
        },
      });
      return;
    }

    const trimmedPrompt = rawPrompt.trim();
    const len = countCodePoints(rawPrompt);
    if (trimmedPrompt.length === 0 || len < 1 || len > MAX_PROMPT_CODEPOINTS) {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: '質問内容は1〜2,000文字で入力してください。',
        },
      });
      return;
    }

    const conversation = await findConversationById(conversationId);
    if (!conversation) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: '指定された会話が見つかりません。',
        },
      });
      return;
    }

    const recentTurns = await getRecentTurnsOldestFirst(
      conversationId,
      CONTEXT_TURNS_LIMIT
    );

    const answer = await generateContextualAnswer(recentTurns, rawPrompt);
    const savedTurn = await createTurn(conversationId, rawPrompt, answer);

    res.status(201).json({ item: savedTurn });
  } catch (error) {
    if (error instanceof ConfigError) {
      res.status(500).json({
        error: {
          code: 'CONFIG_ERROR',
          message: '現在AI機能を利用できません。管理者にお問い合わせください。',
        },
      });
      return;
    }

    if (error instanceof AiServiceError) {
      res.status(502).json({
        error: {
          code: 'AI_SERVICE_ERROR',
          message:
            'AIからの回答取得に失敗しました。時間をおいて再度お試しください。',
        },
      });
      return;
    }

    next(error);
  }
};
