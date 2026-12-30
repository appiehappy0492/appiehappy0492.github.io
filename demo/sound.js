// The sound of the browser version. The engine's own web sound decodes whole songs on the main thread and stayed silent;
// here the browser decodes, away from the game, and the songs come one by one when they are needed. src: tools/web/snd.gd talks to window.PSnd.
(function () {
	const AC = window.AudioContext || window.webkitAudioContext; const S = window.PSnd = { log: 0 }; const none = () => {};
	const db = (x) => Math.pow(10, x / 20); const MUSIC = 0.36; const EDGE = 0.1; // every song carries 0.1 s of its own end in front and of its beginning behind: the loop is exact whatever a decoder adds
	const API = ['play', 'music', 'jingle', 'jingleEnd', 'charge', 'chargeTo', 'chargeStop', 'vols', 'away', 'rate', 'duck', 'fetch'];
	let c; try { c = new AC({ latencyHint: 'interactive' }); } catch (e) { for (const k of API) { S[k] = none; } S.setup = none; return; }
	S.ctx = c; const G = (v, to) => { const g = c.createGain(); g.gain.value = v; if (to) { g.connect(to); } return g; };
	const master = G(1, c.destination); const post = G(0.84, master); const lim = c.createDynamicsCompressor(); lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12; lim.connect(post); // 0.84: takes back what a browser adds behind its limiter
	const mix = G(db(4), lim); const bM = G(1, mix); const bS = G(1, mix); const duck = G(1, bM);
	const get = (u) => fetch(u).then((r) => { if (!r.ok) { throw new Error(u + ' ' + r.status); } return r.arrayBuffer(); });
	const dec = (b) => new Promise((ok, no) => { const p = c.decodeAudioData(b, ok, no); if (p && p.catch) { p.catch(no); } });
	// a browser is silent until the first touch, click or key
	let hidden = false; const wake = () => { if (!hidden && c.state !== 'running') { c.resume().catch(none); } };
	for (const e of ['pointerdown', 'pointerup', 'touchend', 'mousedown', 'click', 'keydown']) { window.addEventListener(e, wake, { capture: true, passive: true }); }
	document.addEventListener('visibilitychange', () => { hidden = document.hidden; if (hidden) { c.suspend().catch(none); } else { wake(); } });
	// effects: one file with all of them, asked for while the game itself still loads
	const fx = {}; let gain = {};
	get('audio/effects.bin').then((b) => { const n = new DataView(b).getUint32(0, true); const L = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))); for (const [id, a, len] of L) { dec(b.slice(4 + n + a, 4 + n + a + len)).then((q) => { fx[id] = q; }, none); } }).catch((e) => console.warn(e));
	S.setup = (g) => { gain = JSON.parse(g); };
	S.play = (id, pitch, vol) => { const b = fx[id]; if (!b || c.state !== 'running') { return; } const s = c.createBufferSource(); s.buffer = b; s.playbackRate.value = pitch; s.connect(G(db(vol + (gain[id] || 0)), bS)); s.start(); S.log += 1; };
	// songs: the last four stay in memory
	const songs = new Map(); const song = (id) => { let p = songs.get(id); if (p) { songs.delete(id); } else { p = get('audio/' + id + '.mp3').then(dec); p.catch((e) => { songs.delete(id); console.warn(e); }); } songs.set(id, p); if (songs.size > 4) { songs.delete(songs.keys().next().value); } return p; };
	S.fetch = (id) => { song(id).catch(none); };
	let cur = null; let want = ''; let rate = 1; let nr = 0;
	const fade = (g, to, sec) => { const t = c.currentTime; g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(to, t + sec); };
	const drop = (q, sec) => { if (q) { fade(q.g, 0, sec); try { q.s.stop(c.currentTime + sec + 0.05); } catch (e) { /* had not begun */ } } };
	S.music = (id) => {
		if (id === want) { return; } want = id; const me = ++nr; drop(cur, 0.26); cur = null; rate = 1; if (!id) { return; }
		song(id).then((b) => { if (me !== nr) { return; } const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.loopStart = EDGE; s.loopEnd = b.duration > S.len[id] + EDGE ? EDGE + S.len[id] : b.duration; s.playbackRate.value = rate; const g = G(0.1, duck); s.connect(g); s.start(0, 2 * EDGE); fade(g, MUSIC, 0.2); cur = { s, g }; }, none);
	};
	S.rate = (r) => { rate = r; if (cur) { cur.s.playbackRate.value = r; } };
	S.duck = (sec) => { const t = c.currentTime; const g = duck.gain; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0.35, t + 0.16); g.setValueAtTime(0.35, t + sec); g.linearRampToValueAtTime(1, t + sec + 0.93); };
	let jing = null; S.jingle = () => { S.music(''); if (c.state !== 'running') { return; } const at = performance.now(); const me = nr; song('jingle').then((b) => { if (me !== nr || performance.now() - at > 250) { return; } const s = c.createBufferSource(); s.buffer = b; const g = G(MUSIC * 1.5, bM); s.connect(g); s.start(); jing = { s, g }; }, none); }; // too late for the falling letters: then not at all
	S.jingleEnd = () => { drop(jing, 0.5); jing = null; };
	// the tone while you hold: two soft waves that rise
	const n = Math.round(c.sampleRate / 10); const tone = c.createBuffer(1, n, c.sampleRate); const d = tone.getChannelData(0); for (let i = 0; i < n; i++) { const x = 2 * Math.PI * i / n; d[i] = (Math.sin(x * 11) + 0.35 * Math.sin(x * 22) + 0.3 * Math.sin(x * 44)) * 0.2136; }
	let ch = null; S.charge = () => { S.chargeStop(); if (c.state !== 'running') { return; } const s = c.createBufferSource(); s.buffer = tone; s.loop = true; s.playbackRate.value = 0.7; const g = G(0, bS); s.connect(g); s.start(); g.gain.setTargetAtTime(db(-20), c.currentTime, 0.02); ch = { s, g }; };
	S.chargeTo = (p, v) => { if (ch) { ch.s.playbackRate.setTargetAtTime(p, c.currentTime, 0.012); ch.g.gain.setTargetAtTime(db(v), c.currentTime, 0.015); } };
	S.chargeStop = () => { drop(ch, 0.07); ch = null; };
	S.vols = (m, s) => { bM.gain.value = m; bS.gain.value = s; };
	S.away = (on) => { master.gain.value = on ? 0 : 1; };
	S.len = {"afterglow": 60.0, "boss_hole": 48.00002, "boss_magnetar": 78.68721, "boss_nebula": 45.71279, "boss_quasar": 54.84426, "boss_twin": 44.44444, "boss_ufo": 38.91891, "boss_whitehole": 56.67692, "chip": 59.18136, "dream": 64.0, "drift": 60.0, "drive": 54.18014, "founders": 59.99488, "hyper": 51.2, "jingle": 5.2, "lightspeed": 64.0, "menu": 68.57143, "nebula": 45.17805, "pixel": 55.89082, "pulse": 61.09968, "zone_frostfall": 61.09093, "zone_inferno": 56.47057, "zone_void": 51.42732};
	S.fetch('jingle'); S.fetch('menu');
}());

// The painted skies and menu scenes. What the first screen needs is asked for at once, next to the game itself.
(function () {
	const got = new Map(); const ask = (n) => { let p = got.get(n); if (!p) { p = fetch('sky/' + n + '.webp').then((r) => { if (!r.ok) { throw new Error(n + ' ' + r.status); } return r.arrayBuffer(); }); got.set(n, p); p.catch(() => {}); } return p; };
	window.PPic = { ask: (n, cb) => { ask(n).then((b) => { got.delete(n); cb(n, b); }, (e) => { got.delete(n); console.warn(e); }); } };
	const o = window.innerWidth > window.innerHeight * 1.05 ? '_l' : '_p'; for (const n of ['s0_0', 'menu_galaxy', 'hero0']) { ask(n + o); }
}());
