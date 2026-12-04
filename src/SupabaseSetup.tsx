import { useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import {
  isPublicSupabaseKey,
  loadSupabaseConfig,
  saveSupabaseConfig,
  signInWithPassword,
  signOut,
} from "./lib/supabase";

type Notice = {
  type: "success" | "error";
  text: string;
} | null;

export default function SupabaseSetup() {
  const savedConfig = loadSupabaseConfig();

  const [url, setUrl] = useState(savedConfig?.url ?? "");
  const [publicKey, setPublicKey] = useState(
    savedConfig?.publishableKey ?? "",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [configNotice, setConfigNotice] = useState<Notice>(null);
  const [loginNotice, setLoginNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setConfigNotice(null);

    const cleanUrl = url.trim();
    const cleanKey = publicKey.trim();

    try {
      const parsedUrl = new URL(cleanUrl);
      if (parsedUrl.protocol !== "https:" ) {
        setConfigNotice({
          type: "error",
          text: "กรุณาใช้ Supabase Project URL ที่ขึ้นต้นด้วย https://",
        });
        return;
      }
    } catch {
      setConfigNotice({
        type: "error",
        text: "รูปแบบ Supabase Project URL ไม่ถูกต้อง",
      });
      return;
    }

    if (!isPublicSupabaseKey(cleanKey)) {
      setConfigNotice({
        type: "error",
        text: "กรุณาใช้ publishable key หรือ anon key เท่านั้น",
      });
      return;
    }

    try {
      saveSupabaseConfig({
        url: cleanUrl,
        publishableKey: cleanKey,
      });
      setConfigNotice({
        type: "success",
        text: "บันทึกการตั้งค่าแล้ว",
      });
    } catch (error) {
      setConfigNotice({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "บันทึกการตั้งค่าไม่สำเร็จ",
      });
    }
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginNotice(null);

    const config = loadSupabaseConfig();
    if (!config) {
      setLoginNotice({
        type: "error",
        text: "กรุณาบันทึก Supabase URL และ public key ก่อน",
      });
      return;
    }

    setBusy(true);
    try {
      await signInWithPassword(config, email, password);
      setPassword("");
      setLoginNotice({
        type: "success",
        text: "เข้าสู่ระบบสำเร็จ ตอนนี้กดปุ่มทดสอบการเชื่อมต่อด้านล่างได้",
      });
    } catch (error) {
      setLoginNotice({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบอีเมลและรหัสผ่าน",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    setLoginNotice(null);

    const config = loadSupabaseConfig();
    if (!config) {
      setLoginNotice({
        type: "error",
        text: "ยังไม่มีการตั้งค่า Supabase",
      });
      return;
    }

    setBusy(true);
    try {
      await signOut(config);
      setLoginNotice({
        type: "success",
        text: "ออกจากระบบแล้ว",
      });
    } catch (error) {
      setLoginNotice({
        type: "error",
        text:
          error instanceof Error ? error.message : "ออกจากระบบไม่สำเร็จ",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={styles.card}>
      <h2 style={styles.title}>ตั้งค่าการเชื่อมต่อ Supabase</h2>
      <p style={styles.description}>
        ใช้ Project URL และ public key จากโปรเจกต์ Supabase ของคุณ
      </p>

      <form onSubmit={handleSave}>
        <label style={styles.label} htmlFor="supabase-url">
          Supabase Project URL
        </label>
        <input
          id="supabase-url"
          style={styles.input}
          type="url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://your-project.supabase.co"
          autoComplete="url"
          required
        />

        <label style={styles.label} htmlFor="supabase-public-key">
          Publishable key หรือ anon key
        </label>
        <input
          id="supabase-public-key"
          style={styles.input}
          type="password"
          value={publicKey}
          onChange={(event) => setPublicKey(event.target.value)}
          placeholder="public key ของ Supabase"
          autoComplete="off"
          required
        />

        <button style={styles.primaryButton} type="submit">
          บันทึกการตั้งค่า
        </button>
      </form>

      {configNotice && (
        <p
          role="status"
          style={{
            ...styles.notice,
            color: configNotice.type === "success" ? "#21744a" : "#a33a3a",
          }}
        >
          {configNotice.text}
        </p>
      )}

      <hr style={styles.divider} />

      <h3 style={styles.subtitle}>เข้าสู่ระบบบัญชีทดสอบ</h3>
      <p style={styles.description}>
        ใช้อีเมลและรหัสผ่านของบัญชี Supabase ที่สร้างไว้ เช่น บัญชี REQUESTER
      </p>

      <form onSubmit={handleLogin}>
        <label style={styles.label} htmlFor="supabase-email">
          อีเมล
        </label>
        <input
          id="supabase-email"
          style={styles.input}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="username"
          required
        />

        <label style={styles.label} htmlFor="supabase-password">
          รหัสผ่าน
        </label>
        <input
          id="supabase-password"
          style={styles.input}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          required
        />

        <button
          style={{
            ...styles.primaryButton,
            opacity: busy ? 0.65 : 1,
            cursor: busy ? "wait" : "pointer",
          }}
          type="submit"
          disabled={busy}
        >
          {busy ? "กำลังดำเนินการ..." : "เข้าสู่ระบบ"}
        </button>
      </form>

      <button
        style={styles.secondaryButton}
        type="button"
        onClick={handleLogout}
        disabled={busy}
      >
        ออกจากระบบ
      </button>

      {loginNotice && (
        <p
          role="status"
          style={{
            ...styles.notice,
            color: loginNotice.type === "success" ? "#21744a" : "#a33a3a",
          }}
        >
          {loginNotice.text}
        </p>
      )}

      <p style={styles.warning}>
        ห้ามใช้ `service_role` key หรือ secret key ในแอปนี้ และไม่ต้องส่งอีเมล
        หรือรหัสผ่านมาในแชต
      </p>
    </section>
  );
}

const styles: Record<string, CSSProperties> = {
  card: {
    maxWidth: 520,
    margin: "24px auto",
    padding: 24,
    border: "1px solid #e5ebf3",
    borderRadius: 16,
    background: "#ffffff",
    boxShadow: "0 4px 16px #18315308",
    color: "#18253b",
    fontFamily: 'Inter, "Noto Sans Thai", system-ui, sans-serif',
  },
  title: {
    margin: "0 0 8px",
    fontSize: 20,
  },
  subtitle: {
    margin: "0 0 8px",
    fontSize: 16,
  },
  description: {
    margin: "0 0 16px",
    color: "#718096",
    fontSize: 13,
    lineHeight: 1.6,
  },
  label: {
    display: "block",
    margin: "14px 0 6px",
    fontSize: 13,
    fontWeight: 700,
  },
  input: {
    width: "100%",
    padding: "11px 12px",
    border: "1px solid #dce4ef",
    borderRadius: 9,
    fontSize: 14,
    boxSizing: "border-box",
  },
  primaryButton: {
    width: "100%",
    marginTop: 16,
    padding: 12,
    border: 0,
    borderRadius: 9,
    background: "#1d4ed8",
    color: "#ffffff",
    fontWeight: 700,
    fontSize: 14,
    cursor: "pointer",
  },
  secondaryButton: {
    width: "100%",
    marginTop: 9,
    padding: 10,
    border: "1px solid #dce4ef",
    borderRadius: 9,
    background: "#ffffff",
    color: "#526176",
    fontWeight: 700,
    cursor: "pointer",
  },
  notice: {
    margin: "12px 0 0",
    padding: 10,
    borderRadius: 8,
    background: "#f7f9fc",
    fontSize: 13,
    lineHeight: 1.5,
  },
  divider: {
    margin: "22px 0",
    border: 0,
    borderTop: "1px solid #e7edf5",
  },
  warning: {
    margin: "16px 0 0",
    padding: 10,
    borderRadius: 8,
    background: "#fff7e6",
    color: "#8a5a13",
    fontSize: 12,
    lineHeight: 1.5,
  },
};