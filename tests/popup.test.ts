// The extension popup, as Chrome first shows it to someone who is set up: at most 5 things to tap
// before the gear, one primary button, and nothing below 17px.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";

const html = readFileSync(new URL("../extension/popup.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../extension/popup.css", import.meta.url), "utf8");

test("popup: ≤5 interactive elements before the gear is opened, one primary action", () => {
  const { document } = parseHTML(html);
  // What render() does for someone set up, on an ordinary page: setup and settings hidden, main shown.
  document.getElementById("setup")!.setAttribute("hidden", "");
  document.getElementById("settings")!.setAttribute("hidden", "");
  document.getElementById("main")!.removeAttribute("hidden");
  document.getElementById("recent")!.removeAttribute("hidden");
  const shown = (el: Element) => { for (let e: Element | null = el; e; e = e.parentElement) if (e.hasAttribute("hidden")) return false; return true; };
  const controls = [...document.querySelectorAll("button, a[href], input, select, textarea, summary")].filter(shown);
  assert.deepEqual(controls.map((c) => c.id), ["toggle-settings", "capture", "save-page", "region", "all"]);
  assert.equal(controls.filter((c) => c.classList.contains("primary")).length, 1);
  assert.deepEqual(controls.slice(1).map((c) => c.textContent?.trim()), ["Save", "Page", "Region", "All"]);
  // Everything else waits behind the gear.
  for (const id of ["download-mode", "keys", "version", "connected"]) assert.ok(document.getElementById(id)?.closest("#settings"), `${id} is behind the gear`);
});

test("popup: body text ≥17px, buttons ≥48px tall, no caption paragraphs", () => {
  assert.match(css, /body \{[^}]*font: 500 17px/);
  assert.match(css, /\.btn \{[^}]*min-height: 48px/);
  for (const m of css.matchAll(/font-size: (\d+)px/g)) assert.ok(Number(m[1]) >= 17, `font-size ${m[1]}px`);
  const { document } = parseHTML(html);
  assert.equal(document.querySelectorAll(".hint, footer").length, 0);
});
