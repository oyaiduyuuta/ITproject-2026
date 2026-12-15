import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import { pool } from '../db';
import todoRouter from './apps/todo/todoRouter';
import aiRouter from './apps/ai/aiRouter';
import { aiV2PageRouter, aiV2ApiRouter } from './apps/ai/v2/aiV2Router';
import { chatPageRouter, chatApiRouter } from './apps/chat/chatRouter';
import chatV2Router from "./apps/chat_v2/routes/chatV2Router";

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(process.cwd(), 'public')));

app.set('view engine', 'ejs');
app.set('views', path.join(process.cwd(), 'views'));

app.use('/api/v1/todos', todoRouter);
app.use('/ai', aiRouter);
app.use('/ai/v2', aiV2PageRouter);
app.use('/api/ai/v2', aiV2ApiRouter);
app.use('/chat', chatPageRouter);
app.use('/api/chat', chatApiRouter);
app.use("/chat/v2", chatV2Router);

app.get('/', (_req: Request, res: Response): void => {
  res.send('Hello World!');
});

app.get('/todo', (_req: Request, res: Response): void => {
  res.render('todo/index');
});

app.get('/api/db-check', async (_req: Request, res: Response) => {
  try {
    const result = await pool.query('SELECT 1 AS connection_test');
    res.json({
      status: 'ok',
      database: result.rows[0].connection_test === 1 ? 'connected' : 'error',
    });
  } catch (error) {
    console.error('DB接続確認に失敗しました。', error);
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

// 404ハンドラー
app.use((req: Request, res: Response): void => {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not Found' } });
    return;
  }
  res.status(404).send('404 Not Found');
});

// 共通エラーハンドラー
app.use((err: unknown, req: Request, res: Response, _next: NextFunction): void => {
  console.error('[App Error]', err);
  if (req.path.startsWith('/api/')) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'サーバーエラーが発生しました。' } });
    return;
  }
  res.status(500).send('Internal Server Error');
});

export default app;
