export type SupabaseBrowserConfig = {
  url: string;
  publishableKey: string;
};

type SupabaseSession = {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
};

type QueryError = {
  message: string;
  status?: number;
};

const CONFIG_STORAGE_KEY = "prdesk.supabase.browser-config.v1";
const SESSION_STORAGE_KEY = "prdesk.supabase.session.v1";

function getBaseUrl(url: string) {
  return url.trim().replace(/\/+$/, "");
}

function readErrorMessage(body: unknown, fallback: string): string {
  if (typeof body === "object" && body !== null) {
    const value = body as {
      message?: unknown;
      msg?: unknown;
      error_description?: unknown;
      error?: unknown;
    };

    for (const candidate of [
      value.message,
      value.msg,
      value.error_description,
      value.error,
    ]) {
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate;
      }
    }
  }

  return fallback;
}

async function readResponseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function isPublicSupabaseKey(key: string): boolean {
  const value = key.trim();

  // Secret/service_role keys must never be used in a browser app.
  if (!value || value.startsWith("sb_secret_")) return false;

  // New Supabase publishable key format.
  if (value.startsWith("sb_publishable_")) return true;

  // Legacy anon JWT format.
  const parts = value.split(".");
  if (parts.length !== 3 || typeof window === "undefined") return false;

  try {
    const encoded = parts[1]
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(parts[1].length / 4) * 4, "=");

    const payload = JSON.parse(window.atob(encoded)) as { role?: unknown };
    return payload.role === "anon";
  } catch {
    return false;
  }
}

export function loadSupabaseConfig(): SupabaseBrowserConfig | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;

    const value = JSON.parse(raw) as Partial<SupabaseBrowserConfig>;

    if (
      typeof value.url !== "string" ||
      typeof value.publishableKey !== "string" ||
      !value.url.trim() ||
      !isPublicSupabaseKey(value.publishableKey)
    ) {
      return null;
    }

    return {
      url: value.url.trim(),
      publishableKey: value.publishableKey.trim(),
    };
  } catch {
    return null;
  }
}

export function saveSupabaseConfig(config: SupabaseBrowserConfig): void {
  if (typeof window === "undefined") {
    throw new Error("บันทึกการตั้งค่าได้จาก browser เท่านั้น");
  }

  if (!config.url.trim()) {
    throw new Error("กรุณาระบุ Supabase Project URL");
  }

  if (!isPublicSupabaseKey(config.publishableKey)) {
    throw new Error(
      "ใช้ได้เฉพาะ publishable key หรือ anon key เท่านั้น ห้ามใช้ service_role หรือ secret key",
    );
  }

  window.localStorage.setItem(
    CONFIG_STORAGE_KEY,
    JSON.stringify({
      url: config.url.trim(),
      publishableKey: config.publishableKey.trim(),
    }),
  );
}

export function clearSupabaseConfig(): void {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(CONFIG_STORAGE_KEY);
  }
}

function loadSession(): SupabaseSession | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;

    const session = JSON.parse(raw) as Partial<SupabaseSession>;

    if (
      typeof session.accessToken !== "string" ||
      typeof session.refreshToken !== "string" ||
      typeof session.expiresAtMs !== "number"
    ) {
      return null;
    }

    return session as SupabaseSession;
  } catch {
    return null;
  }
}

function saveSession(session: SupabaseSession): void {
  window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

function clearSession(): void {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  }
}

function toSession(body: unknown): SupabaseSession {
  if (typeof body !== "object" || body === null) {
    throw new Error("Supabase ส่งข้อมูล session กลับมาไม่ถูกต้อง");
  }

  const value = body as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_in?: unknown;
    expires_at?: unknown;
  };

  if (
    typeof value.access_token !== "string" ||
    typeof value.refresh_token !== "string"
  ) {
    throw new Error("ไม่พบ access token หรือ refresh token จาก Supabase");
  }

  const expiresAtMs =
    typeof value.expires_at === "number"
      ? value.expires_at * 1000
      : Date.now() +
        (typeof value.expires_in === "number" ? value.expires_in : 3600) * 1000;

  return {
    accessToken: value.access_token,
    refreshToken: value.refresh_token,
    expiresAtMs,
  };
}

