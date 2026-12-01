import { pool } from '../../../../db';

export interface Conversation {
  id: number;
  title: string;
  created_at: string;
}

export interface ConversationTurn {
  id: number;
  conversation_id: number;
  prompt: string;
  response_text: string;
  created_at: string;
}

export const listConversations = async (): Promise<Conversation[]> => {
  const result = await pool.query<Conversation>(
    'SELECT id, title, created_at FROM ai_conversations ORDER BY id DESC'
  );
  return result.rows;
};

export const createConversation = async (title: string): Promise<Conversation> => {
  const result = await pool.query<Conversation>(
    'INSERT INTO ai_conversations (title) VALUES ($1) RETURNING id, title, created_at',
    [title]
  );
  return result.rows[0];
};

export const findConversationById = async (id: number): Promise<Conversation | null> => {
  const result = await pool.query<Conversation>(
    'SELECT id, title, created_at FROM ai_conversations WHERE id = $1',
    [id]
  );
  return result.rows[0] ?? null;
};

export const getRecentTurnsOldestFirst = async (
  conversationId: number,
  limit: number
): Promise<ConversationTurn[]> => {
  const result = await pool.query<ConversationTurn>(
    `SELECT id, conversation_id, prompt, response_text, created_at
     FROM (
       SELECT id, conversation_id, prompt, response_text, created_at
       FROM ai_conversation_turns
       WHERE conversation_id = $1
       ORDER BY id DESC
       LIMIT $2
     ) sub
     ORDER BY id ASC`,
    [conversationId, limit]
  );
  return result.rows;
};

export const createTurn = async (
  conversationId: number,
  prompt: string,
  responseText: string
): Promise<ConversationTurn> => {
  const result = await pool.query<ConversationTurn>(
    `INSERT INTO ai_conversation_turns (conversation_id, prompt, response_text)
     VALUES ($1, $2, $3)
     RETURNING id, conversation_id, prompt, response_text, created_at`,
    [conversationId, prompt, responseText]
  );
  return result.rows[0];
};
