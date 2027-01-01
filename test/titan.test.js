import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import os from "node:os";
import path from "node:path";
import {copyFileSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import bcrypt from "bcryptjs";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");

async function start(t,port,databasePath,extra = {}) {
  const server = spawn(process.execPath,[path.join(root,"server/index.js")],{
    cwd:root,
    env:{
      ...process.env,
      NODE_OPTIONS:`--import=${path.join(root,"test-support/mock-providers.js")}`,
      PORT:String(port),DATABASE_PATH:databasePath,JWT_SECRET:"test-secret-at-least-32-characters-long",
      OWNER_EMAIL:"owner@example.com",OWNER_PASSWORD:"OwnerPassword123!",
      GEMINI_API_KEY:"test-gemini-key",OPENAI_API_KEY:"",RAILWAY_ENVIRONMENT_ID:"",...extra,
    },
    stdio:"ignore",
  });
  const stop = async () => {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const exited = new Promise((resolve) => server.once("exit",resolve));
    server.kill("SIGTERM");
    await exited;
  };
  t.after(stop);
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve,50));
  }
  const call = async (url,{method = "GET",token,body,form} = {}) => {
    const response = await fetch(base + url,{
      method,
      headers:{...(token ? {Authorization:`Bearer ${token}`} : {}),...(body ? {"Content-Type":"application/json"} : {})},
      body:form || (body && JSON.stringify(body)),
    });
    const json = response.headers.get("content-type")?.includes("json") && !response.headers.get("content-disposition");
    return {status:response.status,headers:response.headers,data:json ? await response.json() : Buffer.from(await response.arrayBuffer())};
  };
  const login = async (email,password) => (await call("/api/auth/login",{method:"POST",body:{email,password}}));
  const register = async (email) => (await call("/api/auth/register",{method:"POST",body:{name:"Someone",email,password:"Password123!"}})).data;
  return {call,login,register,stop};
}

const upload = (name,content) => {
  const form = new FormData();
  form.append("file",new Blob([content]),name);
  return form;
};

test("projects, files, account security, admin roles and backups",async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(),"kf-titan-"));
  t.after(() => rmSync(directory,{recursive:true,force:true}));
  const databasePath = path.join(directory,"db.sqlite");
  const {call,login,register} = await start(t,18801,databasePath);
  const owner = (await login("owner@example.com","OwnerPassword123!")).data.token;
  const alice = await register("alice@example.com");
  const bob = await register("bob@example.com");
  const a = alice.token;

  const project = (await call("/api/projects",{method:"POST",token:a,body:{name:"Demo"}})).data;
  const note = await call(`/api/projects/${project.id}/files`,{method:"POST",token:a,form:upload("ملف.md","# hello")});
  assert.equal(note.status,201);
  assert.equal(note.data.name,"ملف.md");
  const traversal = await call(`/api/projects/${project.id}/files`,{method:"POST",token:a,body:{name:"../../etc/passwd.txt",content:"x"}});
  assert.equal(traversal.data.name,"passwd.txt");
  for (const [name,content] of [["run.exe","MZ"],["fake.png","<script>"],["binary.txt","a\0b"]]) {
    assert.equal((await call(`/api/projects/${project.id}/files`,{method:"POST",token:a,form:upload(name,content)})).status,415,name);
  }
  assert.equal((await call(`/api/projects/${project.id}/files`,{method:"POST",token:a,form:upload("big.txt","x".repeat(2 * 1024 * 1024 + 1))})).status,400);
  assert.equal((await call(`/api/files/${note.data.id}`,{method:"PUT",token:a,body:{content:"changed"}})).status,200);
  assert.equal((await call(`/api/files/${note.data.id}`,{token:a})).data.content,"changed");
  const download = await call(`/api/files/${note.data.id}/download`,{token:a});
  assert.match(download.headers.get("content-disposition"),/^attachment/);
  assert.equal(download.data.toString(),"changed");

  // Nobody else, not even the owner, can reach a user's project or files.
  for (const token of [bob.token,owner]) {
    assert.equal((await call(`/api/projects/${project.id}`,{token})).status,404);
    assert.equal((await call(`/api/files/${note.data.id}`,{token})).status,404);
    assert.equal((await call(`/api/files/${note.data.id}/download`,{token})).status,404);
    assert.equal((await call(`/api/projects/${project.id}`,{method:"DELETE",token})).status,404);
  }
  assert.equal((await call("/api/projects")).status,401);

  assert.equal((await call("/api/me/password",{method:"POST",token:a,body:{currentPassword:"wrong",newPassword:"NewPassword1!"}})).status,403);
  const changed = await call("/api/me/password",{method:"POST",token:a,body:{currentPassword:"Password123!",newPassword:"NewPassword1!"}});
  assert.equal((await call("/api/me",{token:a})).status,401,"old sessions end with the old password");
  assert.equal((await call("/api/me",{token:changed.data.token})).status,200);
  assert.equal((await login("alice@example.com","NewPassword1!")).status,200);
  const exported = await call("/api/me/export",{token:changed.data.token});
  assert.ok(!exported.data.toString().includes("password"+"_hash"));

  // Admins manage ordinary users only, and cannot reach owner tools.
  assert.equal((await call(`/api/admin/users/${bob.user.id}/role`,{method:"POST",token:owner,body:{role:"admin"}})).status,200);
  assert.equal((await call("/api/admin/users",{token:bob.token})).status,200);
  for (const [url,method] of [["/api/admin/settings","GET"],["/api/admin/backups","POST"],["/api/admin/providers/gemini/test","POST"],["/api/admin/announcement","PUT"],[`/api/admin/users/${alice.user.id}/role`,"POST"]]) {
    assert.equal((await call(url,{method,token:bob.token})).status,403,url);
  }
  assert.equal((await call("/api/admin/users/1",{method:"DELETE",token:bob.token})).status,403);

  const tested = await call("/api/admin/providers/gemini/test",{method:"POST",token:owner});
  assert.equal(tested.data.ok,true);
  const providers = await call("/api/providers",{token:owner});
  assert.equal(providers.data[0].lastTest.ok,true);
  assert.ok(!JSON.stringify(providers.data).includes("test-gemini-key"));
  assert.equal((await call("/api/status",{token:owner})).data.database,"ok");
  assert.equal((await call("/api/dashboard",{token:changed.data.token})).data.files,2);

  // Backup, then restore it as a separate copy and read the data back.
  const {name} = (await call("/api/admin/backups",{method:"POST",token:owner})).data;
  assert.equal((await call(`/api/admin/backups/${name}`,{token:bob.token})).status,403);
  assert.equal((await call("/api/admin/backups/..%2Fdb.sqlite",{token:owner})).status,404);
  const copy = path.join(directory,"restored.sqlite");
  writeFileSync(copy,(await call(`/api/admin/backups/${name}`,{token:owner})).data);
  const restored = new DatabaseSync(copy);
  assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  assert.equal(restored.prepare("SELECT COUNT(*) AS count FROM users").get().count,3);
  assert.equal(restored.prepare("SELECT COUNT(*) AS count FROM project_files").get().count,2);
  restored.close();
});

