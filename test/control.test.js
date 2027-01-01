import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import os from "node:os";
import path from "node:path";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {fileURLToPath} from "node:url";
import {createTelegramBot} from "../server/telegram.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");

test("owner settings, feature switches, developers, voice routes",async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(),"kf-control-"));
  const databasePath = path.join(directory,"db.sqlite");
  const server = spawn(process.execPath,[path.join(root,"server/index.js")],{
    cwd:root,stdio:"ignore",
    env:{...process.env,NODE_OPTIONS:`--import=${path.join(root,"test-support/mock-providers.js")}`,PORT:"18811",DATABASE_PATH:databasePath,
      JWT_SECRET:"test-secret-at-least-32-characters-long",OWNER_EMAIL:"owner@example.com",OWNER_PASSWORD:"OwnerPassword123!",
      GEMINI_API_KEY:"test-gemini-key",OPENAI_API_KEY:"",RAILWAY_ENVIRONMENT_ID:"",TELEGRAM_BOT_TOKEN:""},
  });
  t.after(async () => {
    const exited = new Promise((resolve) => server.once("exit",resolve));
    server.kill("SIGTERM");
    await exited;
    rmSync(directory,{recursive:true,force:true});
  });
  const base = "http://127.0.0.1:18811";
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch {}
    await new Promise((resolve) => setTimeout(resolve,50));
  }
  const call = async (url,{method = "GET",token,body,form} = {}) => {
    const response = await fetch(base + url,{method,
      headers:{...(token ? {Authorization:`Bearer ${token}`} : {}),...(body ? {"Content-Type":"application/json"} : {})},
      body:form || (body && JSON.stringify(body))});
    const type = response.headers.get("content-type") || "";
    return {status:response.status,type,data:type.includes("json") ? await response.json() : Buffer.from(await response.arrayBuffer())};
  };
  const owner = (await call("/api/auth/login",{method:"POST",body:{email:"owner@example.com",password:"OwnerPassword123!"}})).data.token;
  const user = (await call("/api/auth/register",{method:"POST",body:{name:"Dev",email:"dev@example.com",password:"Password123!"}})).data;

  // Regular users reach no owner or developer data.
  assert.equal((await call("/api/admin/control",{token:user.token})).status,403);
  assert.equal((await call("/api/admin/config",{method:"PUT",token:user.token,body:{GEMINI_API_KEY:"x".repeat(20)}})).status,403);
  assert.equal((await call("/api/developer",{token:user.token})).status,403);

  // A key saved in the app is encrypted in the database and never sent back.
  const secret = "AIza-test-secret-key-value-123456";
  const saved = await call("/api/admin/config",{method:"PUT",token:owner,body:{GEMINI_API_KEY:secret}});
  assert.equal(saved.status,200);
  assert.ok(!JSON.stringify(saved.data).includes(secret));
  const control = await call("/api/admin/control",{token:owner});
  assert.ok(!JSON.stringify(control.data).includes(secret));
  assert.equal(control.data.secrets[0].source,"app");
  const reader = new DatabaseSync(databasePath);
  assert.ok(!reader.prepare("SELECT value FROM system_settings WHERE key='config:GEMINI_API_KEY'").get().value.includes(secret));
  reader.close();

  // Feature switches are enforced by the server.
  await call("/api/admin/features",{method:"PUT",token:owner,body:{chat:false}});
  assert.equal((await call("/api/chat",{method:"POST",token:user.token,body:{prompt:"hi"}})).status,403);
  await call("/api/admin/features",{method:"PUT",token:owner,body:{chat:true}});
  assert.equal((await call("/api/chat",{method:"POST",token:user.token,body:{prompt:"hi"}})).status,200);

  // Voice: transcription and speech.
  const form = new FormData();
  form.append("audio",new Blob(["RIFF0000WAVE"],{type:"audio/wav"}),"speech.wav");
  assert.equal((await call("/api/transcribe",{method:"POST",token:user.token,form})).data.text,"Mock Gemini analysis result");
  const speech = await call("/api/speech",{method:"POST",token:user.token,body:{text:"hello"}});
  assert.equal(speech.status,200);
  assert.equal(speech.data.subarray(0,4).toString(),"RIFF");

  // Paid Gemini images stay off until the owner turns them on.
  assert.equal((await call("/api/image",{method:"POST",token:owner,body:{prompt:"a cat"}})).status,503);
  await call("/api/admin/features",{method:"PUT",token:owner,body:{geminiImage:true}});
  assert.match((await call("/api/image",{method:"POST",token:owner,body:{prompt:"a cat"}})).data.imageUrl,/^data:image\/png/);

  // Developers see only what the owner granted, and lose it with the role.
  assert.equal((await call(`/api/admin/users/${user.user.id}/role`,{method:"POST",token:owner,body:{role:"developer"}})).status,200);
  const developer = (await call("/api/auth/login",{method:"POST",body:{email:"dev@example.com",password:"Password123!"}})).data.token;
  assert.equal((await call("/api/developer",{token:developer})).data.status,null);
  await call(`/api/admin/developers/${user.user.id}`,{method:"PUT",token:owner,body:{permissions:["status","owner"],telegramId:"555"}});
  const view = (await call("/api/developer",{token:developer})).data;
  assert.deepEqual(view.permissions,["status"]);
  assert.equal(view.errors,null);
  assert.ok(view.status);
  assert.equal((await call("/api/admin/control",{token:developer})).status,403);
  assert.ok(!readFileSync(path.join(root,"server/control.js"),"utf8").includes("test-gemini-key"));
});

test("Telegram bot answers only the owner and permitted developers",async () => {
  const sent = [];
  let changed = 0;
  const bot = createTelegramBot({
    token:"123:test",ownerChatId:"1",
    fetchImpl:async (_url,options) => { sent.push(JSON.parse(options.body)); return Response.json({ok:true,result:{}}); },
    actions:{developerPermissions:(id) => id === "2" ? ["status"] : null,alertRecipients:() => [],
      status:() => "online",setFeature:() => { changed++; return "done"; }},
  });
  const say = (id,text,type = "private") => bot.handle({message:{text,from:{id},chat:{id,type}}});
  await say(9,"/status");
  await say(1,"/status","group");
  assert.equal(sent.length,0);
  await say(2,"/status");
  assert.equal(sent.at(-1).text,"online");
  await say(2,"/disable chat");
  assert.match(sent.at(-1).text,/permission/);
  assert.equal(changed,0);
  await say(1,"/disable chat");
  assert.equal(changed,1);
});
