// Phase 11 M0 browser e2e (fixture mode, throwaway profile; touches no server session): D-1, D-2, G-1, G-2, R-1 UI gate.
import { Browser, sleep } from "/Users/risshitmadhusudhan/.agylite/staging/upstream/taste/skills/taste-skill/scripts/lib/cdp.mjs";
const b = await Browser.launch({ width: 1440, height: 900 });
const p = await b.newPage({ width: 1440, height: 900 });
const res = []; const check = (n, ok, d = "") => res.push(`${ok ? "PASS" : "FAIL"} ${n} — ${String(d).slice(0, 240)}`);
const U = `http://127.0.0.1:5173/?fixtures=1&r=${Date.now()}`;
const ev = (s) => p.eval(s);
const T = () => ev(`+document.querySelector('.sim-tl').getAttribute('aria-valuenow')`);
const say = () => ev(`document.querySelector('.sim-say')?.textContent ?? ''`);

// ---- G-1 / G-2: previous event / previous stage, 10 real presses each ----
await p.goto(`${U}#/simulation`, { settleMs: 1500 });
for (let i = 0; i < 10; i++) { await ev(`document.querySelector('[data-key=sim-next-ev]').click();0`); await sleep(120); }
const fwd = await T();
const back = []; for (let i = 0; i < 10; i++) { const t0 = await T(); await ev(`document.querySelector('[data-key=sim-prev-ev]').click();0`); await sleep(120); back.push([t0, await T()]); }
check("G-1 Prev event: 10 presses after 10 Next event, every press moves time back", back.every(([a, z]) => z < a), JSON.stringify(back));
for (let i = 0; i < 3; i++) { await ev(`document.querySelector('[data-key=sim-prev-ev]').click();0`); await sleep(120); }
check("G-1 Prev event at the start: stays at t=0 with a message", (await T()) === 0 && (await say()).length > 0, `${await T()} "${await say()}"`);
for (let i = 0; i < 5; i++) { await ev(`document.querySelector('[data-key=sim-next-stage]').click();0`); await sleep(150); }
const sb = []; for (let i = 0; i < 6; i++) { const t0 = await T(); await ev(`document.querySelector('[data-key=sim-prev-stage]').click();0`); await sleep(150); sb.push([t0, await T()]); }
check("G-2 Prev stage: each press moves to an earlier stage start, reaching 0", sb.slice(0, 5).every(([a, z]) => z < a) && sb[5][1] === 0, JSON.stringify(sb));
await ev(`document.querySelector('[data-key=sim-prev-stage]').click();0`); await sleep(150);
check("G-2 Prev stage at the start: message shown", /No earlier attack stage/.test(await say()), await say());
await ev(`document.querySelector('[data-key=sim-next-ev]').focus();0`);
await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: ".", text: ".", code: "Period" }); await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: ".", code: "Period" }); await sleep(150);
const k1 = await T();
await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: ",", text: ",", code: "Comma" }); await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: ",", code: "Comma" }); await sleep(150);
check("G-1 keyboard: '.' next event then ',' previous event", k1 > 0 && (await T()) < k1, `${k1} → ${await T()}`);

