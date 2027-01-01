import fs from "node:fs";
import path from "node:path";

const NAME = /^kairoforge-[a-z]+-[0-9TZ-]+\.sqlite$/;
const KEEP = 7;

export function backupTools(databasePath) {
  const directory = path.join(path.dirname(databasePath),"backups");
  const list = () => fs.existsSync(directory)
    ? fs.readdirSync(directory).filter((name) => NAME.test(name)).map((name) => {
      const stat = fs.statSync(path.join(directory,name));
      return {name,size:stat.size,createdAt:stat.mtime.toISOString()};
    }).sort((a,b) => b.createdAt.localeCompare(a.createdAt))
    : [];
  return {
    list,
    // VACUUM INTO writes a consistent copy while the database stays in use.
    create(db,kind = "manual") {
      fs.mkdirSync(directory,{recursive:true});
      const name = `kairoforge-${kind}-${new Date().toISOString().replace(/[:.]/g,"-")}.sqlite`;
      db.prepare("VACUUM INTO ?").run(path.join(directory,name));
      // Manual and daily copies rotate separately; pre-migration copies are kept.
      if (kind === "manual" || kind === "auto") {
        list().filter((item) => item.name.startsWith(`kairoforge-${kind}-`)).slice(KEEP)
          .forEach((item) => fs.rmSync(path.join(directory,item.name),{force:true}));
      }
      return name;
    },
    file(name) {
      return NAME.test(name) && list().some((item) => item.name === name) ? path.join(directory,name) : null;
    },
  };
}
