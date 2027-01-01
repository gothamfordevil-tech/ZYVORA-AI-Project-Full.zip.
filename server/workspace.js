// Projects, files, profile, dashboard and status: everything scoped to the signed-in user.
import express from "express";
import multer from "multer";
import bcrypt from "bcryptjs";
import path from "node:path";
import { textProviders, isConfigured } from "./providers.js";

const MB = 1024 * 1024;
export const FILE_LIMIT = 2 * MB;
const STORAGE_LIMITS = {guest:5 * MB, user:50 * MB, admin:200 * MB, owner:500 * MB};

const TEXT = new Set([".txt",".md",".csv",".json",".js",".ts",".jsx",".tsx",".py",".java",".kt",".c",".cpp",".h",".go",".rs",".rb",".php",".sql",".sh",".html",".css",".xml",".yaml",".yml",".toml",".log"]);
const BINARY = {
  ".png":["image/png",(b) => b.subarray(0,4).equals(Buffer.from([0x89,0x50,0x4e,0x47]))],
  ".jpg":["image/jpeg",(b) => b[0] === 0xff && b[1] === 0xd8],
  ".jpeg":["image/jpeg",(b) => b[0] === 0xff && b[1] === 0xd8],
  ".gif":["image/gif",(b) => b.toString("latin1",0,4) === "GIF8"],
  ".webp":["image/webp",(b) => b.toString("latin1",0,4) === "RIFF" && b.toString("latin1",8,12) === "WEBP"],
  ".pdf":["application/pdf",(b) => b.toString("latin1",0,5) === "%PDF-"],
};

