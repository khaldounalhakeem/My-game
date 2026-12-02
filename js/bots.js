'use strict';
/* ---------- chat, and bot players that join the game, talk and do what you ask ----------
   Bots are mobs of type 'bot' drawn like players. The device that added them runs them; friends see
   them as puppets like any other pet. Short commands ("follow me", "get wood") work at once; anything
   else is answered by Claude (the sample capability) when the viewer allows it, with simple
   replies when not. */

const BOT_NAMES = ['Max', 'Zoe', 'Leo', 'Mia', 'Sam', 'Ava', 'Ben', 'Ivy', 'Kai', 'Lily'];
const BOT_MAX = 10;
const botSkin = n => { let h = 7; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % SKINS.length; };

/* draw a bot as a player with a skin picked from its name */
Mob.prototype.dressBot = function (skin) {
  const old = this.mesh, m = buildPlayerModel(skin);
  this.mesh = m.group; this.parts = m.parts; this.mats = [];
  this.mesh.traverse(o => { if (o.isMesh) { o.material = Array.isArray(o.material) ? o.material.map(x => x.clone()) : o.material.clone(); this.mats.push(...[].concat(o.material)); } });
  this.mesh.position.copy(old.position); this.mesh.rotation.y = old.rotation.y;
  if (this.nameSprite) { old.remove(this.nameSprite); this.mesh.add(this.nameSprite); }
  const parent = old.parent;
  if (parent) { parent.remove(old); if (!this.removed) parent.add(this.mesh); }
};
{
  const setName0 = Mob.prototype.setName;
  Mob.prototype.setName = function (n) {
    if (this.type === 'bot' && cleanName(n) && cleanName(n) !== this.customName) this.dressBot(botSkin(cleanName(n)));
    return setName0.call(this, n);
  };
}

