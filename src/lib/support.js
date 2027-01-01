// User support is WhatsApp only.
import { tr } from "./core.js";
import { icon } from "./icons.js";

export const SUPPORT_URL = "https://wa.me/9647708082124";
export const supportLink = (className = "button") =>
  `<a class="${className} support" href="${SUPPORT_URL}" target="_blank" rel="noopener noreferrer">${icon("whatsapp")}${tr("WhatsApp support","الدعم عبر واتساب")}</a>`;
