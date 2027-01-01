import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import path from "node:path";
import os from "node:os";
import {existsSync,mkdtempSync,rmSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {fileURLToPath} from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here,"..");
const endpoint = (port,path) => `http://127.0.0.1:${port}${path}`;

async function waitForServer(process, url) {
  for (let attempt=0; attempt<80; attempt++) {
    if (process.exitCode !== null) throw new Error(`Server exited with code ${process.exitCode}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve,50));
  }
  throw new Error("Server did not start");
}

async function jsonRequest(port,path,{method="GET",token,body,form}={}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (form) body = form;
  const response = await fetch(endpoint(port,path),{
    method,
    headers,
    body:body === undefined ? undefined : form || JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  return {response,data};
}

test("API auth, authorization, AI routes, account persistence and admin actions", async (t) => {
  const port = 18787;
  const databasePath = path.join(os.tmpdir(),`kairoforge-test-${process.pid}-${Date.now()}.sqlite`);
  const legacyDb = new DatabaseSync(databasePath);
  legacyDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      plan TEXT NOT NULL DEFAULT 'free',
      points INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO users(name,email,password_hash,plan,points) VALUES('Legacy','legacy@example.com','legacy-hash','pro',123);
    CREATE TABLE gift_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      points INTEGER NOT NULL,
      plan TEXT,
      used_by INTEGER,
      used_at TEXT,
      FOREIGN KEY(used_by) REFERENCES users(id)
    );
    INSERT INTO gift_codes(code,points) VALUES('LEGACY-KEEP',25);
    CREATE TABLE topup_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      reference TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reviewed_at TEXT,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    INSERT INTO topup_requests(user_id,amount,reference) VALUES(1,50,'legacy-ref');
  `);
  legacyDb.close();
  const server = spawn(process.execPath,[path.join(root,"server/index.js")],{
    cwd:root,
    env:{
      ...process.env,
      NODE_OPTIONS:`--import=${path.join(root,"test-support/mock-providers.js")}`,
      PORT:String(port),
      DATABASE_PATH:databasePath,
      JWT_SECRET:"test-secret-at-least-32-characters-long",
      OWNER_EMAIL:"owner@example.com",
      OWNER_PASSWORD:"OwnerPassword123!",
      GEMINI_API_KEY:"test-gemini-key",
      OPENAI_API_KEY:"test-openai-key",
      OPENAI_VIDEO_API_BASE:"https://api.openai.com/v1",
    },
    stdio:["ignore","ignore","pipe"],
  });
  t.after(async () => {
    if (server.exitCode === null) {
      const exited = new Promise((resolve) => server.once("exit",resolve));
      server.kill("SIGTERM");
      await exited;
    }
    for (const suffix of ["","-shm","-wal"]) rmSync(`${databasePath}${suffix}`,{force:true});
  });
  await waitForServer(server,endpoint(port,"/api/health"));

  const health = await fetch(endpoint(port,"/api/health")).then((response) => response.json());
  assert.deepEqual(health,{status:"ok",database:"ok",geminiConfigured:true,openAiConfigured:true,videoAvailable:true});

  const ownerLogin = await jsonRequest(port,"/api/auth/login",{
    method:"POST",body:{email:"owner@example.com",password:"OwnerPassword123!"},
  });
  assert.equal(ownerLogin.response.status,200);
  const ownerToken = ownerLogin.data.token;

  const registered = await jsonRequest(port,"/api/auth/register",{
    method:"POST",body:{name:"Test User",email:"test@example.com",password:"Password123!"},
  });
  assert.equal(registered.response.status,201);
  const userToken = registered.data.token;
  assert.equal(registered.data.user.role,"user");
  assert.equal((await jsonRequest(port,"/api/auth/register",{
    method:"POST",body:{name:"Test User",email:"test@example.com",password:"Password123!"},
  })).response.status,409);
  assert.equal((await jsonRequest(port,"/api/auth/login",{
    method:"POST",body:{email:"test@example.com",password:"wrong"},
  })).response.status,401);
  assert.equal((await jsonRequest(port,"/api/me",{token:userToken})).data.email,"test@example.com");
  assert.equal((await jsonRequest(port,"/api/admin/users",{token:userToken})).response.status,403);
  assert.equal((await jsonRequest(port,"/api/admin/users",{token:ownerToken})).response.status,200);
  assert.equal((await jsonRequest(port,"/api/admin/users",{token:"invalid"})).response.status,401);

  const failedProvider = await jsonRequest(port,"/api/chat",{
    method:"POST",token:userToken,body:{prompt:"simulate provider failure"},
  });
  assert.equal(failedProvider.response.status,502);
  let usage = await jsonRequest(port,"/api/usage",{token:userToken});
  assert.equal(usage.data.remainingToday,5,"failed upstream request must release its reserved free use");
  const providerErrors = await jsonRequest(port,"/api/admin/errors",{token:ownerToken});
  assert.equal(providerErrors.response.status,200);
  assert.equal(providerErrors.data[0].source,"chat");
  assert.equal(JSON.stringify(providerErrors.data).includes("test-gemini-key"),false);

  const chat = await jsonRequest(port,"/api/chat",{
    method:"POST",token:userToken,body:{prompt:"Hello",mode:"chat"},
  });
  assert.equal(chat.response.status,200);
  assert.equal(chat.data.text,"Mock Gemini analysis result");
  const identity = await jsonRequest(port,"/api/chat",{
    method:"POST",token:ownerToken,body:{prompt:"من هو مطورك؟"},
  });
  assert.equal(identity.response.status,200);
  assert.equal(identity.data.provider,"zyvora");
  assert.equal(identity.data.text,"أنا ZYVORA AI، مطوّري هو مصطفى ❤️\n\nصُمّمت لأكون رفيقك الذكي، أساعدك وأفهم طلباتك وأحوّل أفكارك إلى إنجازات. وراء هذا الاسم رؤية مصطفى وطموحه لصناعة تجربة ذكاء اصطناعي مميزة ومختلفة.\n\nZYVORA AI — إبداع مصطفى، وذكاء بلا حدود.");
  const history = await jsonRequest(port,`/api/conversations/${chat.data.conversationId}`,{token:userToken});
  assert.deepEqual(history.data.map((message) => message.role),["user","assistant"]);
  assert.equal((await jsonRequest(port,`/api/conversations/${chat.data.conversationId}`,{token:ownerToken})).response.status,404);

  const file = new FormData();
  file.append("file",new Blob(["%PDF-1.4 test"],{type:"application/pdf"}),"test.pdf");
  file.append("prompt","Summarize this document");
  const analysis = await jsonRequest(port,"/api/analyze",{method:"POST",token:userToken,form:file});
  assert.equal(analysis.response.status,200);
  assert.equal(analysis.data.text,"Mock Gemini analysis result");
  const imageFile = new FormData();
  imageFile.append("file",new Blob([new Uint8Array([137,80,78,71,13,10,26,10])],{type:"image/png"}),"test.png");
  imageFile.append("prompt","Describe this image");
  const imageAnalysis = await jsonRequest(port,"/api/analyze",{method:"POST",token:ownerToken,form:imageFile});
  assert.equal(imageAnalysis.response.status,200);
  const textFile = new FormData();
  textFile.append("file",new Blob(["A document to summarize"],{type:"text/plain"}),"notes.txt");
  const textAnalysis = await jsonRequest(port,"/api/analyze",{method:"POST",token:ownerToken,form:textFile});
  assert.equal(textAnalysis.response.status,200);
  const unsupported = new FormData();
  unsupported.append("file",new Blob(["document"],{type:"application/msword"}),"test.doc");
  assert.equal((await jsonRequest(port,"/api/analyze",{method:"POST",token:userToken,form:unsupported})).response.status,415);

  const image = await jsonRequest(port,"/api/image",{
    method:"POST",token:userToken,body:{prompt:"A purple mountain"},
  });
  assert.equal(image.response.status,200);
  assert.match(image.data.imageUrl,/generated\.png$/);

  const video = await jsonRequest(port,"/api/video",{
    method:"POST",token:userToken,body:{prompt:"A purple comet"},
  });
  assert.equal(video.response.status,202);
  assert.equal(video.data.jobId,"video-test-1");
  assert.equal((await jsonRequest(port,"/api/video/video-test-1",{token:ownerToken})).response.status,404);
  const videoStatus = await jsonRequest(port,"/api/video/video-test-1",{token:userToken});
  assert.equal(videoStatus.data.status,"completed");
  const videoContent = await fetch(endpoint(port,"/api/video/video-test-1/content"),{
    headers:{Authorization:`Bearer ${userToken}`},
  });
  assert.equal(videoContent.status,200);
  assert.equal(videoContent.headers.get("content-type"),"video/mp4");
  assert.equal((await fetch(endpoint(port,"/api/video/video-test-1/content"),{
    headers:{Authorization:`Bearer ${ownerToken}`},
  })).status,404);

  const voice = await jsonRequest(port,"/api/voice/session",{method:"POST",token:userToken,body:{}});
  assert.equal(voice.response.status,200);
  assert.equal(voice.data.provider,"gemini");
  assert.match(voice.data.url,/access_token=auth_tokens%2Ftest-token$/);
  assert.equal(JSON.stringify(voice.data).includes("test-openai-key"),false);
  assert.equal(JSON.stringify(voice.data).includes("test-gemini-key"),false);
  usage = await jsonRequest(port,"/api/usage",{token:userToken});
  assert.equal(usage.data.remainingToday,0,"successful voice sessions count against quota");

  for (const mode of ["writing","coding","translate","math"]) {
    const result = await jsonRequest(port,"/api/chat",{
      method:"POST",token:ownerToken,body:{prompt:`Check ${mode}`,mode},
    });
    assert.equal(result.response.status,200,`${mode} mode should use the chat provider`);
    assert.equal(result.data.text,"Mock Gemini analysis result");
  }

  const guest = await jsonRequest(port,"/api/auth/guest",{method:"POST",body:{}});
  assert.equal(guest.response.status,201);
  assert.equal(guest.data.user.role,"guest");
  const guestChat = await jsonRequest(port,"/api/chat",{
    method:"POST",token:guest.data.token,body:{prompt:"Hello guest"},
  });
  assert.equal(guestChat.response.status,200);
  usage = await jsonRequest(port,"/api/usage",{token:guest.data.token});
  assert.equal(usage.data.remainingToday,4);

  const settings = await jsonRequest(port,"/api/admin/settings",{
    method:"PUT",token:ownerToken,body:{freeDailyLimit:3,freeMonthlyLimit:30,guestDailyLimit:2,guestMonthlyLimit:1},
  });
  assert.equal(settings.response.status,200);
  assert.equal((await jsonRequest(port,"/api/admin/settings",{token:ownerToken})).data.freeDailyLimit,"3");
  assert.equal((await jsonRequest(port,"/api/admin/stats",{token:ownerToken})).response.status,200);
  assert.equal((await jsonRequest(port,"/api/admin/settings",{token:userToken})).response.status,403);
  assert.equal((await jsonRequest(port,"/api/admin/settings",{token:guest.data.token})).response.status,403);
  assert.equal((await jsonRequest(port,"/api/admin/settings",{
    method:"PUT",token:ownerToken,body:{freeDailyLimit:-1},
  })).response.status,400);
  assert.equal((await jsonRequest(port,"/api/admin/users/1/role",{
    method:"POST",token:ownerToken,body:{role:"guest"},
  })).response.status,200);
  assert.equal((await jsonRequest(port,"/api/admin/users/1/role",{
    method:"POST",token:ownerToken,body:{role:"user"},
  })).response.status,200);
  assert.equal((await jsonRequest(port,"/api/admin/users/2",{method:"DELETE",token:ownerToken})).response.status,400);
  assert.equal((await jsonRequest(port,"/api/topups",{token:userToken})).response.status,404);
  assert.equal((await jsonRequest(port,"/api/gifts/redeem",{method:"POST",token:userToken,body:{code:"OLD"}})).response.status,404);
  assert.equal((await jsonRequest(port,"/api/chat",{
    method:"POST",token:guest.data.token,body:{prompt:"Over monthly quota"},
  })).response.status,429);

  const quotaUser = await jsonRequest(port,"/api/auth/register",{
    method:"POST",body:{name:"Quota User",email:"quota@example.com",password:"Password123!"},
  });
  const concurrentResponses = await Promise.all(Array.from({length:12},(_,index) =>
    jsonRequest(port,"/api/chat",{
      method:"POST",token:quotaUser.data.token,body:{prompt:`Question ${index + 1}`},
    })
  ));
  assert.equal(concurrentResponses.filter(({response})=>response.status===200).length,3);
  assert.equal(concurrentResponses.filter(({response})=>response.status===429).length,9);
  usage = await jsonRequest(port,"/api/usage",{token:quotaUser.data.token});
  assert.equal(usage.data.remainingToday,0);
  assert.equal(usage.data.monthlyUsed,3);

  assert.equal((await jsonRequest(port,"/api/admin/audit",{token:ownerToken})).response.status,200);
  const verifyDb = new DatabaseSync(databasePath);
  const tableNames = verifyDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(({name})=>name);
  assert.ok(tableNames.includes("monthly_usage"));
  assert.ok(tableNames.includes("system_settings"));
  assert.ok(tableNames.includes("error_logs"));
  assert.equal(verifyDb.prepare("SELECT code FROM gift_codes WHERE id=1").get().code,"LEGACY-KEEP");
  assert.equal(verifyDb.prepare("SELECT reference FROM topup_requests WHERE id=1").get().reference,"legacy-ref");
  const legacyAccount = verifyDb.prepare("SELECT plan,points FROM users WHERE email='legacy@example.com'").get();
  assert.equal(legacyAccount.plan,"pro");
  assert.equal(legacyAccount.points,123);
  verifyDb.close();
});

