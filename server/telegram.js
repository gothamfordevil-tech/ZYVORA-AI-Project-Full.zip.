// Internal administration bot. Only the owner and permitted developers get answers; everyone else is ignored.
export function createTelegramBot({token,ownerChatId,actions,fetchImpl = (...args) => fetch(...args)}) {
  let offset = 0, running = false, lastAlert = 0;
  const ownerId = String(ownerChatId || "").trim();

  // The URL carries the bot token, so it must never reach a log or an error message.
  async function call(method,body,timeout = 15_000) {
    try {
      const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`,{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(timeout),
      });
      const data = await response.json();
      if (!data.ok) console.warn(`Telegram ${method} refused (${data.error_code || response.status})`);
      return data.ok ? data.result : null;
    } catch {
      console.warn(`Telegram ${method} failed`);
      return null;
    }
  }

  const send = (chatId,text) => call("sendMessage",{chat_id:chatId,text:text.slice(0,4000)});

  // null means the sender is not allowed at all.
  function permissionsFor(id) {
    if (ownerId && id === ownerId) return "owner";
    return actions.developerPermissions(id);
  }
  const may = (permissions,needed) => permissions === "owner" || (needed !== "owner" && permissions.includes(needed));

  const commands = {
    status:["status","Server and database state",() => actions.status()],
    services:["status","AI services",() => actions.services()],
    errors:["errors","Latest errors",() => actions.errors()],
    deploy:["status","Running deployment",() => actions.deployment()],
    stats:["stats","Users and usage",() => actions.stats()],
    backup:["owner","Create a database backup",() => actions.backup()],
    features:["owner","Feature switches",() => actions.features()],
    enable:["owner","Turn a feature on: /enable image",(name) => actions.setFeature(name,true)],
    disable:["owner","Turn a feature off: /disable image",(name) => actions.setFeature(name,false)],
  };

  async function handle(update) {
    const message = update.message;
    if (!message?.text || message.chat?.type !== "private") return;
    const chatId = String(message.chat.id);
    const permissions = permissionsFor(String(message.from?.id));
    if (!permissions) return;
    const [first,argument = ""] = message.text.trim().split(/\s+/);
    const name = first.replace(/^\//,"").split("@")[0].toLowerCase();
    const command = Object.hasOwn(commands,name) ? commands[name] : null;
    if (!command) {
      const list = Object.entries(commands).filter(([,[needed]]) => may(permissions,needed)).map(([key,[,help]]) => `/${key} - ${help}`);
      return send(chatId,`ZYVORA AI admin bot\n\n${list.join("\n")}`);
    }
    if (!may(permissions,command[0])) return send(chatId,"You do not have permission for this command.");
    try {
      await send(chatId,await command[2](argument));
    } catch {
      await send(chatId,"The command failed. See the error log in the app.");
    }
  }

  async function poll() {
    while (running) {
      const updates = await call("getUpdates",{offset,timeout:30,allowed_updates:["message"]},40_000);
      if (!updates) { await new Promise((resolve) => setTimeout(resolve,5000).unref()); continue; }
      for (const update of updates) {
        offset = update.update_id + 1;
        await handle(update);
      }
    }
  }

  // At most one alert every ten minutes unless forced, so a failing provider cannot flood the chat.
  async function alert(text,{force = false} = {}) {
    if (!force && Date.now() - lastAlert < 10 * 60 * 1000) return;
    lastAlert = Date.now();
    const recipients = new Set([ownerId,...actions.alertRecipients()].filter(Boolean));
    for (const id of recipients) if (await send(id,text)) console.log("Telegram alert delivered");
  }

  return {
    handle,alert,
    start() { running = true; poll(); },
    stop() { running = false; },
  };
}