const cleanName = (value) => path.basename(String(value || "").replace(/\\/g,"/"))
  .replace(/[\u0000-\u001f<>:"|?*]/g,"").trim().slice(0,120);

// Returns the stored MIME type, or null when the content is not allowed.
function fileType(name,buffer) {
  const extension = path.extname(name).toLowerCase();
  if (TEXT.has(extension)) return buffer.includes(0) ? null : "text/plain";
  const binary = BINARY[extension];
  return binary && binary[1](buffer) ? binary[0] : null;
}

export function workspaceRoutes({db,audit,authRequired,userToken,persistent,version}) {
  const router = express.Router();
  const upload = multer({storage:multer.memoryStorage(),limits:{fileSize:FILE_LIMIT,files:1},defParamCharset:"utf8"});
  const count = (sql,...values) => db.prepare(sql).get(...values).count;
  const storageUsed = (userId) => count("SELECT COALESCE(SUM(size),0) AS count FROM project_files WHERE user_id=?",userId);
  const limitFor = (user) => STORAGE_LIMITS[user.role] ?? STORAGE_LIMITS.user;
  const ownProject = (id,userId) => db.prepare("SELECT id,name,description,created_at,updated_at FROM projects WHERE id=? AND user_id=?").get(id,userId);
  const ownFile = (id,userId) => db.prepare("SELECT * FROM project_files WHERE id=? AND user_id=?").get(id,userId);
  const fileColumns = "f.id,f.project_id,f.name,f.mime,f.size,f.created_at,f.updated_at,p.name AS project_name";
  const touch = (projectId) => db.prepare("UPDATE projects SET updated_at=CURRENT_TIMESTAMP WHERE id=?").run(projectId);

  router.get("/projects",authRequired,(req,res) => res.json(db.prepare(
    `SELECT p.id,p.name,p.description,p.created_at,p.updated_at,COUNT(f.id) AS files,COALESCE(SUM(f.size),0) AS size
     FROM projects p LEFT JOIN project_files f ON f.project_id=p.id WHERE p.user_id=?
     GROUP BY p.id ORDER BY p.updated_at DESC, p.id DESC`).all(req.user.id)));

  const projectInput = (req,res) => {
    const name = String(req.body.name || "").trim().slice(0,80);
    if (!name) { res.status(400).json({error:"Project name is required"}); return null; }
    return {name,description:String(req.body.description || "").trim().slice(0,500)};
  };

  router.post("/projects",authRequired,(req,res) => {
    const input = projectInput(req,res);
    if (!input) return;
    if (count("SELECT COUNT(*) AS count FROM projects WHERE user_id=?",req.user.id) >= 100) {
      return res.status(409).json({error:"The limit of 100 projects has been reached"});
    }
    const {lastInsertRowid} = db.prepare("INSERT INTO projects(user_id,name,description) VALUES(?,?,?)")
      .run(req.user.id,input.name,input.description);
    audit(req.user.id,"project.created",Number(lastInsertRowid));
    res.status(201).json(ownProject(lastInsertRowid,req.user.id));
  });

  router.get("/projects/:id",authRequired,(req,res) => {
    const project = ownProject(req.params.id,req.user.id);
    if (!project) return res.status(404).json({error:"Project not found"});
    const files = db.prepare(`SELECT ${fileColumns} FROM project_files f JOIN projects p ON p.id=f.project_id
      WHERE f.project_id=? ORDER BY f.name`).all(project.id);
    res.json({...project,files});
  });

  router.put("/projects/:id",authRequired,(req,res) => {
    const input = projectInput(req,res);
    if (!input) return;
    const result = db.prepare("UPDATE projects SET name=?,description=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?")
      .run(input.name,input.description,req.params.id,req.user.id);
    if (!result.changes) return res.status(404).json({error:"Project not found"});
    res.json(ownProject(req.params.id,req.user.id));
  });

  router.delete("/projects/:id",authRequired,(req,res) => {
    const result = db.prepare("DELETE FROM projects WHERE id=? AND user_id=?").run(req.params.id,req.user.id);
    if (!result.changes) return res.status(404).json({error:"Project not found"});
    audit(req.user.id,"project.deleted",Number(req.params.id));
    res.status(204).end();
  });

  router.get("/files",authRequired,(req,res) => res.json({
    used:storageUsed(req.user.id),
    limit:limitFor(req.user),
    fileLimit:FILE_LIMIT,
    types:[...TEXT,...Object.keys(BINARY)],
    files:db.prepare(`SELECT ${fileColumns} FROM project_files f JOIN projects p ON p.id=f.project_id
      WHERE f.user_id=? ORDER BY f.updated_at DESC, f.id DESC`).all(req.user.id),
  }));

  // Stores a new file, or a new version of an existing one.
  function save(req,res,{projectId,fileId,name,buffer}) {
    const mime = fileType(name,buffer);
    if (!name || !mime) return res.status(415).json({error:"This file type is not allowed, or its content does not match its extension"});
    if (buffer.length > FILE_LIMIT) return res.status(413).json({error:"File exceeds the 2 MB limit"});
    const previous = fileId ? ownFile(fileId,req.user.id).size : 0;
    if (storageUsed(req.user.id) - previous + buffer.length > limitFor(req.user)) {
      return res.status(413).json({error:"Your storage space is full"});
    }
    let id = fileId;
    if (id) {
      db.prepare("UPDATE project_files SET name=?,mime=?,size=?,content=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(name,mime,buffer.length,buffer,id);
    } else {
      id = Number(db.prepare("INSERT INTO project_files(user_id,project_id,name,mime,size,content) VALUES(?,?,?,?,?,?)")
        .run(req.user.id,projectId,name,mime,buffer.length,buffer).lastInsertRowid);
    }
    touch(projectId);
    audit(req.user.id,fileId ? "file.updated" : "file.created",id);
    res.status(fileId ? 200 : 201).json({id,name,mime,size:buffer.length,project_id:Number(projectId)});
  }

  router.post("/projects/:id/files",authRequired,upload.single("file"),(req,res) => {
    const project = ownProject(req.params.id,req.user.id);
    if (!project) return res.status(404).json({error:"Project not found"});
    const name = cleanName(req.file ? req.file.originalname : req.body.name);
    const buffer = req.file ? req.file.buffer : Buffer.from(String(req.body.content ?? ""),"utf8");
    if (count("SELECT COUNT(*) AS count FROM project_files WHERE project_id=?",project.id) >= 500) {
      return res.status(409).json({error:"This project already has 500 files"});
    }
    save(req,res,{projectId:project.id,name,buffer});
  });

  router.get("/files/:id",authRequired,(req,res) => {
    const file = ownFile(req.params.id,req.user.id);
    if (!file) return res.status(404).json({error:"File not found"});
    const {content,user_id:_owner,...details} = file;
    res.json({...details,content:file.mime === "text/plain" ? Buffer.from(content).toString("utf8") : null});
  });

  router.get("/files/:id/download",authRequired,(req,res) => {
    const file = ownFile(req.params.id,req.user.id);
    if (!file) return res.status(404).json({error:"File not found"});
    // Always an attachment: uploaded HTML must never run on this origin.
    res.attachment(file.name);
    res.set({"Content-Type":file.mime,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"});
    res.send(Buffer.from(file.content));
  });

  router.put("/files/:id",authRequired,(req,res) => {
    const file = ownFile(req.params.id,req.user.id);
    if (!file) return res.status(404).json({error:"File not found"});
    const hasContent = typeof req.body.content === "string";
    if (hasContent && file.mime !== "text/plain") return res.status(415).json({error:"Only text files can be edited"});
    save(req,res,{
      projectId:file.project_id,
      fileId:file.id,
      name:req.body.name === undefined ? file.name : cleanName(req.body.name),
      buffer:hasContent ? Buffer.from(req.body.content,"utf8") : Buffer.from(file.content),
    });
  });

  router.delete("/files/:id",authRequired,(req,res) => {
    const file = ownFile(req.params.id,req.user.id);
    if (!file) return res.status(404).json({error:"File not found"});
    db.prepare("DELETE FROM project_files WHERE id=?").run(file.id);
    touch(file.project_id);
    audit(req.user.id,"file.deleted",file.id);
    res.status(204).end();
  });

  router.patch("/me",authRequired,(req,res) => {
    const name = String(req.body.name || "").trim().slice(0,80);
    if (name.length < 2) return res.status(400).json({error:"Name must contain at least 2 characters"});
    db.prepare("UPDATE users SET name=? WHERE id=?").run(name,req.user.id);
    audit(req.user.id,"account.profile_updated",req.user.id);
    res.json({...req.user,name});
  });

  // Raising token_version signs every earlier session out.
  const rotate = (user) => {
    db.prepare("UPDATE users SET token_version=token_version+1 WHERE id=?").run(user.id);
    return userToken(user);
  };

  router.post("/me/password",authRequired,async (req,res) => {
    if (req.user.role === "guest") return res.status(403).json({error:"Guest accounts have no password"});
    const current = String(req.body.currentPassword || "");
    const next = String(req.body.newPassword || "");
    if (next.length < 8) return res.status(400).json({error:"Password must contain at least 8 characters"});
    const {password_hash:hash} = db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.user.id);
    if (!(await bcrypt.compare(current,hash))) return res.status(403).json({error:"Current password is incorrect"});
    db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(await bcrypt.hash(next,12),req.user.id);
    audit(req.user.id,"account.password_changed",req.user.id);
    res.json({token:rotate(req.user)});
  });

  router.post("/me/sessions/revoke",authRequired,(req,res) => {
    audit(req.user.id,"account.sessions_revoked",req.user.id);
    res.json({token:rotate(req.user)});
  });

  router.get("/me/activity",authRequired,(req,res) => res.json(db.prepare(
    "SELECT id,action,created_at FROM audit_logs WHERE actor_id=? ORDER BY id DESC LIMIT 100").all(req.user.id)));

  router.get("/me/export",authRequired,(req,res) => {
    res.attachment("zyvora-ai-export.json");
    res.json({
      exportedAt:new Date().toISOString(),
      account:req.user,
      conversations:db.prepare("SELECT id,title,created_at FROM conversations WHERE user_id=?").all(req.user.id)
        .map((conversation) => ({...conversation,messages:db.prepare(
          "SELECT role,content,created_at FROM messages WHERE conversation_id=? ORDER BY id").all(conversation.id)})),
      projects:db.prepare("SELECT id,name,description,created_at FROM projects WHERE user_id=?").all(req.user.id),
      files:db.prepare("SELECT id,project_id,name,mime,size,created_at FROM project_files WHERE user_id=?").all(req.user.id),
    });
  });

  const providerStates = () => Object.entries(textProviders).map(([id,provider]) => {
    const test = db.prepare("SELECT ok,message,tested_at FROM integration_tests WHERE provider=?").get(id);
    return {
      id,label:provider.label,keyName:provider.keyName,model:provider.model(),configured:isConfigured(id),
      lastTest:test && isConfigured(id) ? {ok:Boolean(test.ok),message:test.message,testedAt:test.tested_at} : null,
    };
  });
  router.get("/providers",authRequired,(_req,res) => res.json(providerStates()));

  router.get("/status",authRequired,(_req,res) => {
    let database = "ok";
    try {
      if (db.prepare("PRAGMA quick_check").get().quick_check !== "ok") database = "damaged";
    } catch { database = "error"; }
    res.json({server:"ok",database,persistent,version,node:process.versions.node,
      uptimeSeconds:Math.round(process.uptime()),providers:providerStates()});
  });

  router.get("/dashboard",authRequired,(req,res) => {
    const id = req.user.id;
    const days = db.prepare("SELECT date,count FROM usage WHERE user_id=? AND date >= date('now','-6 days') ORDER BY date").all(id);
    res.json({
      projects:count("SELECT COUNT(*) AS count FROM projects WHERE user_id=?",id),
      files:count("SELECT COUNT(*) AS count FROM project_files WHERE user_id=?",id),
      conversations:count("SELECT COUNT(*) AS count FROM conversations WHERE user_id=?",id),
      operations:count("SELECT COUNT(*) AS count FROM audit_logs WHERE actor_id=? AND action IN ('ai.chat','file.analyzed','image.generated','video.started','voice.session')",id),
      users:["owner","admin"].includes(req.user.role) ? count("SELECT COUNT(*) AS count FROM users") : null,
      storageUsed:storageUsed(id),
      storageLimit:limitFor(req.user),
      week:days,
      activity:db.prepare("SELECT action,created_at FROM audit_logs WHERE actor_id=? ORDER BY id DESC LIMIT 8").all(id),
    });
  });

  // Notices are computed from live state, so nothing here can go stale.
  router.get("/notifications",authRequired,(req,res) => {
    const notices = [];
    const announcement = db.prepare("SELECT value FROM system_settings WHERE key='announcement'").get()?.value;
    if (announcement) notices.push({level:"info",code:"announcement",message:announcement});
    if (req.user.role !== "owner") {
      const prefix = req.user.role === "guest" ? "guest" : "free";
      const limit = Number(db.prepare("SELECT value FROM system_settings WHERE key=?").get(`${prefix}DailyLimit`)?.value ?? 5);
      const used = db.prepare("SELECT count FROM usage WHERE user_id=? AND date=?").get(req.user.id,new Date().toISOString().slice(0,10))?.count || 0;
      if (used >= limit) notices.push({level:"error",code:"quota_reached"});
      else if (used && used >= limit * 0.8) notices.push({level:"warning",code:"quota_near",remaining:limit - used});
    }
    if (storageUsed(req.user.id) > limitFor(req.user) * 0.9) notices.push({level:"warning",code:"storage_near"});
    if (!Object.keys(textProviders).some(isConfigured)) notices.push({level:"warning",code:"no_provider"});
    if (!persistent && req.user.role === "owner") notices.push({level:"error",code:"not_persistent"});
    res.json(notices);
  });

  return router;
}