test("fresh database contains only free quota/account features", async (t) => {
  const port = 18789;
  const databasePath = path.join(os.tmpdir(),`kairoforge-fresh-${process.pid}-${Date.now()}.sqlite`);
  const server = spawn(process.execPath,[path.join(root,"server/index.js")],{
    cwd:root,
    env:{
      ...process.env,
      NODE_OPTIONS:"",
      PORT:String(port),
      DATABASE_PATH:databasePath,
      JWT_SECRET:"test-secret-at-least-32-characters-long",
      OWNER_EMAIL:"",
      OWNER_PASSWORD:"",
      GEMINI_API_KEY:"",
      OPENAI_API_KEY:"",
    },
    stdio:["ignore","ignore","pipe"],
  });
  t.after(async () => {
    if (server.exitCode === null) {
      const exited = new Promise((resolve) => server.once("exit",resolve));
      server.kill("SIGTERM");
      await exited;
    }
    for (const suffix of ["","-shm","-wal"]) rmSync(`${databasePath}${suffix}`,{force:true});
  });
  await waitForServer(server,endpoint(port,"/api/health"));
  const db = new DatabaseSync(databasePath);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(({name})=>name);
  const userColumns = db.prepare("PRAGMA table_info(users)").all().map(({name})=>name);
  assert.ok(tables.includes("monthly_usage"));
  assert.ok(tables.includes("error_logs"));
  assert.equal(tables.includes("gift_codes"),false);
  assert.equal(tables.includes("topup_requests"),false);
  assert.equal(userColumns.includes("points"),false);
  assert.equal(userColumns.includes("plan"),false);
  db.close();
  const guest = await jsonRequest(port,"/api/auth/guest",{method:"POST",body:{}});
  const unavailable = await jsonRequest(port,"/api/chat",{
    method:"POST",token:guest.data.token,body:{prompt:"Do not fake a response"},
  });
  assert.equal(unavailable.response.status,503);
  assert.match(unavailable.data.error,/No text provider is configured/);
  assert.equal((await jsonRequest(port,"/api/usage",{token:guest.data.token})).data.remainingToday,5);
});

