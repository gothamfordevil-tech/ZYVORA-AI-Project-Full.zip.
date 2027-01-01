// Settings the owner can change from the app. Secrets are encrypted at rest and never sent back.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const env = process.env;
export const SECRET_KEYS = ["GEMINI_API_KEY","OPENAI_API_KEY"];
export const PLAIN_KEYS = ["GEMINI_MODEL","GEMINI_LIVE_MODEL","GEMINI_TTS_MODEL","GEMINI_IMAGE_MODEL","OPENAI_TEXT_MODEL","OPENAI_IMAGE_MODEL"];

export function runtimeConfig(db,jwtSecret) {
  const key = createHash("sha256").update(`kf-settings:${jwtSecret}`).digest();
  const original = Object.fromEntries([...SECRET_KEYS,...PLAIN_KEYS].map((name) => [name,env[name] || ""]));
  const stored = (name) => db.prepare("SELECT value FROM system_settings WHERE key=?").get(`config:${name}`)?.value || "";

  const seal = (text) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm",key,iv);
    const body = Buffer.concat([cipher.update(text,"utf8"),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),body]).toString("base64");
  };
  const open = (value) => {
    try {
      const data = Buffer.from(value,"base64");
      const decipher = createDecipheriv("aes-256-gcm",key,data.subarray(0,12));
      decipher.setAuthTag(data.subarray(12,28));
      return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString("utf8");
    } catch {
      // Sealed under a different JWT_SECRET; the server variable applies instead.
      return "";
    }
  };

  // A value saved in the app wins over the server variable.
  function apply() {
    for (const name of Object.keys(original)) {
      const saved = stored(name);
      const value = saved ? (SECRET_KEYS.includes(name) ? open(saved) : saved) : "";
      if (value || original[name]) env[name] = value || original[name];
      else delete env[name];
    }
  }

  function set(name,value) {
    if (value) {
      db.prepare("INSERT INTO system_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .run(`config:${name}`,SECRET_KEYS.includes(name) ? seal(value) : value);
    } else {
      db.prepare("DELETE FROM system_settings WHERE key=?").run(`config:${name}`);
    }
    apply();
  }

  const describe = () => ({
    secrets:SECRET_KEYS.map((name) => ({name,configured:Boolean(env[name]),source:stored(name) && open(stored(name)) ? "app" : original[name] ? "server" : "none"})),
    values:Object.fromEntries(PLAIN_KEYS.map((name) => [name,stored(name)])),
  });

  apply();
  return {set,describe};
}