/* ---------- chat ---------- */
const Chat = {
  ring: [], log: [],
  /* you typed something */
  send(text) {
    text = String(text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
    if (!text) return;
    const me = Net.nick || 'You';
    this.show(me, text, false);
    this.share(text, 0);
    Bots.hear(text, { name: me, ent: G.player, peer: null });
  },
  /* a bot on this device said something */
  botSay(m, text) {
    text = String(text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 140);
    if (!text || m.dead || m.removed) return;
    this.show(m.customName, text, true);
    this.share(text, m.customName);
    m.talkT = 2.5;
  },
  share(text, who) {
    const now = Date.now();
    this.seq = Math.max((this.seq || 0) + 1, now);
    this.ring.push([this.seq, text, who || 0]);
    if (this.ring.length > 5) this.ring.shift();
  },
  /* what goes out with our presence: only the last few lines, and only for half a minute */
  outgoing() {
    const now = Date.now();
    this.ring = this.ring.filter(e => now - e[0] < 30000);
    return this.ring.length ? this.ring : null;
  },
  show(who, text, bot) {
    this.log.push({ who, text, bot, t: Date.now() });
    if (this.log.length > 30) this.log.shift();
    G.ui.chatLine(who, text, bot);
  },
  /* lines from a friend's presence */
  incoming(rp, list) {
    if (!Array.isArray(list)) return;
    const first = rp.ctSeq === undefined;
    for (const e of list) {
      if (!Array.isArray(e) || !Number.isFinite(e[0]) || typeof e[1] !== 'string') continue;
      if (rp.ctSeq !== undefined && e[0] <= rp.ctSeq) continue;
      rp.ctSeq = Math.max(rp.ctSeq || 0, e[0]);
      if (first && Date.now() - e[0] > 15000) continue;
      const text = e[1].replace(/[\u0000-\u001f]/g, ' ').slice(0, 140), bot = typeof e[2] === 'string' && e[2];
      const who = bot ? cleanName(e[2]) || 'Bot' : rp.name || 'Friend';
      this.show(who, text, !!bot);
      if (!bot) Bots.hear(text, { name: rp.name || 'Friend', ent: Net.proxies().find(p => p.remote === rp) || null, peer: rp.peer });
    }
  },
};

/* ---------- the bots ---------- */
const Bots = {
  sample: null, busy: false, lastAsk: 0, noClaude: false,
  storeKey() { return 'blockrealm-bots-' + (G.seed !== undefined ? G.seed : 'x') + '-' + (Net.nick || ''); },
  names() { try { const a = JSON.parse(localStorage.getItem(this.storeKey()) || '[]'); return Array.isArray(a) ? a.filter(n => typeof n === 'string').slice(0, BOT_MAX) : []; } catch (e) { return this.mem || []; } },
  setNames(a) { this.mem = a; try { localStorage.setItem(this.storeKey(), JSON.stringify(a)); } catch (e) { /* no storage */ } },
  mine() { return G.mobs.filter(m => m.type === 'bot' && !m.remoteCtl && !m.removed); },
  all() { return G.mobs.filter(m => m.type === 'bot' && !m.removed && !m.dead); },
  takenNames() {
    const s = new Set(this.all().map(m => m.customName));
    if (Net.peers) for (const rp of Net.peers.values()) if (rp.name) s.add(rp.name);
    s.add(Net.nick);
    return s;
  },
  add(count) {
    const have = this.names(), taken = this.takenNames(), out = [];
    for (const n of BOT_NAMES) { if (have.length + out.length >= Math.min(BOT_MAX, have.length + count)) break; if (!have.includes(n) && !taken.has(n)) out.push(n); }
    for (let i = 1; have.length + out.length < Math.min(BOT_MAX, have.length + count) && i < 99; i++) { const n = 'Bot' + i; if (!have.includes(n) && !taken.has(n)) out.push(n); }
    this.setNames(have.concat(out));
    this.respawnAt = 0;
    this.tick(0, true);
    return out;
  },
  removeAll() {
    for (const m of this.mine()) { G.particles.burst(m.pos.x, m.pos.y + 1, m.pos.z, [0xffffff, 0xdddddd], 12, 1.5); m.removeSilently(); }
    this.setNames([]);
  },
  spawn(name, near) {
    const P = near || G.player, a = Math.random() * Math.PI * 2;
    let x = P.pos.x + Math.cos(a) * 3, z = P.pos.z + Math.sin(a) * 3, y = G.world.surfaceY(Math.floor(x), Math.floor(z)) + 1;
    if (!Number.isFinite(y) || Math.abs(y - P.pos.y) > 6) { x = P.pos.x; z = P.pos.z; y = P.pos.y; }
    const m = spawnMob('bot', x, y + 0.05, z);
    m.tame = true; m.claimed = true;
    m.setName(name);
    m.bb = { mode: 'follow', lead: null, bag: {}, spot: a };
    G.particles.burst(x, y + 1, z, [0xffffff, 0x9ad0ff], 14, 1.5);
    return m;
  },
  /* keeps this device's bots in the world (back again a few seconds after one is lost) */
  tick(dt, now) {
    if (G.state !== 'play' || !G.world || !G.player || G.dim !== 'overworld') return;
    this.checkT = (this.checkT || 0) - dt;
    if (this.checkT > 0 && !now) return;
    this.checkT = 1;
    // Nabil asked for five bot friends in his world: they arrive once, by themselves
    if (!this.gaveFirst && G.seed === 1310457622 && /^nabil$/i.test(Net.nick || '') && Date.now() - (G.playSince || 0) > 6000) {
      this.gaveFirst = true;
      let done = false; try { done = !!localStorage.getItem('blockrealm-bots-first-' + G.seed); localStorage.setItem('blockrealm-bots-first-' + G.seed, '1'); } catch (e) { done = true; }
      if (!done && !this.names().length) {
        const got = this.add(5);
        G.ui.message(got.join(', ') + ' joined the game!', 'gold');
        G.ui.message('Press T (or the Chat button) to talk to them. Try "follow me", "get wood", "build a house", "fight zombies" or "dance"!', 'gold');
        setTimeout(() => { const b = this.mine(); b.forEach((m, i) => setTimeout(() => this.say(m, ['Hi Nabil!', 'Hey! What are we doing today?', 'Hello everyone!', 'Hi! I love this world!', 'Let\'s go on an adventure!'][i % 5]), i * 700)); }, 1200);
        return;
      }
    }
    const want = this.names(), have = this.mine();
    for (const m of have) if (!want.includes(m.customName)) m.removeSilently();
    const missing = want.filter(n => !have.some(m => m.customName === n && !m.dead));
    if (!missing.length) { this.lostAt = 0; return; }
    if (!now) { this.lostAt = this.lostAt || Date.now(); if (Date.now() - this.lostAt < 4000) return; }
    this.lostAt = 0;
    for (const n of missing) { const m = this.spawn(n); if (!now) this.say(m, ['I\'m back!', 'Back again!', 'Here I am!'][Math.random() * 3 | 0]); }
  },
  say(m, text) { Chat.botSay(m, text); },

  /* ---------- hearing chat ---------- */
  hear(text, from) {
    const bots = this.mine().filter(m => !m.dead);
    if (!bots.length) return;
    const low = ' ' + text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ';
    let who = bots.filter(m => low.includes(' ' + m.customName.toLowerCase() + ' '));
    const everyone = / (everyone|everybody|all of you|you all|guys|bots|team) /.test(low);
    const named = who.length > 0;
    if (!named) who = bots;
    const cmd = this.parse(low, from);
    if (cmd && (named || everyone || this.looksLikeOrder(low))) {
      let first = true;
      for (const m of who) { this.doCmd(m, cmd, from, first); first = false; }
      return;
    }
    this.chatter(text, from, named ? who : null);
  },
  looksLikeOrder(low) {
    const w = low.trim().split(' ');
    return w.length <= 7;
  },
  /* the simple commands, read from the words */
  parse(low, from) {
    const has = re => re.test(low);
    if (has(/ (stop|stay|wait|freeze|sit|halt|don t move|stand still) /)) return { c: 'stay' };
    if (has(/ (dance|party) /)) return { c: 'dance' };
    if (has(/ jump /)) return { c: 'jump' };
    if (has(/ (give|bring|hand) (me|us|it|them|everything|what)/) || has(/ give /)) return { c: 'give' };
    if (has(/ (what do you have|what did you get|inventory|your stuff|show me) /)) return { c: 'bag' };
    if (has(/ build /)) return { c: 'build', what: has(/ tower /) ? 'tower' : 'house' };
    const prey = this.findPrey(low, from);
    if (has(/ (attack|kill|fight|hit|punch|get rid of) /) && prey) return { c: 'attack', prey };
    if (has(/ (guard|protect|defend|keep me safe|save me|help me fight) /)) return { c: 'guard' };
    const res = this.findResource(low);
    if (res && has(/ (mine|get|collect|chop|dig|find|gather|bring|cut|farm) /)) return { c: 'mine', res, n: this.findNumber(low) };
    if (has(/ (follow|come|here|over here|with me|this way|let s go|lets go) /)) return { c: 'follow', lead: this.findPlayer(low, from) };
    if (has(/ (go away|leave|go explore|explore|wander|go play|free) /)) return { c: 'wander' };
    return null;
  },
  findNumber(low) {
    const m = low.match(/ (\d{1,3}) /);
    if (m) return Math.max(1, Math.min(64, +m[1]));
    const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, 'a lot': 32, lots: 32, stack: 64 };
    for (const k in words) if (low.includes(' ' + k + ' ')) return words[k];
    return 0;
  },
  /* someone to follow: "follow Omar", or whoever spoke */
  findPlayer(low, from) {
    for (const p of Net.proxies()) if (p.remote.name && low.includes(' ' + p.remote.name.toLowerCase() + ' ')) return { ent: p, peer: p.remote.peer, name: p.remote.name };
    if (Net.nick && low.includes(' ' + Net.nick.toLowerCase() + ' ')) return { ent: G.player, peer: null, name: Net.nick };
    return { ent: from.ent, peer: from.peer, name: from.name };
  },
  /* what to fight: a kind of mob, any monster, or a player */
  findPrey(low, from) {
    for (const p of Net.proxies()) if (p.remote.name && low.includes(' ' + p.remote.name.toLowerCase() + ' ')) return { player: p };
    if (Net.nick && from.peer && low.includes(' ' + Net.nick.toLowerCase() + ' ')) return { player: G.player };
    if (/ (attack|kill|fight|hit|punch) me /.test(low)) return { player: from.ent || G.player, me: true };
    for (const m of G.mobs) if (m.type === 'bot' && !m.dead && low.includes(' ' + m.customName.toLowerCase() + ' ') && /(attack|kill|fight|hit|punch) [a-z ]*/.test(low)) {
      const a = low.indexOf(' ' + m.customName.toLowerCase() + ' '), v = low.search(/ (attack|kill|fight|hit|punch) /);
      if (v >= 0 && a > v) return { mob: m };
    }
    let best = null;
    for (const t in MOB_TYPES) {
      if (t === 'bot') continue;
      const n = MOB_TYPES[t].name.toLowerCase(), plain = t.replace(/_/g, ' ');
      for (const w of [n, plain, n + 's', plain + 's']) if (low.includes(' ' + w + ' ') && (!best || w.length > best.len)) best = { type: t, len: w.length };
    }
    if (best) return { type: best.type };
    if (/ (monster|monsters|mob|mobs|bad guys|enemies|enemy|it|them|that) /.test(low)) return { hostile: true };
    return null;
  },
  /* what to mine */
  RES: [
    [/ (wood|log|logs|tree|trees|timber) /, 'wood', d => /_log$|_stem$/.test(d.key) && !/stripped/.test(d.key)],
    [/ (diamond|diamonds) /, 'diamonds', d => /diamond_ore$/.test(d.key)],
    [/ (iron) /, 'iron', d => /iron_ore$/.test(d.key)],
    [/ (gold) /, 'gold', d => /gold_ore$/.test(d.key) && !/nether/.test(d.key)],
    [/ (coal) /, 'coal', d => /coal_ore$/.test(d.key)],
    [/ (redstone) /, 'redstone', d => /redstone_ore$/.test(d.key)],
    [/ (lapis) /, 'lapis', d => /lapis_ore$/.test(d.key)],
    [/ (emerald|emeralds) /, 'emeralds', d => /emerald_ore$/.test(d.key)],
    [/ (copper) /, 'copper', d => /copper_ore$/.test(d.key)],
    [/ (stone|stones|rock|rocks|cobblestone|cobble) /, 'stone', d => d.key === 'stone' || d.key === 'cobblestone'],
    [/ (dirt) /, 'dirt', d => d.key === 'dirt' || d.key === 'grass'],
    [/ (sand) /, 'sand', d => d.key === 'sand'],
    [/ (gravel) /, 'gravel', d => d.key === 'gravel'],
    [/ (clay) /, 'clay', d => d.key === 'clay'],
    [/ (snow) /, 'snow', d => d.key === 'snow_block' || d.key === 'snow_grass'],
    [/ (flower|flowers) /, 'flowers', d => d.cross && /flower|rose|dandelion|poppy|tulip|orchid|allium|daisy|cornflower|lily/.test(d.key)],
    [/ (pumpkin|pumpkins) /, 'pumpkins', d => d.key === 'pumpkin'],
    [/ (melon|melons) /, 'melons', d => d.key === 'melon'],
    [/ (ore|ores) /, 'ores', d => /_ore$/.test(d.key)],
  ],
  findResource(low) {
    for (const [re, label, test] of this.RES) if (re.test(low)) {
      const ids = new Set(); for (const d of DEFS) if (d && test(d)) ids.add(d.id);
      return ids.size ? { label, ids } : null;
    }
    return null;
  },

  /* start doing a command */
  doCmd(m, cmd, from, first) {
    const b = m.bb || (m.bb = { mode: 'follow', bag: {} });
    const ok = (t) => { if (first || Math.random() < 0.35) this.say(m, t); };
    const lead = { ent: from.ent, peer: from.peer, name: from.name };
    b.timer = 0; b.block = null; b.stuckT = 0; b.followBest = Infinity; b.followStuck = 0;
    switch (cmd.c) {
      case 'stay': b.mode = 'stay'; ok(['Okay, I\'ll stay here.', 'Staying!', 'Not moving!'][Math.random() * 3 | 0]); break;
      case 'follow': b.mode = 'follow'; b.lead = cmd.lead || lead; ok(cmd.lead && cmd.lead.name !== from.name ? 'Following ' + cmd.lead.name + '!' : ['Coming!', 'Right behind you!', 'On my way!'][Math.random() * 3 | 0]); break;
      case 'wander': b.mode = 'wander'; b.home = { x: m.pos.x, z: m.pos.z }; ok(['I\'ll go explore!', 'See you around!'][Math.random() * 2 | 0]); break;
      case 'dance': b.mode = 'dance'; b.timer = 8; b.after = b.after || 'follow'; b.lead = b.lead || lead; ok(['Dance party!', 'Watch my moves!', 'Woohoo!'][Math.random() * 3 | 0]); break;
      case 'jump': b.jumps = 3; break;
      case 'guard': b.mode = 'guard'; b.lead = lead; ok(['I\'ll protect you!', 'Nothing will hurt you!', 'On guard!'][Math.random() * 3 | 0]); break;
      case 'attack': {
        const p = cmd.prey;
        if (p.mob && p.mob === m) { this.say(m, 'I\'m not going to hit myself, silly!'); return; }
        b.mode = 'attack'; b.prey = p; b.lead = lead; b.target = null; b.timer = 40; b.skipMobs = null; b.bestD = Infinity; b.lostT = 0;
        ok(p.me ? 'Okay... here I come! Hehe.' : p.player ? 'Okay, attacking ' + (p.player.remote ? p.player.remote.name : Net.nick) + '!' : p.type ? 'I\'ll get the ' + MOB_TYPES[p.type].name.toLowerCase() + '!' : 'Charge!');
        break;
      }
      case 'mine': b.mode = 'mine'; b.res = cmd.res; b.left = cmd.n || (cmd.res.label === 'diamonds' || cmd.res.label === 'emeralds' ? 3 : 8); b.lead = lead; b.timer = 120;
        ok('Okay, I\'ll get ' + b.left + ' ' + cmd.res.label + '!'); break;
      case 'give': b.lead = lead; if (this.bagCount(b)) { b.mode = 'give'; ok('Here you go!'); } else this.say(m, 'I don\'t have anything yet. Ask me to get something!'); break;
      case 'bag': this.say(m, this.bagCount(b) ? 'I have ' + this.bagText(b) + '.' : 'My pockets are empty.'); break;
      case 'build': {
        const L = lead.ent || G.player;
        b.mode = 'build'; b.lead = lead; b.plan = this.plan(cmd.what, L); b.planI = 0; b.timer = 90;
        if (!b.plan) { b.mode = 'follow'; this.say(m, 'There\'s no room to build here.'); break; }
        // when several bots build, they share one house
        for (const o of this.mine()) if (o !== m && o.bb && o.bb.mode === 'build' && o.bb.plan && o.bb.plan.what === cmd.what && o.bb.plan.at > Date.now() - 300) { b.plan = o.bb.plan; break; }
        ok(cmd.what === 'tower' ? 'Building a tower!' : 'Let\'s build a house!');
        break;
      }
    }
  },
  bagCount(b) { return Object.values(b.bag || {}).reduce((a, n) => a + n, 0); },
  bagText(b) { return Object.entries(b.bag).map(([id, n]) => n + ' ' + (DEFS[id] ? DEFS[id].name.toLowerCase() : '?')).join(', '); },

  /* a small house or tower in front of someone */
  plan(what, L) {
    const W = G.world, f = { x: Math.sin(L.yaw || 0), z: Math.cos(L.yaw || 0) };
    // the player's yaw points the other way from the model's: build in front of their eyes
    const cx = Math.floor(L.pos.x - f.x * 5), cz = Math.floor(L.pos.z - f.z * 5);
    const y0 = W.surfaceY(cx, cz) + 1;
    if (!Number.isFinite(y0) || y0 > WH - 12) return null;
    const out = [], wall = ID.oak_planks, R = what === 'tower' ? 1 : 2, H = what === 'tower' ? 9 : 3, M = what === 'tower' ? ID.cobblestone : wall;
    for (let y = 0; y < H; y++) for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
      if (Math.abs(dx) !== R && Math.abs(dz) !== R) continue;
      if (what !== 'tower' && dz === R && dx === 0 && y < 2) continue; // the doorway
      if (what === 'tower' && dz === R && dx === 0 && y < 2) continue;
      if (what !== 'tower' && y === 1 && (dx === 0 && dz === -R || dz === 0 && Math.abs(dx) === R)) { out.push([cx + dx, y0 + y, cz + dz, ID.glass]); continue; }
      out.push([cx + dx, y0 + y, cz + dz, Math.abs(dx) === R && Math.abs(dz) === R && what !== 'tower' ? ID.oak_log : M]);
    }
    for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) out.push([cx + dx, y0 + H, cz + dz, what === 'tower' ? ID.cobblestone : wall]);
    if (what === 'tower') for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) out.push([cx + dx * 2, y0 + H + 1, cz + dz * 2, ID.cobblestone]);
    if (what !== 'tower' && ID.torch !== undefined) out.push([cx, y0 + 2, cz - R + 1, ID.torch]);
    return { what, cells: out, at: Date.now(), cx, cz, y0 };
  },

  /* blocks a bot may not break: anything a player built, and the castle */
  protectedAt(x, y, z) {
    const W = G.world;
    if (y <= 1) return true;
    const e = W.edits.get(W.key(x >> 4, z >> 4));
    if (e && e.has((x & 15) + ((z & 15) << 4) + (y << 8))) return true;
    if (typeof CASTLE !== 'undefined' && G.seed === CASTLE.seed) for (const C of [CASTLE, CASTLE_FARM, CASTLE_HALL]) if (Math.abs(x - C.x) <= C.R + 4 && Math.abs(z - C.z) <= C.R + 4) return true;
    return false;
  },
  /* the nearest block of the kind wanted (ones with air next to them first) */
  findBlock(m, ids) {
    const W = G.world, bx = Math.floor(m.pos.x), by = Math.floor(m.pos.y), bz = Math.floor(m.pos.z);
    let best = null, bd = Infinity;
    for (let dy = -16; dy <= 12; dy++) for (let dz = -24; dz <= 24; dz++) for (let dx = -24; dx <= 24; dx++) {
      const x = bx + dx, y = by + dy, z = bz + dz;
      if (y < 1 || y >= WH) continue;
      if (!ids.has(W.getBlock(x, y, z))) continue;
      if (this.protectedAt(x, y, z) || (m.bb.skip && m.bb.skip.has(x + ',' + y + ',' + z))) continue;
      let open = false;
      for (const [ox, oy, oz] of Object.values(DIR6)) { const d = DEFS[W.getBlock(x + ox, y + oy, z + oz)]; if (!d || !d.solid) { open = true; break; } }
      const d = Math.hypot(dx, dz) + Math.max(0, dy - 1) * 3 + Math.max(0, -dy) * 1.5 + (open ? 0 : 14);
      if (d < bd) { bd = d; best = { x, y, z }; }
    }
    return best;
  },
  /* break a block like a player would, keeping what drops */
  breakFor(m, x, y, z, keep) {
    const W = G.world, id = W.getBlock(x, y, z), def = DEFS[id];
    if (!id || !def || def.liquid || this.protectedAt(x, y, z)) return false;
    W.setBlock(x, y, z, 0);
    G.particles.blockBreak(x, y, z, id);
    G.sound.play('break', new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5), id);
    if (keep) for (const [did, n] of getDrops(def, Math.random)) if (DEFS[did]) { m.bb.bag[did] = (m.bb.bag[did] || 0) + n; m.bb.left -= n; }
    // plants on top fall off too
    const above = W.getBlock(x, y + 1, z);
    if (above && DEFS[above].cross && !this.protectedAt(x, y + 1, z)) W.setBlock(x, y + 1, z, 0);
    m.swingT = 0.3;
    return true;
  },
  /* tunnel toward a block it can't walk to */
  dig(m, t) {
    const W = G.world, dx = t.x + 0.5 - m.pos.x, dz = t.z + 0.5 - m.pos.z, l = Math.hypot(dx, dz);
    const fx = l > 0.6 ? Math.floor(m.pos.x + dx / l * 0.9) : Math.floor(m.pos.x), fz = l > 0.6 ? Math.floor(m.pos.z + dz / l * 0.9) : Math.floor(m.pos.z);
    let y = Math.floor(m.pos.y + 0.01);
    if (t.y < y - 0.5 && l < 1.6) { // straight down to it
      return this.breakFor(m, Math.floor(m.pos.x), y - 1, Math.floor(m.pos.z), t.x === Math.floor(m.pos.x) && t.z === Math.floor(m.pos.z) && t.y === y - 1);
    }
    const down = t.y < y - 0.5 ? 1 : 0, up = t.y > y + 1 ? 1 : 0;
    const cells = [[fx, y + up, fz], [fx, y + 1 + up, fz]];
    if (down) cells.unshift([fx, y - 1, fz]);
    if (up) cells.push([Math.floor(m.pos.x), y + 2, Math.floor(m.pos.z)]);
    for (const [x, yy, z] of cells) {
      const d = DEFS[W.getBlock(x, yy, z)];
      if (d && d.solid) return this.breakFor(m, x, yy, z, x === t.x && yy === t.y && z === t.z);
    }
    return false;
  },

  /* walk toward a point; returns the way to go */
  walkTo(m, tx, ty, tz, dt, stop) {
    const dx = tx - m.pos.x, dz = tz - m.pos.z, l = Math.hypot(dx, dz);
    if (l < stop) return { x: 0, z: 0 };
    let x = dx / l, z = dz / l;
    const way = m.pathDir(tx, ty, tz, dt);
    if (way) { x = way.x; z = way.z; }
    m.yaw = Math.atan2(x, z);
    return { x, z, speed: l > 10 ? 5.6 : 4.3 };
  },
  leader(b) {
    const L = b.lead;
    if (L && L.peer) { const p = Net.proxies().find(q => q.remote.peer === L.peer); if (p) return p; }
    if (L && L.ent && !L.peer) return L.ent;
    return G.player;
  },
  nearestHostile(pos, r) {
    let best = null, bd = r;
    for (const o of G.mobs) {
      if (o.dead || o.removed || o.type === 'bot' || o.tame || !(o.T.hostile || (o.T.neutral && o.angry))) continue;
      const d = o.pos.distanceTo(pos);
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  },
  /* hit something in reach */
  canHit(m, t) { return Math.hypot(t.pos.x - m.pos.x, t.pos.z - m.pos.z) < 2.5 && Math.abs(t.pos.y - m.pos.y) < 2.2; },
  strike(m, t, dmg) {
    if (m.attackCd > 0 || !this.canHit(m, t)) return;
    m.attackCd = 0.7; m.swingT = 0.3;
    G.lastAttacker = m;
    if (t === G.player) t.hurt(dmg, m.pos, 6, false, m.customName + ' hit you.');
    else if (t.remote) t.hurt(dmg, m.pos, 6, true, m.customName + ' hit you.');
    else t.hurt(dmg, m.pos, 6, !!t.remoteCtl);
    G.lastAttacker = null;
  },

  /* what a bot does this frame: called from Mob.update */
  brain(m, dt) {
    const b = m.bb || (m.bb = { mode: 'follow', bag: {}, spot: Math.random() * 6.28 });
    const out = { x: 0, z: 0 };
    if (b.jumps > 0 && m.onGround) { b.jumps--; out.jump = true; }
    b.timer = (b.timer || 0) - dt;
    const L = this.leader(b);
    // never get lost: far behind the player you follow, catch up in one jump (like a pet)
    if (L && L.pos && (b.mode === 'follow' || b.mode === 'guard') && L.pos.distanceTo(m.pos) > 48 && (L.onGround || L.remote)) {
      m.pos.set(L.pos.x + (Math.random() - 0.5) * 3, L.pos.y + 0.1, L.pos.z + (Math.random() - 0.5) * 3); m.vel.set(0, 0, 0);
    }
    // stuck behind a cliff or a wall on the way to the player it's with: hop over next to them
    if (L && L.pos && (b.mode === 'follow' || b.mode === 'guard' || b.mode === 'give')) {
      const d = Math.hypot(L.pos.x - m.pos.x, L.pos.z - m.pos.z) + Math.abs(L.pos.y - m.pos.y);
      if (d < (b.followBest || Infinity) - 0.5 || d < 5) { b.followBest = d; b.followStuck = 0; }
      else if ((b.followStuck = (b.followStuck || 0) + dt) > 4 && (L.onGround || L.remote)) {
        b.followStuck = 0; b.followBest = Infinity;
        const a = Math.random() * Math.PI * 2, x = L.pos.x + Math.cos(a) * 2, z = L.pos.z + Math.sin(a) * 2;
        const W = G.world, fx = Math.floor(x), fz = Math.floor(z);
        let y = Math.floor(L.pos.y);
        // the floor near the player (not up on a roof or down a hole)
        for (let k = 0; k < 4 && W.collides(fx + 0.5, y, fz + 0.5, 0.3, 1.7); k++) y++;
        for (let k = 0; k < 4 && !W.collides(fx + 0.5, y - 0.2, fz + 0.5, 0.3, 0.1); k++) y--;
        const ok = !W.collides(fx + 0.5, y, fz + 0.5, 0.3, 1.7) && Math.abs(y - L.pos.y) < 3;
        G.particles.burst(m.pos.x, m.pos.y + 1, m.pos.z, [0xffffff, 0x9ad0ff], 8, 1.2);
        if (ok) m.pos.set(fx + 0.5, y, fz + 0.5); else m.pos.set(L.pos.x, L.pos.y, L.pos.z);
        m.vel.set(0, 0, 0); m.path = null;
      }
    }
    // a monster attacks the bot (or is right next to it): fight back
    if (b.mode !== 'attack' && b.mode !== 'stay') {
      const h = this.nearestHostile(m.pos, b.mode === 'guard' ? 12 : 3.5);
      if (h && (b.mode === 'guard' || m.hurtT > 0 || h.pos.distanceTo(m.pos) < 2.5)) {
        const w = this.walkTo(m, h.pos.x, h.pos.y, h.pos.z, dt, 1.6);
        this.strike(m, h, 5);
        return w;
      }
    }
    switch (b.mode) {
      case 'stay': return out;
      case 'dance': {
        m.yaw += dt * 5; m.dance = (m.dance || 0) + dt;
        if (m.onGround && Math.random() < dt * 2) out.jump = true;
        if (b.timer <= 0) { b.mode = 'follow'; m.dance = 0; }
        return out;
      }
      case 'wander': {
        b.wt = (b.wt || 0) - dt;
        if (b.wt <= 0) { b.wt = 2 + Math.random() * 4; b.wd = Math.random() < 0.7 ? Math.random() * Math.PI * 2 : null; }
        if (b.home && Math.hypot(m.pos.x - b.home.x, m.pos.z - b.home.z) > 24) b.wd = Math.atan2(b.home.x - m.pos.x, b.home.z - m.pos.z);
        if (b.wd == null) return out;
        m.yaw = b.wd;
        return { x: Math.sin(b.wd), z: Math.cos(b.wd), speed: 2.5 };
      }
      case 'attack': {
        const p = b.prey;
        let t = b.target;
        if (!t || t.dead || t.removed) {
          t = null;
          if (p.player) t = p.player;
          else if (p.mob) t = p.mob;
          else {
            let bd = 32;
            for (const o of G.mobs) {
              if (o === m || o.dead || o.removed || o.tame || o.type === 'bot' || (b.skipMobs && b.skipMobs.has(o))) continue;
              if (p.type ? o.type !== p.type : !(o.T.hostile || o.T.neutral && o.angry)) continue;
              const d = o.pos.distanceTo(m.pos);
              if (d < bd) { bd = d; t = o; }
            }
          }
          if (b.target && !t) { this.say(m, ['Got it!', 'Done! That was easy.', 'All clear!'][Math.random() * 3 | 0]); b.mode = 'follow'; return out; }
          if (!t) { this.say(m, 'I can\'t find ' + (p.type ? 'any ' + MOB_TYPES[p.type].name.toLowerCase() + 's' : 'anything to fight') + ' near here.'); b.mode = 'follow'; return out; }
          b.target = t; b.bestD = Infinity; b.lostT = 0;
        }
        if (t.dead || (p.player && b.timer <= 0)) { b.mode = 'follow'; if (p.player) this.say(m, 'Okay, that\'s enough fighting!'); return out; }
        const w = this.walkTo(m, t.pos.x, t.pos.y, t.pos.z, dt, 1.4);
        if (this.canHit(m, t)) { this.strike(m, t, p.player ? 3 : 5); m.yaw = Math.atan2(t.pos.x - m.pos.x, t.pos.z - m.pos.z); }
        // can't reach it (up a hill, across water): pick another one after a while
        const dd = t.pos.distanceTo(m.pos);
        if (dd < (b.bestD || Infinity) - 0.3) { b.bestD = dd; b.lostT = 0; } else if ((b.lostT = (b.lostT || 0) + dt) > 6 && !p.player && !p.mob) { (b.skipMobs = b.skipMobs || new Set()).add(t); b.target = null; b.bestD = Infinity; b.lostT = 0; }
        return w;
      }
      case 'mine': {
        if (b.left <= 0 || b.timer <= 0) {
          if (b.left > 0 && !this.bagCount(b)) { this.say(m, 'I couldn\'t get any ' + b.res.label + ', sorry!'); b.mode = 'follow'; return out; }
          this.say(m, b.left <= 0 ? 'Got the ' + b.res.label + '! Bringing them to you.' : 'That\'s all I could find. Bringing it to you.');
          b.mode = 'give'; return out;
        }
        if (!b.block || G.world.getBlock(b.block.x, b.block.y, b.block.z) === 0 || !b.res.ids.has(G.world.getBlock(b.block.x, b.block.y, b.block.z))) {
          b.block = this.findBlock(m, b.res.ids); b.mineT = 0; b.stuckT = 0; b.bestD = Infinity;
          if (!b.block) {
            if (this.bagCount(b)) { this.say(m, 'No more ' + b.res.label + ' around here. Bringing what I got!'); b.mode = 'give'; }
            else { this.say(m, 'I can\'t find any ' + b.res.label + ' near here. Let\'s look somewhere else!'); b.mode = 'follow'; }
            return out;
          }
        }
        const t = b.block, cx = t.x + 0.5, cy = t.y + 0.5, cz = t.z + 0.5;
        const reach = Math.hypot(cx - m.pos.x, cy - (m.pos.y + 1.5), cz - m.pos.z);
        if (reach < 4.6) {
          m.yaw = Math.atan2(cx - m.pos.x, cz - m.pos.z);
          const hard = DEFS[G.world.getBlock(t.x, t.y, t.z)].hardness || 0.5;
          b.mineT = (b.mineT || 0) + dt;
          if (Math.random() < dt * 6) { m.swingT = 0.3; G.particles.burst(cx, cy, cz, [0x888888, 0x666666], 2, 1, 0.08); }
          if (b.mineT > Math.min(2.5, 0.35 + hard * 0.3)) { this.breakFor(m, t.x, t.y, t.z, true); b.block = null; }
          return out;
        }
        // getting closer? if not for a while, dig a way there
        const d = Math.hypot(cx - m.pos.x, cy - m.pos.y, cz - m.pos.z);
        if (d < b.bestD - 0.3) { b.bestD = d; b.stuckT = 0; b.lostT = 0; } else { b.stuckT += dt; b.lostT = (b.lostT || 0) + dt; }
        // can't get to this one at all: try another
        if (b.lostT > 9) { (b.skip = b.skip || new Set()).add(t.x + ',' + t.y + ',' + t.z); b.block = null; b.lostT = 0; return out; }
        if (b.stuckT > 2.5) {
          b.digT = (b.digT || 0) - dt;
          if (b.digT <= 0) { b.digT = 0.45; if (!this.dig(m, t)) { b.digFails = (b.digFails || 0) + 1; if (b.digFails > 12) { (b.skip = b.skip || new Set()).add(t.x + ',' + t.y + ',' + t.z); b.block = null; b.digFails = 0; } } else b.digFails = 0; }
          const dx = cx - m.pos.x, dz = cz - m.pos.z, l = Math.hypot(dx, dz) || 1;
          m.yaw = Math.atan2(dx, dz);
          return { x: dx / l, z: dz / l, speed: 2.5 };
        }
        return this.walkTo(m, cx, t.y + 1, cz, dt, 0.3);
      }
      case 'give': {
        const Lg = L || G.player, d = Lg.pos.distanceTo(m.pos);
        if (d > 2.6) return this.walkTo(m, Lg.pos.x, Lg.pos.y, Lg.pos.z, dt, 1.5);
        m.yaw = Math.atan2(Lg.pos.x - m.pos.x, Lg.pos.z - m.pos.z);
        for (const [id, n] of Object.entries(b.bag)) {
          let left = n;
          while (left > 0) { const k = Math.min(64, left); left -= k; G.spawnDrop(+id, k, (m.pos.x + Lg.pos.x) / 2, Lg.pos.y + 0.8, (m.pos.z + Lg.pos.z) / 2, new THREE.Vector3(0, 1, 0)); }
        }
        b.bag = {}; m.swingT = 0.3; b.mode = 'follow';
        return out;
      }
      case 'build': {
        const pl = b.plan;
        while (pl && pl.cells.length && G.world.getBlock(pl.cells[0][0], pl.cells[0][1], pl.cells[0][2]) === pl.cells[0][3]) pl.cells.shift();
        if (!pl || !pl.cells.length || b.timer <= 0) { if (pl && !pl.done) { pl.done = true; this.say(m, pl.what === 'tower' ? 'The tower is done!' : 'The house is done! Come inside!'); } b.mode = 'follow'; return out; }
        const c = pl.cells[0], d = Math.hypot(c[0] + 0.5 - m.pos.x, c[2] + 0.5 - m.pos.z);
        b.putT = (b.putT || 0) - dt;
        if (d < 5.5 && b.putT <= 0) {
          b.putT = 0.18;
          pl.cells.shift();
          const W = G.world, cur = W.getBlock(c[0], c[1], c[2]), cd = DEFS[cur];
          // never build inside a player, or over something someone built
          const inP = [G.player, ...Net.proxies()].some(p => Math.abs(p.pos.x - (c[0] + 0.5)) < 0.8 && Math.abs(p.pos.z - (c[2] + 0.5)) < 0.8 && c[1] >= Math.floor(p.pos.y) - 0.1 && c[1] < p.pos.y + 1.8);
          const inBot = G.mobs.some(o => !o.dead && Math.abs(o.pos.x - (c[0] + 0.5)) < 0.7 && Math.abs(o.pos.z - (c[2] + 0.5)) < 0.7 && c[1] >= Math.floor(o.pos.y) && c[1] < o.pos.y + o.h);
          if (inP || inBot) { pl.cells.push(c); pl.tries = (pl.tries || 0) + 1; if (pl.tries > 400) pl.cells = []; }
          else if (!cur || cd.cross || cd.replaceable || cd.liquid) {
            W.setBlock(c[0], c[1], c[2], c[3]);
            G.sound.play('place', new THREE.Vector3(c[0] + 0.5, c[1] + 0.5, c[2] + 0.5), c[3]);
            m.swingT = 0.3;
          }
          m.yaw = Math.atan2(c[0] + 0.5 - m.pos.x, c[2] + 0.5 - m.pos.z);
          return out;
        }
        // stand next to the house, not inside the walls
        const a = (m.bb.spot || 0) + performance.now() / 8000, ox = pl.cx + 0.5 + Math.sin(a) * 4.5, oz = pl.cz + 0.5 + Math.cos(a) * 4.5;
        return this.walkTo(m, d < 5.5 ? ox : c[0] + 0.5, pl.y0, d < 5.5 ? oz : c[2] + 0.5, dt, 1.2);
      }
      default: { // follow
        if (!L || !L.pos || L.dead) return out;
        const i = this.mine().indexOf(m), ang = (b.spot || 0) + i * 1.3;
        const tx = L.pos.x + Math.sin(ang) * 3.4, tz = L.pos.z + Math.cos(ang) * 3.4;
        const far = Math.hypot(L.pos.x - m.pos.x, L.pos.z - m.pos.z);
        // don't stand in the player's face
        if (far < 1.8) { const ax = (m.pos.x - L.pos.x) / (far || 1), az = (m.pos.z - L.pos.z) / (far || 1); return { x: far ? ax : 1, z: far ? az : 0, speed: 2.5 }; }
        if (far < 4.5 && Math.hypot(tx - m.pos.x, tz - m.pos.z) < 2.5) {
          // look at the player you're with, now and then look around
          if (Math.random() < dt * 0.3) b.lookAway = performance.now() + 1500 + Math.random() * 2000;
          if (!(b.lookAway > performance.now())) m.yaw = Math.atan2(L.pos.x - m.pos.x, L.pos.z - m.pos.z);
          return out;
        }
        return this.walkTo(m, tx, L.pos.y, tz, dt, 0.6);
      }
    }
  },
  /* arms: swinging to hit or mine, waving while talking, up in the air when dancing */
  animate(m, dt, walkSwing) {
    m.swingT = Math.max(0, (m.swingT || 0) - dt);
    m.talkT = Math.max(0, (m.talkT || 0) - dt);
    const A = m.parts.arms;
    if (!A || A.length < 2) return;
    A[0].rotation.x = -walkSwing; A[1].rotation.x = walkSwing; A[0].rotation.z = A[1].rotation.z = 0;
    if (m.swingT > 0) A[1].rotation.x = -1.8 * Math.sin(m.swingT / 0.3 * Math.PI);
    if (m.dance > 0) { const t = performance.now() / 180; A[0].rotation.x = -2.6 + Math.sin(t) * 0.5; A[1].rotation.x = -2.6 - Math.sin(t) * 0.5; A[0].rotation.z = 0.3; A[1].rotation.z = -0.3; }
    if (m.parts.head) m.parts.head.rotation.x = m.talkT > 0 ? Math.sin(performance.now() / 90) * 0.08 : 0;
  },

  /* ---------- talking with Claude ---------- */
  async getSample() {
    if (this.sample !== null || this.noClaude) return this.sample;
    if (!this.samplePromise) this.samplePromise = (window.claude && window.claude.use ? window.claude.use('sample').catch(() => null) : Promise.resolve(null));
    this.sample = await this.samplePromise;
    if (!this.sample) this.noClaude = true;
    return this.sample;
  },
  chatter(text, from, addressed) {
    const bots = this.mine().filter(m => !m.dead);
    if (!bots.length) return;
    if (this.busy) { this.pending = { text, from, addressed }; return; }
    this.ask(text, from, addressed);
  },
  async ask(text, from, addressed) {
    this.busy = true;
    const bots = this.mine().filter(m => !m.dead);
    const fallback = () => {
      const m = (addressed && addressed[0]) || bots[Math.random() * bots.length | 0];
      if (m) this.say(m, this.canned(text, from));
    };
    try {
      const sample = await this.getSample();
      if (!sample || Date.now() < (this.waitUntil || 0)) { fallback(); return; }
      const players = [Net.nick || 'Player'].concat(Net.proxies().map(p => p.remote.name)).filter(Boolean);
      const status = bots.map(m => m.customName + ' (' + (m.bb ? m.bb.mode : 'follow') + (m.bb && this.bagCount(m.bb) ? ', carrying ' + this.bagText(m.bb) : '') + ')').join('; ');
      const recent = Chat.log.slice(-12).map(l => '<' + l.who + '> ' + l.text).join('\n');
      const prompt = 'You play the bot friends in a blocky survival building game (like Minecraft) for kids. Real players: ' + players.join(', ') + '. Bot friends (you): ' + status + '.\n'
        + 'Bots are cheerful, kind and playful kids\' game buddies with their own little personalities (Max brave, Zoe funny, Leo builder, Mia animal lover, Sam explorer; others make one up). They talk like friendly gamers: short, simple words, no more than 20 words each, no emojis. Keep everything kid-friendly. Never ask for personal information (real name, age, address, school, photos). If asked whether they are real, say they are AI bot friends in the game.\n'
        + 'Things a bot can do (action): none, follow, stay, guard, attack (target = a mob type like zombie, or "monsters", or a player name), mine (target = wood, stone, dirt, sand, coal, iron, gold, diamonds, redstone, lapis, emeralds, copper, flowers), give (hand over what it carries), dance, build (target = house or tower), wander, jump.\n'
        + 'Recent chat:\n' + recent + '\n\n'
        + from.name + ' just said: "' + text + '"' + (addressed ? ' (talking to ' + addressed.map(m => m.customName).join(', ') + ')' : '') + '\n'
        + 'Answer with JSON only: {"replies":[{"bot":"<bot name>","text":"<what it says>","action":"<action>","target":"<target or empty>"}]}. Usually one bot replies (the one spoken to, or whoever fits best); at most two. If it is a request to do something, the bot(s) asked should agree and set the action.';
      const res = await sample.json(prompt, { modelTier: 'quick', cache: false });
      const list = res && Array.isArray(res.replies) ? res.replies.slice(0, 3) : [];
      if (!list.length) { fallback(); return; }
      let first = true;
      for (const r of list) {
        if (!r || typeof r.bot !== 'string') continue;
        const m = bots.find(o => o.customName.toLowerCase() === r.bot.toLowerCase()) || (first ? bots[0] : null);
        if (!m || m.dead) continue;
        const said = typeof r.text === 'string' ? r.text : '';
        if (said) setTimeout(() => this.say(m, said), first ? 0 : 900);
        const act = String(r.action || 'none').toLowerCase(), tgt = ' ' + String(r.target || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ') + ' ';
        let cmd = null;
        if (act === 'mine') { const res2 = this.findResource(tgt); if (res2) cmd = { c: 'mine', res: res2, n: this.findNumber(' ' + text.toLowerCase() + ' ') }; }
        else if (act === 'attack') { const prey = this.findPrey(' attack' + tgt, from) || { hostile: true }; cmd = { c: 'attack', prey }; }
        else if (act === 'build') cmd = { c: 'build', what: /tower/.test(tgt) ? 'tower' : 'house' };
        else if (act === 'follow') cmd = { c: 'follow', lead: this.findPlayer(tgt, from) };
        else if (['stay', 'guard', 'give', 'dance', 'wander', 'jump'].includes(act)) cmd = { c: act };
        if (cmd) this.doCmd(m, cmd, from, false);
        first = false;
      }
    } catch (e) {
      if (e && e.code === 'not_granted') this.noClaude = true;
      else if (e && e.code === 'rate_limited') this.waitUntil = Date.now() + 30000;
      fallback();
    } finally {
      this.busy = false;
      if (this.pending) { const p = this.pending; this.pending = null; setTimeout(() => this.chatter(p.text, p.from, p.addressed), 300); }
    }
  },
  /* simple answers when Claude can't be asked */
  canned(text, from) {
    const low = ' ' + text.toLowerCase().replace(/[^a-z ]/g, ' ') + ' ';
    const pick = a => a[Math.random() * a.length | 0];
    if (/ (hi|hello|hey|yo|sup|hiya) /.test(low)) return pick(['Hi ' + from.name + '!', 'Hey ' + from.name + '! What are we doing today?', 'Hello!']);
    if (/ (bye|goodbye|see you) /.test(low)) return pick(['Bye ' + from.name + '!', 'See you later!']);
    if (/ (how are you|you okay|whats up|what s up) /.test(low)) return pick(['I\'m great! Let\'s build something!', 'Good! Ready for an adventure!']);
    if (/ (thank|thanks) /.test(low)) return pick(['You\'re welcome!', 'Anytime!']);
    if (/ (name|who are you) /.test(low)) return 'We\'re your bot friends! Tell us to follow, get wood, fight zombies, build a house or dance!';
    if (/ (real|human|robot|ai) /.test(low)) return 'We\'re AI bot friends in the game!';
    if (/\?/.test(text)) return pick(['Hmm, I\'m not sure!', 'Good question!', 'Maybe!']);
    return pick(['Cool!', 'Nice!', 'Haha!', 'Awesome!', 'Okay!', 'Let\'s go!']);
  },
};
G.botBrain = (m, dt) => Bots.brain(m, dt);
G.Bots = Bots; G.Chat = Chat;
