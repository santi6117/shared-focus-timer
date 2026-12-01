// Local-time lighting for the koi pond.
import { pondAt } from "./lib/pond.js";

const pinned = Number.parseFloat(new URLSearchParams(window.location.search).get("sky"));

function hourNow() {
  if (Number.isFinite(pinned)) return pinned;
  const d = new Date();
  return d.getHours() + d.getMinutes() / 60;
}

export function init() {
  update();
  setInterval(update, 60000);
}

function update() {
  updatePond();
}

function updatePond() {
  const el = document.querySelector(".wp-koi");
  if (!el) return;
  const p = pondAt(hourNow());
  const set = (k, v) => el.style.setProperty(k, v);
  set("--pond-light", p.light);
  set("--sun-color", p.sun.color);
  set("--sun-x", p.sun.x + "vw");
  set("--sun-y", p.sun.y + "vh");
  set("--sun-on", p.sun.visible ? "1" : "0");
  set("--moon-x", p.moon.x + "vw");
  set("--moon-y", p.moon.y + "vh");
  set("--moon-on", p.moon.visible ? "1" : "0");
}