// ---- D-2: export → clear → import → identical ----
for (let i = 0; i < 5; i++) await ev(`document.querySelector('[data-key=sim-next-step]').click();0`); await sleep(300);
await ev(`[...document.querySelectorAll('.jr-actions button')].find(b=>/Bookmark this moment/.test(b.textContent)).click();0`); await sleep(300);
await ev(`document.querySelector('[data-key=sim-workspace]').click();0`); await sleep(800);
await ev(`location.hash='#/dossiers';0`); await sleep(800);
await ev(`document.querySelector('[data-key^="dos-exec:"]').click();0`); await sleep(1500);
await ev(`document.querySelector('[data-key=dos-save]').click();0`); await sleep(800);
await ev(`location.hash='#/dossiers';0`); await sleep(800);
const before = await ev(`localStorage.getItem('nsr.dossiers.v1')`);
await ev(`window.__dl=null;const _c=URL.createObjectURL;URL.createObjectURL=(bl)=>{window.__blob=bl;return _c(bl)};HTMLAnchorElement.prototype.click=function(){window.__dl=this.download};document.querySelector('[data-key=dos-export]').click();0`); await sleep(400);
const exported = await ev(`window.__blob.text()`);
const name = await ev(`window.__dl`);
check("D-2 Export backup downloads a JSON file", /\.json$/.test(name) && JSON.parse(exported).kind === "cyberstage.dossiers", `${name} ${exported.length} bytes`);
await ev(`localStorage.removeItem('nsr.dossiers.v1');location.reload();0`); await sleep(1800);
check("D-2 after clearing: the list is empty", (await ev(`document.querySelectorAll('[data-key^="dos-open:"],[data-key^="dos-del:"]').length`)) === 0 && !(await ev(`localStorage.getItem('nsr.dossiers.v1')`)), "");
await ev(`(()=>{const f=new File([${JSON.stringify(exported)}],'backup.json',{type:'application/json'});const dt=new DataTransfer();dt.items.add(f);const i=document.querySelector('[data-key=dos-file]');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))})();0`); await sleep(800);
const after = await ev(`localStorage.getItem('nsr.dossiers.v1')`);
(await import("node:fs")).writeFileSync("dos_before.txt", before ?? ""); (await import("node:fs")).writeFileSync("dos_after.txt", after ?? "");
const { isDeepStrictEqual } = await import("node:util");
check("D-2 Import backup restores the stored dossiers: parsed store deep-equal to before (key order may differ)", isDeepStrictEqual(JSON.parse(before), JSON.parse(after)), `${before?.length} vs ${after?.length}; status "${await ev(`document.querySelector('[data-key=dos-say]').textContent`)}"`);
await ev(`(()=>{const f=new File(['{not json'],'x.json');const dt=new DataTransfer();dt.items.add(f);const i=document.querySelector('[data-key=dos-file]');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))})();0`); await sleep(600);
check("D-2 a corrupt file is refused and nothing changes", /Nothing was imported/.test(await ev(`document.querySelector('[data-key=dos-say]').textContent`)) && (await ev(`localStorage.getItem('nsr.dossiers.v1')`)) === after, await ev(`document.querySelector('[data-key=dos-say]').textContent`));
// ---- D-1: the instructions name controls that exist ----
await ev(`location.hash='#/settings';0`); await sleep(800);
const st = await ev(`document.querySelector('main').innerText`);
check("D-1 Settings points at Export backup / Import backup on the Dossiers page", /Export backup and Import backup on the Dossiers page/.test(st), "");

// ---- R-1 UI: declaration gate + refused state ----
await p.goto(`${U}#/replay/Fx7Tq2Lm.session-ready_________`, { settleMs: 2000 });
await ev(`(()=>{window.__req=[];const _f=window.fetch;window.fetch=(u,o)=>{window.__req.push(String(u)+' '+(o?.body??''));return _f(u,o)}})();0`);
await ev(`document.querySelector('[data-key=predict]').click();0`); await sleep(600);
const n0 = await ev(`window.__req.filter(x=>/predictions|timelines/.test(x)).length`);
check("R-1 Predict without the declaration: nothing sent, message shown", n0 === 0 && /nothing was sent/.test(await ev(`document.querySelector('.decl-say').textContent`)), `${n0} requests`);
await ev(`document.querySelector('[data-key=run]').click();0`); await sleep(600);
check("R-1 Run timeline without the declaration: nothing sent", (await ev(`window.__req.filter(x=>/predictions|timelines/.test(x)).length`)) === 0, "");
await ev(`document.querySelector('[data-key=declare]').click();document.querySelector('[data-key=predict]').click();0`); await sleep(1500);
const sent = await ev(`window.__req.filter(x=>/predictions/.test(x))`);
// fixture mode: the request body selects the fixture by its key; 79802ffd is recorded under {"tau":…,"precondition":{"attack_step_in_progress":true,…}}
const idx = JSON.parse((await import("node:fs")).readFileSync("/Users/risshitmadhusudhan/Desktop/Cyberattack-NextStage/app/test/fixtures/index.json", "utf8"));
const keyOf = (f) => Object.entries(idx).find(([, v]) => sent[0]?.includes(v.file))?.[0] ?? "";
check("R-1 with the declaration: one request, answered by the fixture recorded with the precondition", sent.length === 1 && /"attack_step_in_progress":true/.test(keyOf()), keyOf());
await p.goto(`${U}&state=insufficient_history#/replay/Fx7Tq2Lm.session-ready_________`, { settleMs: 2000 });
await ev(`document.querySelector('[data-key=declare]').click();document.querySelector('[data-key=predict]').click();0`); await sleep(1500);
const main = await ev(`document.querySelector('main').innerText`); (await import("node:fs")).writeFileSync("refused_main.txt", main);
check("R-1 insufficient history: the screen says Refused and shows no prediction", /Next action\s*Refused/.test(main) && /The model was not asked/.test(main) && !/\d+(\.\d+)?\s*%/.test(main.split("Next action · vote share")[1] ?? ""), main.match(/Refused[^\n]*\n?[^\n]*/)?.[0]);
check("no uncaught exceptions", p.consoleErrors.length === 0, p.consoleErrors.join(" | "));
console.log(res.join("\n")); await b.close();
