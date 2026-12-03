// Every request to the backend goes through here.
export const API_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:8000"
).replace(/\/$/, "");
export const AUTH_EXPIRED = "clarivox:auth-expired";
const TOKEN_KEY = "ic_token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null; // storage can be blocked in some browsers
  }
}


export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore: the user will just need to log in again
  }
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
// Turns FastAPI's error detail into one readable sentence (validation errors come as a list).
function readableDetail(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d) => {
        const field = Array.isArray(d?.loc) ? String(d.loc[d.loc.length - 1]) : "";
        const msg = typeof d?.msg === "string" ? d.msg : "is not valid";
        return field && field !== "body" ? `${field}: ${msg}` : msg;
      })
      .join(". ");
  }
  return "Something went wrong.";
}

async function parse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A stored login was rejected: forget it and tell the app to show the login screen.
    if (res.status === 401 && getToken()) {
      setToken(null);
      window.dispatchEvent(new Event(AUTH_EXPIRED));
    }
    throw new ApiError(res.status, readableDetail(data?.detail));
  }
  return data as T;
}

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(API_URL + path, init);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new ApiError(408, "Scoring timed out. Please try again.");
    }
    throw new ApiError(0, "Cannot reach the server. Check your connection, or try again in a minute if the backend was asleep.");
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await send(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...authHeaders() },
  });
  return parse<T>(res);
}

export const get = <T,>(path: string) => request<T>(path);
export const post = <T,>(path: string, body: unknown, signal?: AbortSignal) =>
  request<T>(path, { method: "POST", body: JSON.stringify(body), ...(signal ? { signal } : {}) });
export const patch = <T,>(path: string, body: unknown) =>
  request<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export const del = (path: string, body?: unknown) =>
  request<void>(path, {
    method: "DELETE",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

// For file uploads (voice recordings). The browser sets the multipart header itself.
export async function upload<T>(path: string, form: FormData): Promise<T> {
  const res = await send(path, { method: "POST", body: form, headers: authHeaders() });
  return parse<T>(res);
}
