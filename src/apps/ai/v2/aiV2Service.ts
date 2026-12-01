import { GoogleGenAI, Content } from '@google/genai';
import { ConversationTurn } from './aiV2Model';
import { ConfigError, AiServiceError } from '../aiService';

const MODEL_NAME = 'gemini-3.5-flash-lite';
const REQUEST_TIMEOUT_MS = 60000;

export const generateContextualAnswer = async (
  historyTurns: ConversationTurn[],
  currentPrompt: string
): Promise<string> => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '') {
    throw new ConfigError();
  }

  const contents: Content[] = [];
  for (const turn of historyTurns) {
    contents.push({
      role: 'user',
      parts: [{ text: turn.prompt }],
    });
    contents.push({
      role: 'model',
      parts: [{ text: turn.response_text }],
    });
  }
  contents.push({
    role: 'user',
    parts: [{ text: currentPrompt }],
  });

  const ai = new GoogleGenAI({ apiKey });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents,
      config: {
        abortSignal: controller.signal,
      },
    });

    const answer = response.text?.trim();
    if (!answer) {
      throw new AiServiceError('Empty response received from Gemini API.');
    }

    return answer;
  } catch (error) {
    console.error('[aiV2Service] Gemini API Error:', error);
    if (error instanceof ConfigError || error instanceof AiServiceError) {
      throw error;
    }
    throw new AiServiceError();
  } finally {
    clearTimeout(timeoutId);
  }
};
