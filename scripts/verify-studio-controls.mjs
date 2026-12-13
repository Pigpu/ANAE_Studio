// Run with a local Studio URL and an isolated Chrome profile.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { launchChrome, openPage, evaluate, waitFor, clickSelector, drag, press, sleep } from "./browser-verify.mjs";

const url = new URL(process.argv[2] ?? "http://127.0.0.1:25280/");
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
const browser = await launchChrome();
try {
  const { cdp } = await openPage(browser, { width: 1366, height: 768 });
  const run = expression => evaluate(cdp, expression);
  const tap = selector => clickSelector(cdp, selector);
  const until = expression => waitFor(cdp, expression, { timeout: 12000 });
  await cdp.send("Network.enable");
  await cdp.send("Network.setBlockedURLs", { urls: ["*fonts.googleapis.com*"] });
  await cdp.send("Page.navigate", { url: url.href });
  await until("window.__migrationState?.nodeCount > 0 && !!document.querySelector('#duration')");
  await run("window.$=s=>document.querySelector(s);window.au=$('#preview-player');window.ed=$('#script-editor');true");
  await tap('[data-tab-id="events"]');
  await tap("#clear-events");
  await until("!$('.event-row')");
  await run("$('#duration').value=3;$('#duration').dispatchEvent(new Event('change'))");
  await tap("#loop");
  await tap("#preview");
  await until("au.loop && au.duration===3 && au.currentTime>0.05 && $('.event-row')!==null");
  await tap('[data-tab-id="monitor"]');
  const wave = () => run("$('.monitor-chart--wave canvas').toDataURL()");
  await until("!!$('.monitor-chart--wave canvas')");
  await sleep(360);
  const first = await wave();
  await sleep(85);
  assert.notEqual(await wave(), first, "waveform must track playback");
  await tap("#preview");
  await until("au.paused && !__migrationState.playing");
  await sleep(150);
  const idle = await wave();
  assert.notEqual(idle, first);
  await sleep(120);
  assert.equal(await wave(), idle, "paused waveform should stay flat");
  const rect = await run("$('#seek .liquid-slider').getBoundingClientRect().toJSON()");
  const point = ratio => ({ x: rect.left + ratio * rect.width, y: rect.top + rect.height / 2 });
  await drag(cdp, point(.12), point(.7));
  await until("Math.abs(au.currentTime-2.1)<0.02");
  await tap("#preview");
  await until("!au.paused && au.currentTime>2.11");
  await tap("#stop");
  await until("au.paused && Number($('.transport-strip output').textContent)===0");
  console.log("PASS transport and event log");
  await tap("[data-tab-id=script]");
  await until("ed.value.includes('frequency=220')");
  await until("!!$('.script-tools [role=toolbar] #apply-script')");
  assert.ok(await run("(()=>{const box=$('.code-editor-card').getBoundingClientRect(), tools=$('.script-tools').getBoundingClientRect();return tools.top>=box.top && tools.top-box.top<20 && tools.right<=box.right && box.right-tools.right<24})()"));
  await until("getComputedStyle($('.agent-capsule-wrap')).display === 'none'");
  assert.ok(await run(`(() => {
    const lens = id => $(id).closest('[data-glass-host]');
    const left = lens('#reload-script'), right = lens('#apply-script');
    return left === lens('#auto-script') && left !== right &&
      right.getBoundingClientRect().left > left.getBoundingClientRect().right;
  })()`), "apply has a separate glass lens");
  for (const id of ["auto-script", "reload-script", "apply-script"]) {
    const rect = await run("$('#" + id + "').getBoundingClientRect().toJSON()");
    const iconX = () => run("$('#" + id + " svg').getBoundingClientRect().x");
    const before = await iconX();
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.left + 10, y: rect.top + 12 });
    await until("$('#" + id + " span[aria-hidden=false]')?.offsetWidth > 20");
    await sleep(360);
    const shift = Math.abs((await iconX()) - before);
    console.log(id, "icon shift", shift.toFixed(2), "px");
    assert.ok(shift < 2, "hovered icon moved");
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 100, y: 100 });
    await until("$('#" + id + "').offsetWidth <= 32");
  }
  const change = value => run("ed.value=ed.value.replace(/frequency=\\d+/, 'frequency=" + value + "');ed.dispatchEvent(new Event('input'))");
  const frequency = value => until("(async()=> (await __migrationClient.graph(__migrationState.sessionId)).graph.nodes[0].parameters.frequency===" + value + ")()");
  await change(555);
  await tap("#apply-script");
  await frequency(555);
  await until("__migrationState.undoDepth===1 && !__migrationState.busy");
  await tap("[data-tab-id=draw]");
  await until("!$('.agent-capsule-wrap').inert && !document.querySelector('.chat-rise-enter-active')");
  assert.ok(await run("(()=>{ const a=$('.agent-dock-stack').getBoundingClientRect(), b=$('.transport-strip').getBoundingClientRect();return !a.width || (Math.abs(a.left-b.left)<1 && Math.abs(a.right-b.right)<1) })()"));
  await press(cdp, "z", { modifiers: 2 });
  await frequency(220);
  await tap("[data-tab-id=script]");
  await until("ed.value.includes('frequency=220')");
  await tap("#auto-script");
  await change(333);
  await frequency(333);
  await until("!ed.readOnly && !__migrationState.busy");
  await run("ed.value+='???';ed.dispatchEvent(new Event('input'))");
  await until("$('.script-tools').innerText.includes('syntax error')");
  assert.ok(await run("ed.value.endsWith('???') && __migrationState.undoDepth===1"));
  await frequency(333);
  console.log("PASS script apply, undo, auto-apply and invalid draft");
} finally {
  browser.child.kill();
  await sleep(300);
  await rm(browser.profile, { recursive: true, force: true, maxRetries: 3 });
}