test("production server refuses unsafe security defaults", async () => {
  const result = spawn(process.execPath,[path.join(root,"server/index.js")],{
    cwd:root,
    env:{
      ...process.env,
      NODE_ENV:"production",
      JWT_SECRET:"",
      APP_ORIGIN:"",
      DATABASE_PATH:path.join(os.tmpdir(),`kairoforge-prod-test-${process.pid}.sqlite`),
    },
    stdio:["ignore","ignore","pipe"],
  });
  const exitCode = await new Promise((resolve) => result.once("exit",resolve));
  assert.equal(exitCode,1);
});

test("Railway defaults: public domain origin, volume database, request errors, video unavailable, port conflict", async (t) => {
  const port = 18789;
  const volume = mkdtempSync(path.join(os.tmpdir(),"kairoforge-volume-"));
  const env = {
    ...process.env,
    NODE_ENV:"production",
    PORT:String(port),
    JWT_SECRET:"test-secret-at-least-32-characters-long",
    APP_ORIGIN:"",
    DATABASE_PATH:"",
    RAILWAY_PUBLIC_DOMAIN:"app.example.test",
    RAILWAY_VOLUME_MOUNT_PATH:volume,
    OPENAI_API_KEY:"test-openai-key",
    OPENAI_VIDEO_API_BASE:"",
  };
  const start = () => spawn(process.execPath,[path.join(root,"server/index.js")],{cwd:root,env,stdio:"ignore"});
  const server = start();
  t.after(async () => {
    if (server.exitCode === null) {
      const exited = new Promise((resolve) => server.once("exit",resolve));
      server.kill("SIGTERM");
      await exited;
    }
    rmSync(volume,{recursive:true,force:true});
  });
  await waitForServer(server,endpoint(port,"/api/health"));
  assert.ok(existsSync(path.join(volume,"kairoforge.sqlite")));

  const allowed = await fetch(endpoint(port,"/api/health"),{headers:{Origin:"https://app.example.test"}});
  assert.equal(allowed.headers.get("access-control-allow-origin"),"https://app.example.test");

  const raw = (body) => fetch(endpoint(port,"/api/auth/login"),{
    method:"POST",headers:{"Content-Type":"application/json"},body,
  });
  assert.equal((await raw("{not json")).status,400);
  assert.equal((await raw(JSON.stringify({email:"a".repeat(3_000_000)}))).status,413);
  assert.equal((await fetch(endpoint(port,"/api/auth/register"),{method:"POST"})).status,400);

  const guest = await jsonRequest(port,"/api/auth/guest",{method:"POST",body:{}});
  const video = await jsonRequest(port,"/api/video",{method:"POST",token:guest.data.token,body:{prompt:"x"}});
  assert.equal(video.response.status,503);
  assert.match(video.data.error,/retired/);

  const second = start();
  assert.equal(await new Promise((resolve) => second.once("exit",resolve)),1);
});
