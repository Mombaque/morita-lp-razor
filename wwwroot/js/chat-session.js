const API_BASE_URL = (window.API_BASE_URL || 'https://morita-api.fly.dev').replace(/\/$/, '');
const SESSIONS_URL = `${API_BASE_URL}/v1/storefront/assistant/sessions`;
const STORAGE_KEY = 'morita.chat.v1';
const AI_NOTICE_VERSION = 'public-assistant-v1';
const REQUEST_TIMEOUT_MS = 45000;

const GONE_STATUSES = new Set([404, 410]);
const CONFLICT_STATUS = 409;

export class ChatError extends Error {
  constructor(status) {
    super(`Chat request failed with status ${status}`);
    this.status = status;
  }
}

let session = readSession();

export function hasSession() {
  return session !== null;
}

export async function restoreSession() {
  if (!session) return null;

  try {
    const restored = await request(`/${session.publicId}`);
    saveSession({ ...session, revision: restored.draftRevision });
    return restored;
  } catch (error) {
    if (!isGone(error)) throw error;
    clearSession();
    return null;
  }
}

// The API deduplicates by messageId, so a retry must send the same id.
export async function sendMessage(messageId, text) {
  if (!session) await createSession();

  try {
    return await postMessage(messageId, text);
  } catch (error) {
    if (isGone(error)) {
      clearSession();
      await createSession();
    } else if (error.status === CONFLICT_STATUS) {
      await restoreSession();
      if (!session) await createSession();
    } else {
      throw error;
    }
    return postMessage(messageId, text);
  }
}

export function submitRequest(confirmation, contact) {
  return request(`/${session.publicId}/submit`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `${session.publicId}:${confirmation.revision}:${contact.idempotencySuffix}` },
    body: {
      confirmationToken: confirmation.token,
      expectedRevision: confirmation.revision,
      customerName: contact.name,
      customerWhatsapp: contact.phone,
      acceptedPrivacyPolicy: true,
    },
  });
}

export function clearSession() {
  session = null;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked; the conversation then lives only in memory.
  }
}

async function createSession() {
  const params = new URLSearchParams(window.location.search);
  const created = await request('', {
    method: 'POST',
    body: {
      acceptedAiNotice: true,
      aiNoticeVersion: AI_NOTICE_VERSION,
      landingPage: window.location.pathname,
      campaign: params.get('utm_campaign')?.slice(0, 150) || null,
    },
  });
  saveSession({ publicId: created.publicId, token: created.accessToken, revision: created.draftRevision });
}

async function postMessage(messageId, text) {
  const turn = await request(`/${session.publicId}/messages`, {
    method: 'POST',
    body: { clientMessageId: messageId, expectedRevision: session.revision, text },
  });
  saveSession({ ...session, revision: turn.draftRevision });
  return turn;
}

async function request(path, { method = 'GET', headers = {}, body } = {}) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${SESSIONS_URL}${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(session ? { 'X-Assistant-Token': session.token } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    if (!response.ok) throw new ChatError(response.status);
    return await response.json();
  } finally {
    window.clearTimeout(timer);
  }
}

function isGone(error) {
  return GONE_STATUSES.has(error.status);
}

function saveSession(value) {
  session = value;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Storage can be blocked; the conversation then lives only in memory.
  }
}

function readSession() {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY));
    return stored?.publicId && stored?.token ? stored : null;
  } catch {
    return null;
  }
}
