// In-memory session token store (never written to localStorage or sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('CONNECTION REQUIRED: Internet connection is unavailable. Verification requires live database connectivity.');
  }

  const headers = new Headers(init.headers);
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  const method = (init.method || 'GET').toUpperCase();
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    if (method === 'GET') {
      await new Promise((r) => window.setTimeout(r, 350));
      try {
        response = await fetch(path, { ...init, headers });
      } catch {
        throw new Error('CONNECTION REQUIRED: Unable to reach verification server. Please check your internet connection.');
      }
    } else {
      throw new Error('CONNECTION REQUIRED: Unable to reach verification server. Please check your internet connection.');
    }
  }

  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }

  if (!response.ok) {
    const err = new Error(String(parsed.error || `Request failed (${response.status})`)) as Error & {
      status?: number;
      data?: Record<string, unknown>;
    };
    err.status = response.status;
    err.data = parsed;
    throw err;
  }

  return parsed as T;
}

export function createLiveSocket(onEvent: (eventType: string, payload: unknown) => void): () => void {
  const token = memoryToken;
  if (!token) return () => {};

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws`;
  let socket: WebSocket | null = null;
  let closedByUser = false;
  let reconnectTimer: number | null = null;

  const connect = () => {
    if (closedByUser) return;
    socket = new WebSocket(wsUrl);
    socket.onopen = () => {
      socket?.send(JSON.stringify({ type: 'auth', token }));
    };
    socket.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as { type?: string; payload?: unknown };
        if (msg.type && msg.type !== 'auth:ok') {
          onEvent(msg.type, msg.payload);
        }
      } catch {
        // ignore malformed frames
      }
    };
    socket.onclose = () => {
      if (!closedByUser) {
        reconnectTimer = window.setTimeout(connect, 2500);
      }
    };
  };

  connect();

  return () => {
    closedByUser = true;
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.close();
    } else if (socket) {
      socket.close();
    }
  };
}
