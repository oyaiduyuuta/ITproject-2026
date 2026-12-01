document.addEventListener('DOMContentLoaded', () => {
  const MAX_TITLE_CP = 50;
  const MAX_PROMPT_CP = 2000;

  const errorBox = document.getElementById('error-box');
  const newConvForm = document.getElementById('new-conv-form');
  const convTitleInput = document.getElementById('conv-title-input');
  const createConvBtn = document.getElementById('create-conv-btn');
  const convList = document.getElementById('conv-list');
  const convEmptyMsg = document.getElementById('conv-empty-msg');

  const currentConvTitle = document.getElementById('current-conv-title');
  const turnsBox = document.getElementById('turns-box');
  const turnsEmptyMsg = document.getElementById('turns-empty-msg');
  const loadingIndicator = document.getElementById('loading-indicator');

  const turnForm = document.getElementById('turn-form');
  const promptInput = document.getElementById('prompt-input');
  const charCount = document.getElementById('char-count');
  const sendTurnBtn = document.getElementById('send-turn-btn');

  let conversations = [];
  let selectedConversationId = null;

  const countCodePoints = (str) => Array.from(str).length;

  const showError = (message) => {
    errorBox.textContent = message;
    errorBox.hidden = false;
  };

  const clearError = () => {
    errorBox.hidden = true;
    errorBox.textContent = '';
  };

  const updateCharCount = () => {
    const len = countCodePoints(promptInput.value);
    charCount.textContent = `${len} / ${MAX_PROMPT_CP}`;
  };

  const setQuestionFormEnabled = (enabled) => {
    promptInput.disabled = !enabled;
    sendTurnBtn.disabled = !enabled;
  };

  const renderConversationList = () => {
    convList.textContent = '';
    if (conversations.length === 0) {
      convEmptyMsg.hidden = false;
      return;
    }
    convEmptyMsg.hidden = true;

    for (const conv of conversations) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'conv-item-btn';
      if (conv.id === selectedConversationId) {
        btn.classList.add('active');
      }
      btn.textContent = conv.title;
      btn.addEventListener('click', () => {
        selectConversation(conv.id);
      });
      li.appendChild(btn);
      convList.appendChild(li);
    }
  };

  const renderTurns = (turns) => {
    turnsBox.textContent = '';
    if (turns.length === 0) {
      const emptyP = document.createElement('p');
      emptyP.className = 'muted';
      emptyP.textContent = 'この会話にはまだ履歴がありません。最初の質問を送信してください。';
      turnsBox.appendChild(emptyP);
      return;
    }

    for (const turn of turns) {
      const pairDiv = document.createElement('div');
      pairDiv.className = 'turn-pair';

      const userDiv = document.createElement('div');
      userDiv.className = 'msg msg-user';
      const userLabel = document.createElement('div');
      userLabel.className = 'msg-label';
      userLabel.textContent = 'あなた';
      const userBody = document.createElement('div');
      userBody.textContent = turn.prompt;
      userDiv.appendChild(userLabel);
      userDiv.appendChild(userBody);

      const modelDiv = document.createElement('div');
      modelDiv.className = 'msg msg-model';
      const modelLabel = document.createElement('div');
      modelLabel.className = 'msg-label';
      modelLabel.textContent = 'AI';
      const modelBody = document.createElement('div');
      modelBody.textContent = turn.response_text;
      modelDiv.appendChild(modelLabel);
      modelDiv.appendChild(modelBody);

      pairDiv.appendChild(userDiv);
      pairDiv.appendChild(modelDiv);
      turnsBox.appendChild(pairDiv);
    }

    turnsBox.scrollTop = turnsBox.scrollHeight;
  };

  const fetchConversations = async () => {
    clearError();
    try {
      const res = await fetch('/api/ai/v2/conversations');
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showError(data?.error?.message || '会話一覧の取得に失敗しました。');
        return;
      }
      conversations = Array.isArray(data?.items) ? data.items : [];
      renderConversationList();
    } catch (_err) {
      showError('通信エラーが発生しました。会話一覧を取得できませんでした。');
    }
  };

  const selectConversation = async (id) => {
    clearError();
    const conv = conversations.find((c) => c.id === id);
    if (!conv) return;

    selectedConversationId = id;
    currentConvTitle.textContent = conv.title;
    renderConversationList();
    setQuestionFormEnabled(false);

    turnsBox.textContent = '';
    const loadingP = document.createElement('p');
    loadingP.className = 'muted';
    loadingP.textContent = '履歴を読み込んでいます...';
    turnsBox.appendChild(loadingP);

    try {
      const res = await fetch(`/api/ai/v2/conversations/${id}/turns`);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        turnsBox.textContent = '';
        showError(data?.error?.message || '履歴の取得に失敗しました。');
        return;
      }
      const items = Array.isArray(data?.items) ? data.items : [];
      renderTurns(items);
      setQuestionFormEnabled(true);
    } catch (_err) {
      turnsBox.textContent = '';
      showError('通信エラーが発生しました。履歴を取得できませんでした。');
    }
  };

  newConvForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearError();

    const trimmedTitle = convTitleInput.value.trim();
    const len = countCodePoints(trimmedTitle);
    if (len < 1 || len > MAX_TITLE_CP) {
      showError('会話名は1〜50文字で入力してください。');
      return;
    }

    createConvBtn.disabled = true;
    convTitleInput.disabled = true;

    try {
      const res = await fetch('/api/ai/v2/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: trimmedTitle }),
      });
      const data = await res.json().catch(() => null);

      if (!res.ok) {
        showError(data?.error?.message || '会話の作成に失敗しました。');
        return;
      }

      convTitleInput.value = '';
      if (data?.item) {
        conversations.unshift(data.item);
        await selectConversation(data.item.id);
      } else {
        await fetchConversations();
      }
    } catch (_err) {
      showError('通信エラーが発生しました。会話を作成できませんでした。');
    } finally {
      createConvBtn.disabled = false;
      convTitleInput.disabled = false;
    }
  });

  turnForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearError();

    if (selectedConversationId === null) {
      showError('先に会話を選択または作成してください。');
      return;
    }

    const rawPrompt = promptInput.value;
    const len = countCodePoints(rawPrompt);
    if (rawPrompt.trim().length === 0 || len < 1 || len > MAX_PROMPT_CP) {
      showError('質問内容は1〜2,000文字で入力してください。');
      return;
    }

    setQuestionFormEnabled(false);
    loadingIndicator.hidden = false;

    try {
      const res = await fetch(`/api/ai/v2/conversations/${selectedConversationId}/turns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: rawPrompt }),
      });
      const data = await res.json().catch(() => null);

      if (!res.ok) {
        showError(
          data?.error?.message ||
            'AIからの回答取得または保存に失敗しました。入力は保持されています。'
        );
        return;
      }

      promptInput.value = '';
      updateCharCount();
      await selectConversation(selectedConversationId);
    } catch (_err) {
      showError('通信エラーが発生しました。入力は保持されていますので再度お試しください。');
    } finally {
      loadingIndicator.hidden = true;
      if (selectedConversationId !== null) {
        setQuestionFormEnabled(true);
      }
    }
  });

  promptInput.addEventListener('input', updateCharCount);
  updateCharCount();
  fetchConversations();
});
