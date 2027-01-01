// A small, safe Markdown renderer: everything is escaped first, then a few marks become elements.
import { esc } from "./core.js";

const inline = (text) => text
  .split(/(`[^`\n]+`)/)
  .map((part) => part.startsWith("`") && part.endsWith("`") && part.length > 2 ? `<code dir="ltr">${part.slice(1,-1)}</code>`
    : part.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>")
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'))
  .join("");

export function markdown(source) {
  const output = [];
  String(source).split(/^```[\w+-]*[ \t]*$/m).forEach((chunk,index) => {
    if (index % 2) return output.push(`<pre dir="ltr"><code>${esc(chunk.replace(/^\n|\n$/g,""))}</code></pre>`);
    let list = "";
    const close = () => { if (list) output.push(`</${list}>`); list = ""; };
    for (const line of esc(chunk.replace(/^\n+|\n+$/g,"")).split("\n")) {
      const heading = line.match(/^#{1,6}\s+(.*)/);
      const bullet = line.match(/^\s*[-*]\s+(.*)/);
      const number = line.match(/^\s*(\d+)[.)]\s+(.*)/);
      if (bullet || number) {
        const tag = bullet ? "ul" : "ol";
        if (list !== tag) { close(); output.push(tag === "ol" ? `<ol start="${number[1]}">` : "<ul>"); list = tag; }
        output.push(`<li>${inline(bullet ? bullet[1] : number[2])}</li>`);
        continue;
      }
      close();
      if (heading) output.push(`<h4>${inline(heading[1])}</h4>`);
      else output.push(line.trim() ? `<p>${inline(line)}</p>` : "");
    }
    close();
  });
  return output.join("");
}

// The words alone, for copying aloud.
export const plainText = (source) => String(source)
  .replace(/```[\s\S]*?```/g," ")
  .replace(/\[([^\]\n]+)\]\([^)]*\)/g,"$1")
  .replace(/[*_`#>]+/g,"")
  .trim();