export async function signInWithPassword(
  config: SupabaseBrowserConfig,
  email: string,
  password: string,
): Promise<void> {
  const response = await fetch(
    `${getBaseUrl(config.url)}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: {
        apikey: config.publishableKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: email.trim(),
        password,
      }),
    },
  );

  const body = await readResponseBody(response);

  if (!response.ok) {
    throw new Error(
      readErrorMessage(body, `เข้าสู่ระบบไม่สำเร็จ (HTTP ${response.status})`),
    );
  }

  saveSession(toSession(body));
}

async function refreshSession(
  config: SupabaseBrowserConfig,
  session: SupabaseSession,
): Promise<SupabaseSession> {
  const response = await fetch(
    `${getBaseUrl(config.url)}/auth/v1/token?grant_type=refresh_token`,
    {
      method: "POST",
      headers: {
        apikey: config.publishableKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        refresh_token: session.refreshToken,
      }),
    },
  );

  const body = await readResponseBody(response);

  if (!response.ok) {
    clearSession();
    throw new Error(
      readErrorMessage(body, `ต่ออายุ session ไม่สำเร็จ (HTTP ${response.status})`),
    );
  }

  const refreshed = toSession(body);
  saveSession(refreshed);
  return refreshed;
}

async function getAccessToken(
  config: SupabaseBrowserConfig,
): Promise<string> {
  const session = loadSession();

  // If the user has not signed in, requests use the public/anon role.
  if (!session) return config.publishableKey;

  // Refresh shortly before expiration.
  if (session.expiresAtMs <= Date.now() + 60_000) {
    const refreshed = await refreshSession(config, session);
    return refreshed.accessToken;
  }

  return session.accessToken;
}

export async function signOut(config: SupabaseBrowserConfig): Promise<void> {
  const session = loadSession();

  try {
    if (session) {
      await fetch(`${getBaseUrl(config.url)}/auth/v1/logout`, {
        method: "POST",
        headers: {
          apikey: config.publishableKey,
          Authorization: `Bearer ${session.accessToken}`,
        },
      });
    }
  } finally {
    clearSession();
  }
}

export function createSupabaseClient(config: SupabaseBrowserConfig) {
  const baseUrl = getBaseUrl(config.url);

  return {
    from(table: string) {
      return {
        select(columns: string) {
          return {
            async limit(
              count: number,
            ): Promise<{ data: unknown[] | null; error: QueryError | null }> {
              if (!/^[a-zA-Z0-9_]+$/.test(table)) {
                return {
                  data: null,
                  error: { message: "ชื่อตารางไม่ถูกต้อง" },
                };
              }

              try {
                const token = await getAccessToken(config);
                const safeLimit = Math.max(1, Math.min(100, Math.floor(count)));
                const params = new URLSearchParams({
                  select: columns,
                  limit: String(safeLimit),
                });

                const response = await fetch(
                  `${baseUrl}/rest/v1/${encodeURIComponent(table)}?${params}`,
                  {
                    method: "GET",
                    headers: {
                      apikey: config.publishableKey,
                      Authorization: `Bearer ${token}`,
                      Accept: "application/json",
                    },
                  },
                );

                const body = await readResponseBody(response);

                if (!response.ok) {
                  return {
                    data: null,
                    error: {
                      status: response.status,
                      message: readErrorMessage(
                        body,
                        `Supabase ตอบกลับ HTTP ${response.status}`,
                      ),
                    },
                  };
                }

                return {
                  data: Array.isArray(body) ? body : [],
                  error: null,
                };
              } catch (error) {
                return {
                  data: null,
                  error: {
                    message:
                      error instanceof Error
                        ? error.message
                        : "เชื่อมต่อ Supabase ไม่สำเร็จ",
                  },
                };
              }
            },
          };
        },
      };
    },
  };
}

export function getSupabaseClient() {
  const config = loadSupabaseConfig();
  return config ? createSupabaseClient(config) : null;
}