test("an old database is backed up, migrated and never has passwords overwritten; data survives restart",async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(),"kf-migrate-"));
  t.after(() => rmSync(directory,{recursive:true,force:true}));
  const databasePath = path.join(directory,"db.sqlite");
  const old = new DatabaseSync(databasePath);
  old.exec("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'user',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
  const hash = await bcrypt.hash("TheirOwnPassword1",10);
  old.prepare("INSERT INTO users(name,email,password_hash) VALUES('Squatter','owner@example.com',?)").run(hash);
  old.close();

  const first = await start(t,18802,databasePath);
  const own = await first.login("owner@example.com","TheirOwnPassword1");
  assert.equal(own.status,200);
  assert.equal(own.data.user.role,"user","a different password must not be promoted or replaced");
  assert.equal((await first.login("owner@example.com","OwnerPassword123!")).status,401);
  const {readdirSync} = await import("node:fs");
  const [backup] = readdirSync(path.join(directory,"backups"));
  assert.match(backup,/^kairoforge-premigration-/);
  copyFileSync(path.join(directory,"backups",backup),path.join(directory,"check.sqlite"));
  const check = new DatabaseSync(path.join(directory,"check.sqlite"));
  assert.equal(check.prepare("SELECT password_hash FROM users").get().password_hash,hash);
  check.close();
  await first.stop();

  const second = await start(t,18803,databasePath);
  assert.equal((await second.call("/api/me",{token:own.data.token})).status,200,"sessions and data survive a restart");
  assert.equal(readdirSync(path.join(directory,"backups")).length,1,"migration backup happens once");
});

test("chat keeps context, reports the model and hides provider errors",async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(),"kf-chat-"));
  t.after(() => rmSync(directory,{recursive:true,force:true}));
  const {call,register} = await start(t,18804,path.join(directory,"db.sqlite"));
  const {token} = await register("chat@example.com");
  const first = await call("/api/chat",{method:"POST",token,body:{prompt:"Hello"}});
  assert.equal(first.data.provider,"gemini");
  assert.ok(first.data.model);
  const failed = await call("/api/chat",{method:"POST",token,body:{prompt:"simulate provider failure"}});
  assert.equal(failed.status,502);
  assert.ok(!failed.data.error.includes("Simulated"),"raw upstream text stays on the server");
  const other = await call("/api/chat",{method:"POST",token,body:{prompt:"x",provider:"openai"}});
  assert.equal(other.status,503);
  assert.equal((await call("/api/usage",{token})).data.dailyUsed,1);
});
