// Owner controls, developer dashboard, voice and speech routes, and the data behind the admin bot.
import express from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { textProviders, isConfigured, generateText } from "./providers.js";
import { synthesize, VOICES } from "./media.js";
import { SECRET_KEYS, PLAIN_KEYS } from "./secrets.js";

const env = process.env;
export const FEATURES = {chat:true,analyze:true,image:true,video:true,voice:true,dictation:true,speech:true,geminiImage:false};
export const DEVELOPER_PERMISSIONS = ["status","errors","audit","stats","alerts"];

export function featureStore(db) {
  const enabled = (name) => {
    const value = db.prepare("SELECT value FROM system_settings WHERE key=?").get(`feature:${name}`)?.value;
    return value === undefined ? FEATURES[name] : value === "1";
  };
  return {
    enabled,
    all:() => Object.fromEntries(Object.keys(FEATURES).map((name) => [name,enabled(name)])),
    set(name,on) {
      db.prepare("INSERT INTO system_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(`feature:${name}`,on ? "1" : "0");
    },
    require:(name) => (_req,res,next) => enabled(name) ? next() : res.status(403).json({error:"This feature is turned off by the owner."}),
  };
}

export function developerStore(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS developer_access (
    user_id INTEGER PRIMARY KEY, permissions TEXT NOT NULL DEFAULT '', telegram_id TEXT NOT NULL DEFAULT '',
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`);
  const read = (row) => ({permissions:row?.permissions ? row.permissions.split(",") : [],telegramId:row?.telegram_id || ""});
  // Permissions count only while the account still has the developer role.
  const active = () => db.prepare("SELECT d.* FROM developer_access d JOIN users u ON u.id=d.user_id WHERE u.role='developer'").all();
  return {
    get:(userId) => read(db.prepare("SELECT * FROM developer_access WHERE user_id=?").get(userId)),
    set(userId,permissions,telegramId) {
      db.prepare(`INSERT INTO developer_access(user_id,permissions,telegram_id) VALUES(?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET permissions=excluded.permissions,telegram_id=excluded.telegram_id`)
        .run(userId,permissions.join(","),telegramId);
    },
    byTelegram(id) {
      const row = active().find((item) => item.telegram_id && item.telegram_id === id);
      return row ? read(row).permissions : null;
    },
    alertRecipients:() => active().map(read).filter((item) => item.permissions.includes("alerts")).map((item) => item.telegramId),
  };
}

export function systemState({db,databasePath,persistent}) {
  let database = "ok";
  try {
    if (db.prepare("PRAGMA quick_check").get().quick_check !== "ok") database = "damaged";
  } catch { database = "error"; }
  let disk = null;
  try {
    const info = fs.statfsSync(path.dirname(databasePath));
    disk = {freeBytes:info.bavail * info.bsize,totalBytes:info.blocks * info.bsize};
  } catch { /* not available on every platform */ }
  return {database,persistent,uptimeSeconds:Math.round(process.uptime()),memoryBytes:process.memoryUsage().rss,disk};
}

export const deployment = () => ({
  commit:(env.RAILWAY_GIT_COMMIT_SHA || "").slice(0,7),
  message:(env.RAILWAY_GIT_COMMIT_MESSAGE || "").split("\n")[0],
  branch:env.RAILWAY_GIT_BRANCH || "",
  id:env.RAILWAY_DEPLOYMENT_ID || "",
  environment:env.RAILWAY_ENVIRONMENT_NAME || "local",
});

export function usageReport(db) {
  const date = new Date().toISOString().slice(0,10);
  return {
    totals:{
      users:db.prepare("SELECT COUNT(*) AS count FROM users").get().count,
      conversations:db.prepare("SELECT COUNT(*) AS count FROM conversations").get().count,
      messages:db.prepare("SELECT COUNT(*) AS count FROM messages").get().count,
      usesToday:db.prepare("SELECT COALESCE(SUM(count),0) AS count FROM usage WHERE date=?").get(date).count,
      errorsToday:db.prepare("SELECT COUNT(*) AS count FROM error_logs WHERE created_at >= date('now')").get().count,
    },
    topUsers:db.prepare(`SELECT u.id,u.name,u.role,m.count FROM monthly_usage m JOIN users u ON u.id=m.user_id
      WHERE m.month=? AND m.count > 0 ORDER BY m.count DESC LIMIT 10`).all(date.slice(0,7)),
  };
}

export function controlRoutes({db,databasePath,persistent,audit,authRequired,ownerRequired,config,features,developers,settingNumber,sendFailure}) {
  const router = express.Router();
  db.exec(`CREATE TABLE IF NOT EXISTS media_usage (user_id INTEGER NOT NULL, date TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(user_id,date), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`);
  const audioUpload = multer({storage:multer.memoryStorage(),limits:{fileSize:12 * 1024 * 1024,files:1}});

  // Dictation and read-aloud have their own daily allowance, so they do not use up chat requests.
  function mediaAllowance(req,res,next) {
    if (!env.GEMINI_API_KEY) return res.status(503).json({error:"Voice features need GEMINI_API_KEY on the server."});
    if (req.user.role === "owner") return next();
    const date = new Date().toISOString().slice(0,10);
    const limit = settingNumber("mediaDailyLimit",30);
    const used = db.prepare("SELECT count FROM media_usage WHERE user_id=? AND date=?").get(req.user.id,date)?.count || 0;
    if (used >= limit) return res.status(429).json({error:`The daily voice limit of ${limit} has been reached. Try again tomorrow.`});
    db.prepare("INSERT INTO media_usage(user_id,date,count) VALUES(?,?,1) ON CONFLICT(user_id,date) DO UPDATE SET count=count+1").run(req.user.id,date);
    next();
  }

  router.get("/features",authRequired,(_req,res) => res.json({...features.all(),voices:VOICES}));

  router.post("/transcribe",authRequired,features.require("dictation"),audioUpload.single("audio"),mediaAllowance,async (req,res) => {
    if (!req.file || req.file.mimetype !== "audio/wav") return res.status(400).json({error:"A WAV recording is required"});
    try {
      const {text} = await generateText(
        [{role:"user",content:"Transcribe this recording exactly, in the language spoken. Reply with the spoken words only. If there is no speech, reply with [silence]."}],
        {provider:"gemini",parts:[{inlineData:{mimeType:"audio/wav",data:req.file.buffer.toString("base64")}}]});
      res.json({text:/^\[silence\]\.?$/i.test(text) ? "" : text});
    } catch (error) {
      sendFailure(res,error,"transcribe",req.user.id);
    }
  });

  router.post("/speech",authRequired,features.require("speech"),mediaAllowance,async (req,res) => {
    const text = String(req.body.text || "").trim();
    if (!text) return res.status(400).json({error:"Text is required"});
    try {
      const audio = await synthesize(text.slice(0,4000),req.body.voice);
      res.set({"Content-Type":"audio/wav","Cache-Control":"private, no-store"});
      res.send(audio);
    } catch (error) {
      sendFailure(res,error,"speech",req.user.id);
    }
  });

  router.get("/admin/control",authRequired,ownerRequired,(_req,res) => res.json({
    ...config.describe(),
    features:features.all(),
    mediaDailyLimit:settingNumber("mediaDailyLimit",30),
    developerPermissions:DEVELOPER_PERMISSIONS,
    developers:db.prepare("SELECT id,name,email FROM users WHERE role='developer' ORDER BY name").all()
      .map((user) => ({...user,...developers.get(user.id)})),
    system:systemState({db,databasePath,persistent}),
    report:usageReport(db),
    telegram:{configured:Boolean(env.TELEGRAM_BOT_TOKEN),ownerLinked:Boolean(env.TELEGRAM_OWNER_CHAT_ID)},
  }));

  router.put("/admin/config",authRequired,ownerRequired,(req,res) => {
    const changes = Object.entries(req.body || {}).filter(([name]) => SECRET_KEYS.includes(name) || PLAIN_KEYS.includes(name));
    if (!changes.length) return res.status(400).json({error:"No valid settings provided"});
    for (const [name,value] of changes) {
      const text = String(value ?? "").trim();
      const valid = !text || (SECRET_KEYS.includes(name) ? /^[\x21-\x7e]{10,400}$/.test(text) : /^[\w.\-]{2,100}$/.test(text));
      if (!valid) return res.status(400).json({error:`${name} is not a valid value`});
    }
    for (const [name,value] of changes) {
      config.set(name,String(value ?? "").trim());
      db.prepare("DELETE FROM integration_tests").run();
      // Only the name is logged, never the value.
      audit(req.user.id,"system.setting_updated",null,{key:name});
    }
    res.json(config.describe());
  });

  router.put("/admin/features",authRequired,ownerRequired,(req,res) => {
    for (const [name,on] of Object.entries(req.body || {})) {
      if (!Object.hasOwn(FEATURES,name) || typeof on !== "boolean") continue;
      features.set(name,on);
      audit(req.user.id,"system.setting_updated",null,{key:`feature:${name}`,value:on});
    }
    res.json(features.all());
  });

  router.put("/admin/developers/:id",authRequired,ownerRequired,(req,res) => {
    const user = db.prepare("SELECT id FROM users WHERE id=? AND role='developer'").get(req.params.id);
    if (!user) return res.status(404).json({error:"Developer not found"});
    const permissions = DEVELOPER_PERMISSIONS.filter((name) => Array.isArray(req.body.permissions) && req.body.permissions.includes(name));
    const telegramId = String(req.body.telegramId || "").trim();
    if (telegramId && !/^\d{3,20}$/.test(telegramId)) return res.status(400).json({error:"The Telegram ID must be a number"});
    developers.set(user.id,permissions,telegramId);
    audit(req.user.id,"developer.permissions_updated",user.id,{permissions});
    res.json(developers.get(user.id));
  });

  router.get("/developer",authRequired,(req,res) => {
    const owner = req.user.role === "owner";
    if (!owner && req.user.role !== "developer") return res.status(403).json({error:"Developer access required"});
    const permissions = owner ? DEVELOPER_PERMISSIONS : developers.get(req.user.id).permissions;
    const has = (name) => permissions.includes(name);
    res.json({
      permissions,
      status:has("status") ? {
        ...systemState({db,databasePath,persistent}),
        deployment:deployment(),
        services:Object.entries(textProviders).map(([id,item]) => ({id,label:item.label,model:item.model(),configured:isConfigured(id)})),
        features:features.all(),
      } : null,
      errors:has("errors") ? db.prepare("SELECT source,category,created_at FROM error_logs ORDER BY id DESC LIMIT 100").all() : null,
      audit:has("audit") ? db.prepare("SELECT action,actor_id,created_at FROM audit_logs ORDER BY id DESC LIMIT 100").all() : null,
      report:has("stats") ? {totals:usageReport(db).totals} : null,
    });
  });

  return router;
}

export function botActions({db,databasePath,persistent,backups,features,developers,audit}) {
  const megabytes = (value) => `${Math.round(value / 1048576)} MB`;
  return {
    developerPermissions:(id) => developers.byTelegram(id),
    alertRecipients:() => developers.alertRecipients(),
    status:() => {
      const state = systemState({db,databasePath,persistent});
      return `Server: online\nUptime: ${Math.floor(state.uptimeSeconds / 60)} min\nDatabase: ${state.database}\nStorage: ${state.persistent ? "persistent" : "TEMPORARY"}\nMemory: ${megabytes(state.memoryBytes)}${state.disk ? `\nDisk free: ${megabytes(state.disk.freeBytes)}` : ""}`;
    },
    services:() => Object.entries(textProviders).map(([id,item]) => `${item.label}: ${isConfigured(id) ? item.model() : "no key"}`).join("\n"),
    errors:() => db.prepare("SELECT source,category,created_at FROM error_logs ORDER BY id DESC LIMIT 10").all()
      .map((row) => `${row.created_at} ${row.source} ${row.category}`).join("\n") || "No errors recorded.",
    deployment:() => Object.entries(deployment()).map(([key,value]) => `${key}: ${value || "-"}`).join("\n"),
    stats:() => Object.entries(usageReport(db).totals).map(([key,value]) => `${key}: ${value}`).join("\n"),
    backup:() => {
      const name = backups.create(db);
      audit(null,"database.backup_created",null,{name,via:"telegram"});
      return `Backup created: ${name}`;
    },
    features:() => Object.entries(features.all()).map(([name,on]) => `${on ? "ON " : "OFF"} ${name}`).join("\n"),
    setFeature:(name,on) => {
      if (!Object.hasOwn(FEATURES,name)) return `Unknown feature. Use one of: ${Object.keys(FEATURES).join(", ")}`;
      features.set(name,on);
      audit(null,"system.setting_updated",null,{key:`feature:${name}`,value:on,via:"telegram"});
      return `${name} is now ${on ? "ON" : "OFF"}`;
    },
  };
}
