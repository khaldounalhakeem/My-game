'use strict';
/* ---------- chat, and bot players that join the game, talk and do what you ask ----------
   Bots are mobs of type 'bot' drawn like players. The device that added them runs them; friends see
   them as puppets like any other pet. Short commands ("follow me", "get wood") work at once; anything
   else is answered by Claude (the sample capability) when the viewer allows it, with simple
   replies when not. */

const BOT_NAMES = ['Max', 'Zoe', 'Leo', 'Mia', 'Sam', 'Ava', 'Ben', 'Ivy', 'Kai', 'Lily'];
const BOT_MAX = 10;
const BOT_PERSONALITY = { Max: 'brave, loves fighting monsters and protecting friends', Zoe: 'funny, tells jokes and silly puns', Leo: 'a master builder, full of building ideas', Mia: 'loves animals and pets, very kind', Sam: 'an explorer who loves caves and finding treasure', Ava: 'a clever miner who knows where every ore hides', Ben: 'a farmer and cook who loves food', Ivy: 'an artist who loves pretty blocks and colors', Kai: 'super fast and loves races and parkour', Lily: 'a calm helper who gives great tips' };
const botSkin = n => { let h = 7; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % SKINS.length; };

/* draw a bot as a player with a skin picked from its name */
Mob.prototype.dressBot = function (skin) {
  const old = this.mesh, m = buildPlayerModel(skin);
  this.mesh = m.group; this.parts = m.parts; this.mats = []; this.heldId = null; this.heldMesh = null;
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
    if (this.sample === null && !this.samplePromise) this.getSample(); // find out early whether Claude can answer (asks nothing yet)
    this.social();
    const want = this.names(), have = this.mine();
    for (const m of have) if (!want.includes(m.customName)) m.removeSilently();
    const missing = want.filter(n => !have.some(m => m.customName === n && !m.dead));
    if (!missing.length) { this.lostAt = 0; return; }
    if (!now) { this.lostAt = this.lostAt || Date.now(); if (Date.now() - this.lostAt < 4000) return; }
    this.lostAt = 0;
    for (const n of missing) { const m = this.spawn(n); if (!now) this.say(m, ['I\'m back!', 'Back again!', 'Here I am!'][Math.random() * 3 | 0]); }
  },
  say(m, text) { Chat.botSay(m, text); },
  /* bots notice what happens and say something, like friends playing along (simple lines, no Claude) */
  social() {
    const bots = this.mine().filter(m => !m.dead);
    if (!bots.length) return;
    const P = G.player, pick = a => a[Math.random() * a.length | 0], someone = () => pick(bots), now = Date.now(), me = Net.nick || 'friend';
    // a friend comes into the world
    const names = new Set(Net.proxies().map(p => p.remote.name).filter(Boolean));
    for (const n of names) if (this.seen && !this.seen.has(n)) setTimeout(() => this.say(someone(), pick(['Hi ' + n + '!', 'Hey ' + n + ', welcome!', n + ' is here! Yay!'])), 1500);
    this.seen = names;
    // the player dies, or comes back
    if (P.dead && !this.sawDead) { this.sawDead = true; this.say(someone(), pick(['Oh no, ' + me + '!', 'Noooo! ' + me + '!', 'We\'ll get your stuff back, ' + me + '!'])); }
    if (!P.dead) this.sawDead = false;
    if (this.quiet) return;
    // low health
    if (P.mode === 'survival' && !P.dead && P.health <= 6 && now - (this.lowAt || 0) > 60000) { this.lowAt = now; this.say(someone(), pick(['You\'re low on health! Eat something!', 'Careful ' + me + ', you\'re hurt!', 'Stay behind us, you need to heal!'])); }
    if (P.mode === 'survival' && !P.dead && P.hunger <= 6 && now - (this.hungryAt || 0) > 90000) { this.hungryAt = now; this.say(someone(), pick(['You look hungry! Want me to hunt for food?', 'Your tummy is rumbling! Say "get food" and I\'ll hunt.'])); }
    // night falls / morning comes
    const night = G.dim === 'overworld' && G.isNight();
    if (this.wasNight !== undefined && night !== this.wasNight) this.say(someone(), night ? pick(['It\'s getting dark! Stay close, we\'ll protect you.', 'Night time! Watch out for zombies.', 'It\'s night. Want us to build a shelter?']) : pick(['Good morning everyone!', 'The sun is up! Monsters will burn.', 'Morning! What should we do today?']));
    this.wasNight = night;
    // now and then, when nobody has talked for a while
    const last = Chat.log.length ? Chat.log[Chat.log.length - 1].t : 0;
    if (!this.idleAt) this.idleAt = now + 120000 + Math.random() * 120000;
    if (now > this.idleAt && now - last > 60000) {
      this.idleAt = now + 150000 + Math.random() * 150000;
      const m = someone(), b = m.bb || {};
      const lines = {
        Max: ['I\'m ready for a fight! Any monsters around?', 'Tip: a shield blocks creeper explosions!'],
        Zoe: ['Why did the creeper cross the road? To get to the other ssssside!', 'What do you call a sheep with no legs? A cloud!'],
        Leo: ['We should build something huge! Maybe a tower?', 'Tip: stairs make roofs look awesome.'],
        Mia: ['I love the animals here! Can we get a pet?', 'Tip: wolves become your dog if you give them bones!'],
        Sam: ['I wonder what\'s in the caves around here...', 'Tip: diamonds are deep down, near the bottom of the world!'],
      }[m.customName] || ['This world is so cool!', 'What should we do next?', 'Tip: always carry torches in caves!'];
      if (b.mode === 'follow' || b.mode === 'stay') this.say(m, pick(lines));
    }
  },

  /* ---------- hearing chat ---------- */
  hear(text, from) {
    const bots = this.mine().filter(m => !m.dead);
    if (!bots.length) return;
    const low = ' ' + text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ';
    let who = bots.filter(m => low.includes(' ' + m.customName.toLowerCase() + ' '));
    const everyone = / (everyone|everybody|all of you|you all|guys|bots|team) /.test(low);
    const named = who.length > 0;
    if (!named) who = bots;
    if (/ (be quiet|shh+|stop talking|quiet) /.test(low)) { this.quiet = true; this.say(who[0], 'Okay, we\'ll be quiet.'); return; }
    if (/ (you can talk|talk again|be loud|stop being quiet) /.test(low)) { this.quiet = false; this.say(who[0], 'Yay, we can talk again!'); return; }
    // the order with the names taken out, then cut into steps: "get wood and then build a house"
    let rest = low;
    for (const m of bots) rest = rest.split(' ' + m.customName.toLowerCase() + ' ').join(' ');
    rest = rest.replace(/ (everyone|everybody|all of you|you all|guys|bots|team|please|can you|could you|will you|hey|ok|okay) /g, ' ').replace(/\s+/g, ' ');
    const parts = rest.split(/ (?:and then|then|after that|and also|and|after) /).map(t => ' ' + t.trim() + ' ').filter(t => t.trim());
    const steps = parts.map(t => this.parse(t, from));
    const question = /\?/.test(text) || /^ (what|why|how|where|who|when|which|do you|are you|is there|did you|have you|tell me) /.test(low);
    const smart = this.claudeReady();
    const clear = steps.length > 0 && steps.every(Boolean) && !question;
    // a job (get, hunt, build, go somewhere) asked of nobody in particular: one bot does it, or Claude shares it out
    const job = steps.some(st => st && ['mine', 'hunt', 'build', 'goto'].includes(st.c));
    if (job && !named && !everyone) {
      if (smart && (steps.length > 1 || / (someone|somebody|anyone|who can|help) /.test(low))) { this.chatter(text, from, null); return; }
      const sp = from.ent || G.player;
      const free = bots.slice().sort((a, c) => ((a.bb && a.bb.mode !== 'follow' && a.bb.mode !== 'stay') - (c.bb && c.bb.mode !== 'follow' && c.bb.mode !== 'stay')) || a.pos.distanceTo(sp.pos) - c.pos.distanceTo(sp.pos));
      who = [free[0]];
    }
    // plain short orders happen right away; anything else is worked out by Claude
    if (clear && (!smart || rest.trim().split(' ').length <= 6 + 4 * (steps.length - 1))) {
      who.forEach((m, i) => this.doPlan(m, steps, from, i === 0));
      return;
    }
    if (!smart && steps.some(Boolean) && !question) { who.forEach((m, i) => this.doPlan(m, steps.filter(Boolean), from, i === 0)); return; }
    this.chatter(text, from, named ? who : null);
  },
  claudeReady() { return !!this.sample && !this.noClaude && Date.now() > (this.waitUntil || 0); },
  /* a list of things to do, one after the other */
  doPlan(m, steps, from, first) {
    const b = m.bb || (m.bb = { mode: 'follow', bag: {} });
    b.queue = steps.slice(1); b.from = from;
    this.doCmd(m, steps[0], from, first);
  },
  /* one job is done: on to the next one, or back to the player */
  finish(m, idle) {
    const b = m.bb;
    b.mode = idle || 'follow'; m.dance = 0; b.target = null; b.block = null;
    if (b.queue && b.queue.length) { const c = b.queue.shift(); this.doCmd(m, c, b.from || { ent: G.player, peer: null, name: Net.nick }, true); }
  },
  /* the simple commands, read from the words */
  parse(low, from) {
    const has = re => re.test(low);
    if (has(/ (stop|stay|wait|freeze|sit|halt|don t move|stand still) /)) return { c: 'stay' };
    if (has(/ (dance|party) /)) return { c: 'dance' };
    if (has(/ jump /)) return { c: 'jump' };
    if (has(/ (give|bring|hand) (me|us|it|them|everything|what)/) || has(/ give /)) return { c: 'give', lead: this.findPlayer(low, from) };
    if (has(/ (what do you have|what did you get|inventory|your stuff|show me) /)) return { c: 'bag' };
    if (has(/ (build|make|dig) /) && this.buildWhat(low)) return { c: 'build', what: this.buildWhat(low) };
    if (has(/ (light|torches|torch) /) && has(/ (light|put|place|torches) /)) return { c: 'build', what: 'torches' };
    const food = this.findFood(low);
    if (food && has(/ (get|hunt|find|bring|catch|collect|gather|kill|need|want|hungry) /)) return { c: 'hunt', types: food.types, label: food.label, n: this.findNumber(low) };
    if (has(/ hungry /)) return { c: 'hunt', types: ['cow', 'pig', 'chicken', 'sheep'], label: 'food', n: 0 };
    const place = this.findPlace(low);
    if (place && has(/ (go|take|walk|run|come|lead|show|head) /)) return { c: 'goto', place };
    const prey = this.findPrey(low, from);
    if (has(/ (attack|kill|fight|hit|punch|get rid of) /) && prey) return { c: 'attack', prey };
    if (has(/ (guard|protect|defend|keep me safe|save me|help me fight) /)) return { c: 'guard' };
    const res = this.findResource(low);
    if (res && has(/ (mine|get|collect|chop|dig|find|gather|bring|cut|farm) /)) return { c: 'mine', res, n: this.findNumber(low) };
    if (has(/ (follow|come|here|over here|with me|this way|let s go|lets go) /)) return { c: 'follow', lead: this.findPlayer(low, from) };
    if (has(/ (go away|leave|go explore|explore|wander|go play|free) /)) return { c: 'wander' };
    return null;
  },
  buildWhat(low) {
    for (const [re, w] of [[/ (house|home|hut|shelter|cabin|base) /, 'house'], [/ tower /, 'tower'], [/ (wall|fence) /, 'wall'], [/ bridge /, 'bridge'], [/ (farm|garden|field) /, 'farm'], [/ (pool|pond|swimming) /, 'pool']]) if (re.test(low)) return w;
    return null;
  },
  FOOD: [[/ (beef|steak|leather|cow|cows) /, 'beef', ['cow']], [/ (pork|porkchop|porkchops|pig|pigs|bacon) /, 'pork', ['pig']], [/ (chicken|chickens|feather|feathers) /, 'chicken', ['chicken']],
    [/ (mutton|wool|sheep) /, 'wool', ['sheep']], [/ (food|meat|dinner|lunch|breakfast|something to eat|eat) /, 'food', ['cow', 'pig', 'chicken', 'sheep']]],
  findFood(low) { for (const [re, label, types] of this.FOOD) if (re.test(low)) return { label, types }; return null; },
  /* places the bots know about */
  places() {
    const out = [];
    if (typeof CASTLE !== 'undefined' && G.seed === CASTLE.seed) {
      out.push({ re: / (castle|home|house|our base) /, label: 'the castle', x: CASTLE.x, z: CASTLE.z, r: CASTLE.R + 3 });
      out.push({ re: / (farm|animals|barn) /, label: 'the castle farm', x: CASTLE_FARM.x, z: CASTLE_FARM.z, r: CASTLE_FARM.R + 2 });
      out.push({ re: / (trading|villagers|village|hall|market) /, label: 'the trading hall', x: CASTLE_HALL.x, z: CASTLE_HALL.z, r: CASTLE_HALL.R + 2 });
    }
    if (G.myFlag && G.myFlag.dim === G.dim) out.push({ re: / (flag|my flag) /, label: 'your flag', x: G.myFlag.x + 0.5, z: G.myFlag.z + 0.5, r: 2 });
    return out;
  },
  findPlace(low) { for (const p of this.places()) if (p.re.test(low)) return p; return null; },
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
      case 'guard': b.mode = 'guard'; b.lead = cmd.lead || lead; ok(['I\'ll protect you!', 'Nothing will hurt you!', 'On guard!'][Math.random() * 3 | 0]); break;
      case 'attack': {
        const p = cmd.prey;
        if (p.mob && p.mob === m) { this.say(m, 'I\'m not going to hit myself, silly!'); return; }
        b.mode = 'attack'; b.prey = p; b.lead = lead; b.target = null; b.hadTarget = false; b.timer = 40; b.skipMobs = null; b.bestD = Infinity; b.lostT = 0;
        ok(p.me ? 'Okay... here I come! Hehe.' : p.player ? 'Okay, attacking ' + (p.player.remote ? p.player.remote.name : Net.nick) + '!' : p.type ? 'I\'ll get the ' + MOB_TYPES[p.type].name.toLowerCase() + '!' : 'Charge!');
        break;
      }
      case 'mine': b.mode = 'mine'; b.res = cmd.res; b.left = cmd.n || (cmd.res.label === 'diamonds' || cmd.res.label === 'emeralds' ? 3 : 8); b.lead = lead; b.timer = 120;
        ok('Okay, I\'ll get ' + b.left + ' ' + cmd.res.label + '!'); break;
      case 'give': b.lead = cmd.lead || lead; if (this.bagCount(b)) { b.mode = 'give'; ok('Here you go!'); } else this.say(m, 'I don\'t have anything yet. Ask me to get something!'); break;
      case 'bag': this.say(m, this.bagCount(b) ? 'I have ' + this.bagText(b) + '.' : 'My pockets are empty.'); break;
      case 'hunt': {
        b.mode = 'attack'; b.prey = { types: cmd.types, hunt: true }; b.lead = lead; b.target = null; b.hadTarget = false; b.loot = null; b.timer = 90; b.skipMobs = null; b.bestD = Infinity; b.lostT = 0;
        b.kills = 0; b.want = cmd.n || 3; b.huntLabel = cmd.label;
        ok(cmd.label === 'food' ? 'I\'ll go hunt for some food!' : 'Okay, getting ' + cmd.label + '!');
        break;
      }
      case 'goto': {
        const pl = cmd.place, d = Math.hypot(pl.x - m.pos.x, pl.z - m.pos.z);
        if (d > 400) { this.say(m, pl.label[0].toUpperCase() + pl.label.slice(1) + ' is too far away to walk to!'); this.finish(m); return; }
        b.mode = 'goto'; b.dest = pl; b.lead = lead; b.timer = 20 + d / 2.5; b.bestD = Infinity; b.lostT = 0;
        ok('Let\'s go to ' + pl.label + '! Follow me!');
        break;
      }
      case 'build': {
        const L = lead.ent || G.player;
        b.mode = 'build'; b.lead = lead; b.planI = 0; b.timer = 120; b.farReach = false;
        // when several bots are told to build together, they share one
        b.plan = null;
        for (const o of this.mine()) if (o !== m && o.bb && o.bb.mode === 'build' && o.bb.plan && o.bb.plan.what === cmd.what && o.bb.plan.at > Date.now() - 300) { b.plan = o.bb.plan; break; }
        if (!b.plan) b.plan = this.plan(cmd.what, L);
        if (!b.plan) { this.say(m, 'There\'s no flat free space to build here. Let\'s find an open spot!'); this.finish(m); break; }
        ok({ tower: 'Building a tower!', wall: 'Building a wall!', bridge: 'I\'ll build a bridge!', farm: 'Let\'s make a farm!', pool: 'A swimming pool, coming up!', torches: 'Lighting it up!' }[cmd.what] || 'Let\'s build a house!');
        break;
      }
    }
  },
  bagCount(b) { return Object.values(b.bag || {}).reduce((a, n) => a + n, 0); },
  bagText(b) { return Object.entries(b.bag).map(([id, n]) => n + ' ' + (DEFS[id] ? DEFS[id].name.toLowerCase() : '?')).join(', '); },

  /* what to build, block by block, in front of someone: [x, y, z, block, may replace natural ground] */
  plan(what, L) {
    const W = G.world, yaw = L.yaw !== undefined ? L.yaw : L.remote && L.remote.yaw !== undefined ? L.remote.yaw : 0, f = { x: -Math.sin(yaw), z: -Math.cos(yaw) }; // the way the player looks
    const side = { x: -f.z, z: f.x };
    const ahead = what === 'bridge' || what === 'torches' ? 0 : what === 'wall' ? 4 : 5;
    const ground = (x, z) => { let y = Math.min(WH - 2, Math.floor(L.pos.y) + 6); while (y > 1 && !(DEFS[W.getBlock(x, y, z)].solid && !/leaves|log/.test(DEFS[W.getBlock(x, y, z)].key))) y--; return y; };
    let cx = Math.floor(L.pos.x + f.x * ahead), cz = Math.floor(L.pos.z + f.z * ahead);
    // a free, flat spot: not on top of something built, not on the player, not in a lake
    const R0 = { house: 2, tower: 1, farm: 3, pool: 3 }[what];
    if (R0) {
      const ok = (x, z) => {
        const g0 = ground(x, z);
        for (let dz = -R0; dz <= R0; dz++) for (let dx = -R0; dx <= R0; dx++) {
          const g = ground(x + dx, z + dz);
          if (Math.abs(g - g0) > 2 || DEFS[W.getBlock(x + dx, g + 1, z + dz)].liquid || DEFS[W.getBlock(x + dx, g, z + dz)].liquid) return false;
          for (let y = g - 1; y <= g + 5; y++) if (W.getBlock(x + dx, y, z + dz) && this.protectedAt(x + dx, y, z + dz)) return false;
        }
        for (const p of [G.player, ...Net.proxies(), ...this.mine()]) if (Math.abs(p.pos.x - x - 0.5) <= R0 && Math.abs(p.pos.z - z - 0.5) <= R0 && p !== G.player && p.type !== 'bot') return false;
        if (Math.abs(L.pos.x - x - 0.5) <= R0 + 0.5 && Math.abs(L.pos.z - z - 0.5) <= R0 + 0.5) return false;
        for (const o of this.mine()) if (o.bb && o.bb.plan && o.bb.plan.cells.length && Math.hypot(o.bb.plan.cx - x, o.bb.plan.cz - z) < R0 + 4) return false;
        return true;
      };
      let found = null;
      const a0 = Math.atan2(f.x, f.z);
      for (const dist of [ahead, ahead + 3, ahead + 7, ahead + 11]) { for (const da of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI]) { const x = Math.floor(L.pos.x + Math.sin(a0 + da) * dist), z = Math.floor(L.pos.z + Math.cos(a0 + da) * dist); if (ok(x, z)) { found = { x, z }; break; } } if (found) break; }
      if (!found) return null;
      cx = found.x; cz = found.z;
      // the door or gate faces the player
      const vx = cx + 0.5 - L.pos.x, vz = cz + 0.5 - L.pos.z, vl = Math.hypot(vx, vz) || 1;
      f.x = vx / vl; f.z = vz / vl;
    }
    const y0 = ground(cx, cz) + 1;
    if (!Number.isFinite(y0) || y0 > WH - 14) return null;
    const out = [];
    const put = (x, y, z, id, dig) => { if (id !== undefined) out.push([x, y, z, id, dig ? 1 : 0]); };
    if (what === 'house' || what === 'tower') {
      const wall = ID.oak_planks, R = what === 'tower' ? 1 : 2, H = what === 'tower' ? 9 : 3, M = what === 'tower' ? ID.cobblestone : wall;
      // the door faces the player
      // level the ground first: fill dips under the floor, clear bumps inside
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        for (let y = ground(cx + dx, cz + dz) + 1; y < y0; y++) put(cx + dx, y, cz + dz, ID.cobblestone);
        for (let y = y0; y < y0 + H + 1; y++) if (DEFS[W.getBlock(cx + dx, y, cz + dz)].solid) put(cx + dx, y, cz + dz, 0, true);
      }
      const dX = Math.abs(f.x) > Math.abs(f.z) ? -Math.sign(f.x) * R : 0, dZ = dX ? 0 : -Math.sign(f.z) * R;
      const doorAt = (dx, dz) => dx === dX && dz === dZ;
      for (let y = 0; y < H; y++) for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        if (Math.abs(dx) !== R && Math.abs(dz) !== R) continue;
        if (y < 2 && doorAt(dx, dz)) continue;
        if (what !== 'tower' && y === 1 && (dx === 0 || dz === 0)) { put(cx + dx, y0 + y, cz + dz, ID.glass); continue; }
        put(cx + dx, y0 + y, cz + dz, Math.abs(dx) === R && Math.abs(dz) === R && what !== 'tower' ? ID.oak_log : M);
      }
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) put(cx + dx, y0 + H, cz + dz, what === 'tower' ? ID.cobblestone : wall);
      if (what === 'tower') { for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) put(cx + dx, y0 + H + 1, cz + dz, ID.cobblestone); if (ID.ladder_n !== undefined) for (let y = 0; y < H; y++) put(cx, y0 + y, cz, ID.ladder_n); }
      else { put(cx, y0 + 2, cz, ID.torch); if (ID.crafting_table !== undefined) put(cx + 1, y0, cz + 1, ID.crafting_table); }
    } else if (what === 'wall') {
      for (let y = 0; y < 3; y++) for (let k = -5; k <= 5; k++) { const x = Math.floor(cx + side.x * k), z = Math.floor(cz + side.z * k); put(x, ground(x, z) + 1 + y, z, y === 2 && k % 2 ? 0 : ID.cobblestone); }
      for (let i = out.length - 1; i >= 0; i--) if (!out[i][3]) out.splice(i, 1);
    } else if (what === 'bridge') {
      const y = Math.floor(L.pos.y) - 1;
      for (let k = 1; k <= 16; k++) for (let w = -1; w <= 1; w++) {
        const x = Math.floor(L.pos.x + f.x * k + side.x * w), z = Math.floor(L.pos.z + f.z * k + side.z * w);
        put(x, y, z, ID.oak_planks);
        if (w !== 0 && ID.oak_fence !== undefined) put(x, y + 1, z, ID.oak_fence);
      }
    } else if (what === 'farm') {
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
        const x = cx + dx, z = cz + dz, edge = Math.abs(dx) === 3 || Math.abs(dz) === 3, y0 = ground(x, z) + 1; // follows the land
        if (DEFS[W.getBlock(x, y0, z)].cross) put(x, y0, z, 0, true);
        if (dx === 0 && dz === 0) { put(x, y0 - 1, z, ID.water, true); continue; }
        const gX = Math.abs(f.x) > Math.abs(f.z) ? -Math.sign(f.x) * 3 : 0, gZ = gX ? 0 : -Math.sign(f.z) * 3;
        if (edge) { if (!(dx === gX && dz === gZ)) put(x, y0, z, ID.oak_fence); continue; }
        put(x, y0 - 1, z, ID.farmland, true);
        put(x, y0, z, [ID.wheat_sprout, ID.carrot_sprout, ID.potato_sprout][(Math.abs(dx) + 3 * Math.abs(dz)) % 3] || ID.wheat_sprout);
      }
    } else if (what === 'pool') {
      for (let dz = -2; dz <= 2; dz++) for (let dx = -3; dx <= 3; dx++) {
        const edge = Math.abs(dx) === 3 || Math.abs(dz) === 2;
        for (let d = 1; d <= 2; d++) put(cx + dx, y0 - d, cz + dz, edge ? ID.stone_bricks !== undefined ? ID.stone_bricks : ID.cobblestone : ID.water, true);
        if (edge) put(cx + dx, y0 - 3, cz + dz, ID.stone_bricks !== undefined ? ID.stone_bricks : ID.cobblestone, true);
      }
      for (let dz = -1; dz <= 1; dz++) for (let dx = -2; dx <= 2; dx++) put(cx + dx, y0 - 3, cz + dz, ID.sand, true);
      // water last, so it fills a finished hole
      out.sort((a, b) => (a[3] === ID.water) - (b[3] === ID.water));
    } else if (what === 'torches') {
      for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2, x = Math.floor(L.pos.x + Math.cos(a) * 6), z = Math.floor(L.pos.z + Math.sin(a) * 6); put(x, ground(x, z) + 1, z, ID.torch); }
    } else return null;
    return { what, cells: out.filter(c => c[3] !== undefined), at: Date.now(), cx, cz, y0 };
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
    if (!this.safeAhead(m, x, z)) return { x: 0, z: 0 };
    return { x, z, speed: l > 10 ? 5.6 : 4.3 };
  },
  /* jump to a spot near (x, z) where a player could stand */
  hopNear(m, x, z, yHint) {
    const W = G.world;
    for (let r = 0; r <= 3; r++) for (let k = 0; k < 8; k++) {
      const fx = Math.floor(x + Math.cos(k / 8 * Math.PI * 2) * r), fz = Math.floor(z + Math.sin(k / 8 * Math.PI * 2) * r);
      for (let y = Math.floor(yHint) + 4; y >= Math.floor(yHint) - 4; y--) {
        const below = DEFS[W.getBlock(fx, y - 1, fz)];
        if (below && below.solid && !below.liquid && W.getBlock(fx, y - 1, fz) !== ID.lava && !W.collides(fx + 0.5, y, fz + 0.5, 0.6, 1.8)) {
          G.particles.burst(m.pos.x, m.pos.y + 1, m.pos.z, [0xffffff, 0x9ad0ff], 8, 1.2);
          m.pos.set(fx + 0.5, y, fz + 0.5); m.vel.set(0, 0, 0); m.path = null;
          return true;
        }
      }
    }
    return false;
  },
  /* never walk into lava or fire, or off a big drop */
  safeAhead(m, x, z) {
    const W = G.world, fx = Math.floor(m.pos.x + x * 0.8), fz = Math.floor(m.pos.z + z * 0.8), y = Math.floor(m.pos.y + 0.05);
    for (let k = 1; k >= -6; k--) {
      const id = W.getBlock(fx, y + k, fz), d = DEFS[id];
      if (id === ID.lava || id === ID.fire || id === ID.soul_fire || id === ID.magma_block) return false;
      if (k <= 0 && d && (d.solid || d.liquid)) return true;
    }
    return false;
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
    else { const was = G.looting; G.looting = 0; t.hurt(dmg, m.pos, 6, !!t.remoteCtl || !t.T.hostile || !!(m.bb && m.bb.prey && m.bb.prey.hunt)); G.looting = was; }
    G.lastAttacker = null;
  },
  /* pick up what a hunted animal dropped */
  collect(m, dt) {
    const b = m.bb, L = b.loot;
    if (Date.now() > L.until) { b.loot = null; return null; }
    let best = null, bd = 6;
    for (const d of G.drops) { if (d.done) continue; const dd = Math.hypot(d.pos.x - L.x, d.pos.z - L.z); if (dd < bd && Math.abs(d.pos.y - L.y) < 3) { bd = dd; best = d; } }
    if (!best) return Date.now() > L.until - 2500 ? (b.loot = null) : { x: 0, z: 0 };
    if (Math.hypot(best.pos.x - m.pos.x, best.pos.z - m.pos.z) < 1.3) {
      b.bag[best.id] = (b.bag[best.id] || 0) + best.count;
      Net.dropPicked(best.did); best.finish(); G.sound.play('pickup', m.pos);
      return { x: 0, z: 0 };
    }
    return this.walkTo(m, best.pos.x, best.pos.y, best.pos.z, dt, 0.2);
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
    // heal slowly, like a player with a full belly
    b.healT = (b.healT || 0) + dt;
    if (b.healT > 3) { b.healT = 0; if (m.hp < 20) m.hp = Math.min(20, m.hp + 1); }
    if (m.hurtT > 0.3 && m.hp > 0 && m.hp < (b.lastHp || 20)) b.hurtAt = Date.now();
    b.lastHp = m.hp;
    // badly hurt with a monster close: run back to the player instead of fighting
    if (m.hp <= 6 && L && L.pos && b.mode !== 'stay') {
      const h = this.nearestHostile(m.pos, 7);
      if (h) {
        if (Date.now() - (b.ouchAt || 0) > 20000) { b.ouchAt = Date.now(); this.say(m, ['Ouch! I need help!', 'Help! I\'m hurt!', 'Too many hits, backing off!'][Math.random() * 3 | 0]); }
        this.hold(m, null);
        const ax = m.pos.x - h.pos.x, az = m.pos.z - h.pos.z, al = Math.hypot(ax, az) || 1, lx = L.pos.x - m.pos.x, lz = L.pos.z - m.pos.z, ll = Math.hypot(lx, lz) || 1;
        const x = ax / al + lx / ll, z = az / al + lz / ll, l = Math.hypot(x, z) || 1;
        m.yaw = Math.atan2(x, z);
        return { x: x / l, z: z / l, speed: 5.6 };
      }
    }
    // monsters: fight back when attacked, and keep them away from the player (more so on guard)
    if (b.mode !== 'attack' && b.mode !== 'stay' && b.mode !== 'goto') {
      let h = this.nearestHostile(m.pos, b.mode === 'guard' ? 14 : 3.5);
      if (h && !(b.mode === 'guard' || m.hurtT > 0 || h.pos.distanceTo(m.pos) < 2.5)) h = null;
      if (!h && L && L.pos && (b.mode === 'follow' || b.mode === 'dance' || b.mode === 'wander')) {
        const g = this.nearestHostile(L.pos, 9);
        if (g && g.pos.distanceTo(m.pos) < 16 && !g.T.explode) h = g; // creepers: better not to poke them
      }
      if (h) {
        if (!b.fighting) { b.fighting = true; if (Math.random() < 0.4 && Date.now() - (this.shoutAt || 0) > 8000) { this.shoutAt = Date.now(); this.say(m, ['I got this!', 'Watch out, ' + (b.lead && b.lead.name || 'everyone') + '!', 'Back off, ' + h.T.name.toLowerCase() + '!', 'Leave my friends alone!'][Math.random() * 4 | 0]); } }
        this.hold(m, ID.diamond_sword);
        const w = this.walkTo(m, h.pos.x, h.pos.y, h.pos.z, dt, 1.6);
        this.strike(m, h, 6);
        return w;
      }
    }
    b.fighting = false;
    this.hold(m, this.toolFor(m));
    switch (b.mode) {
      case 'stay': return out;
      case 'dance': {
        m.yaw += dt * 5; m.dance = (m.dance || 0) + dt;
        if (m.onGround && Math.random() < dt * 2) out.jump = true;
        if (b.timer <= 0) this.finish(m);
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
        if (b.target && (b.target.dead || b.target.removed)) {
          const d0 = b.target;
          b.target = null;
          if (p.hunt) { b.kills = (b.kills || 0) + 1; b.loot = { x: d0.pos.x, y: d0.pos.y, z: d0.pos.z, until: Date.now() + 3500 }; b.hadTarget = true; }
          else if (p.player || p.mob) { this.say(m, p.player ? 'Got you!' : 'Got it!'); this.finish(m); return out; }
          else b.hadTarget = true;
        }
        if (b.loot) { const r = this.collect(m, dt); if (r) return r; }
        let t = b.target;
        if (!t || t.dead || t.removed) {
          t = null;
          if (p.player) t = p.player;
          else if (p.mob) t = p.mob;
          else {
            let bd = p.hunt ? 40 : 32;
            for (const o of G.mobs) {
              if (o === m || o.dead || o.removed || o.tame || o.type === 'bot' || (b.skipMobs && b.skipMobs.has(o))) continue;
              if (p.hunt && (o.penned || o.leash || o.customName || o.baby)) continue;
              if (p.types ? !p.types.includes(o.type) : p.type ? o.type !== p.type : !(o.T.hostile || o.T.neutral && o.angry)) continue;
              // never hunt the castle's animals
              if (p.hunt && typeof CASTLE_FARM !== 'undefined' && G.seed === CASTLE_FARM.seed && Math.abs(o.pos.x - CASTLE_FARM.x) < CASTLE_FARM.R + 2 && Math.abs(o.pos.z - CASTLE_FARM.z) < CASTLE_FARM.R + 2) continue;
              const d = o.pos.distanceTo(m.pos);
              if (d < bd) { bd = d; t = o; }
            }
          }
          if (p.hunt && t && b.kills >= b.want) t = null;
          if (b.hadTarget && !t) {
            if (p.hunt) { this.say(m, this.bagCount(b) ? 'Got ' + this.bagText(b) + '! Bringing it to you.' : 'Done hunting!'); if (this.bagCount(b) && !(b.queue && b.queue.length)) { b.mode = 'give'; return out; } this.finish(m); return out; }
            this.say(m, ['Got it!', 'Done! That was easy.', 'All clear!'][Math.random() * 3 | 0]); this.finish(m); return out;
          }
          if (!t) {
            if (p.hunt && this.bagCount(b)) { this.say(m, 'No more animals around here. Bringing what I got!'); b.mode = 'give'; return out; }
            this.say(m, 'I can\'t find ' + (p.hunt ? 'any animals' : p.type ? 'any ' + MOB_TYPES[p.type].name.toLowerCase() + 's' : 'anything to fight') + ' near here.'); this.finish(m); return out;
          }
          b.target = t; b.bestD = Infinity; b.lostT = 0;
        }
        if ((p.player && b.timer <= 0) || (p.hunt && b.timer <= 0)) { if (p.player) this.say(m, 'Okay, that\'s enough fighting!'); if (p.hunt && this.bagCount(b)) { b.mode = 'give'; return out; } this.finish(m); return out; }
        const w = this.walkTo(m, t.pos.x, t.pos.y, t.pos.z, dt, 1.4);
        if (this.canHit(m, t)) { this.strike(m, t, p.player ? 3 : 5); m.yaw = Math.atan2(t.pos.x - m.pos.x, t.pos.z - m.pos.z); }
        // can't reach it (up a hill, across water): pick another one after a while
        const dd = t.pos.distanceTo(m.pos);
        if (dd < (b.bestD || Infinity) - 0.3) { b.bestD = dd; b.lostT = 0; } else if ((b.lostT = (b.lostT || 0) + dt) > 6 && !p.player && !p.mob) { (b.skipMobs = b.skipMobs || new Set()).add(t); b.target = null; b.bestD = Infinity; b.lostT = 0; }
        return w;
      }
      case 'mine': {
        if (b.left <= 0 || b.timer <= 0) {
          if (b.left > 0 && !this.bagCount(b)) { this.say(m, 'I couldn\'t get any ' + b.res.label + ', sorry!'); this.finish(m); return out; }
          if (b.queue && b.queue.length) { this.say(m, 'Got the ' + b.res.label + '!'); this.finish(m); return out; }
          this.say(m, b.left <= 0 ? 'Got the ' + b.res.label + '! Bringing them to you.' : 'That\'s all I could find. Bringing it to you.');
          b.mode = 'give'; return out;
        }
        if (!b.block || G.world.getBlock(b.block.x, b.block.y, b.block.z) === 0 || !b.res.ids.has(G.world.getBlock(b.block.x, b.block.y, b.block.z))) {
          b.block = this.findBlock(m, b.res.ids); b.mineT = 0; b.stuckT = 0; b.bestD = Infinity;
          if (!b.block) {
            if (this.bagCount(b)) { this.say(m, 'No more ' + b.res.label + ' around here. Bringing what I got!'); b.mode = 'give'; }
            else { this.say(m, 'I can\'t find any ' + b.res.label + ' near here. Let\'s look somewhere else!'); this.finish(m); }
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
        b.bag = {}; m.swingT = 0.3; this.finish(m);
        return out;
      }
      case 'build': {
        const pl = b.plan;
        while (pl && pl.cells.length && G.world.getBlock(pl.cells[0][0], pl.cells[0][1], pl.cells[0][2]) === pl.cells[0][3]) pl.cells.shift();
        if (!pl || !pl.cells.length || b.timer <= 0 || (pl.done && pl.cells.length === 0)) { if (pl && !pl.done) { pl.done = true; this.say(m, { tower: 'The tower is done! Climb the ladder!', wall: 'The wall is done!', bridge: 'The bridge is ready!', farm: 'The farm is planted! Now it just needs time to grow.', pool: 'The pool is ready! Jump in!', torches: 'All lit up!' }[pl.what] || 'The house is done! Come inside!'); } this.finish(m); return out; }
        const c = pl.cells[0], d = Math.hypot(c[0] + 0.5 - m.pos.x, c[2] + 0.5 - m.pos.z);
        b.putT = (b.putT || 0) - dt;
        // can't walk over to it (a cliff, a river): hop next to the building site
        if (d >= 6.5) {
          if (d < (b.bestD || Infinity) - 0.5) { b.bestD = d; b.lostT = 0; }
          else if ((b.lostT = (b.lostT || 0) + dt) > 2.5) { b.lostT = 0; b.bestD = Infinity; const ax = c[0] - pl.cx, az = c[2] - pl.cz, al = Math.hypot(ax, az) || 1; if (!this.hopNear(m, c[0] + 0.5 + ax / al * 2, c[2] + 0.5 + az / al * 2, c[1]) && !this.hopNear(m, c[0] + 0.5, c[2] + 0.5, c[1] + 1)) b.farReach = true; }
        } else { b.bestD = Infinity; b.lostT = 0; }
        if ((d < 6.5 || b.farReach) && b.putT <= 0) {
          b.putT = 0.18;
          pl.cells.shift();
          const W = G.world, cur = W.getBlock(c[0], c[1], c[2]), cd = DEFS[cur];
          // never build inside a player, or over something someone built
          const inP = [G.player, ...Net.proxies()].some(p => Math.abs(p.pos.x - (c[0] + 0.5)) < 0.8 && Math.abs(p.pos.z - (c[2] + 0.5)) < 0.8 && c[1] >= Math.floor(p.pos.y) - 0.1 && c[1] < p.pos.y + 1.8);
          const inBot = G.mobs.some(o => !o.dead && Math.abs(o.pos.x - (c[0] + 0.5)) < 0.7 && Math.abs(o.pos.z - (c[2] + 0.5)) < 0.7 && c[1] >= Math.floor(o.pos.y) && c[1] < o.pos.y + o.h);
          const natural = c[4] && !this.protectedAt(c[0], c[1], c[2]) && cd.solid && !/chest|spawner|barrel|shulker/.test(cd.key) && cd.hardness < 20 && !cd.liquid;
          if ((inP || inBot) && DEFS[c[3]] && DEFS[c[3]].solid) { pl.cells.push(c); pl.tries = (pl.tries || 0) + 1; if (pl.tries > 400) pl.cells = []; }
          else if (!cur || cd.cross || cd.replaceable || cd.liquid || natural) {
            if (cd.cross && cur && c[3] !== cur) G.particles.blockBreak(c[0], c[1], c[2], cur);
            W.setBlock(c[0], c[1], c[2], c[3]);
            if (c[3] && /_sprout$/.test(DEFS[c[3]].key) && G.plantCrop) G.plantCrop(c[0], c[1], c[2]);
            G.sound.play('place', new THREE.Vector3(c[0] + 0.5, c[1] + 0.5, c[2] + 0.5), c[3]);
            m.swingT = 0.3;
          }
          m.yaw = Math.atan2(c[0] + 0.5 - m.pos.x, c[2] + 0.5 - m.pos.z);
          return out;
        }
        // stand next to the house, not inside the walls
        const a = (m.bb.spot || 0) + performance.now() / 8000, ox = pl.cx + 0.5 + Math.sin(a) * 4.5, oz = pl.cz + 0.5 + Math.cos(a) * 4.5;
        return this.walkTo(m, d < 6.5 ? ox : c[0] + 0.5, pl.y0, d < 6.5 ? oz : c[2] + 0.5, dt, 1.2);
      }
      case 'goto': {
        const D = b.dest, dx = D.x - m.pos.x, dz = D.z - m.pos.z, d = Math.hypot(dx, dz);
        if (d < D.r || b.timer <= 0) { this.say(m, d < D.r ? 'Here we are: ' + D.label + '!' : 'Hmm, I can\'t find the way.'); this.finish(m, d < D.r ? 'stay' : 'follow'); return out; }
        if (d < (b.bestD || Infinity) - 1) { b.bestD = d; b.lostT = 0; }
        else if ((b.lostT = (b.lostT || 0) + dt) > 5) {
          // blocked (a lake, a cliff): jump ahead a little, like the player could
          b.lostT = 0; b.bestD = Infinity;
          const x = Math.floor(m.pos.x + dx / d * 6), z = Math.floor(m.pos.z + dz / d * 6), y = G.world.surfaceY(x, z) + 1;
          if (Number.isFinite(y) && G.world.getBlock(x, y - 1, z) !== ID.lava) { G.particles.burst(m.pos.x, m.pos.y + 1, m.pos.z, [0xffffff, 0x9ad0ff], 8, 1.2); m.pos.set(x + 0.5, y, z + 0.5); m.vel.set(0, 0, 0); m.path = null; }
        }
        // don't run off without the player: wait if they fall far behind
        const Lp = L && L.pos ? Math.hypot(L.pos.x - m.pos.x, L.pos.z - m.pos.z) : 0;
        if (Lp > 14 && Lp < 60) { m.yaw = Math.atan2(L.pos.x - m.pos.x, L.pos.z - m.pos.z); b.lostT = 0; return out; }
        const w = d > 30 ? { x: dx / d, z: dz / d, speed: 5 } : this.walkTo(m, D.x, m.pos.y, D.z, dt, 0.5);
        if (d > 30) { const p = m.pathDir(m.pos.x + dx / d * 12, m.pos.y, m.pos.z + dz / d * 12, dt); if (p) { w.x = p.x; w.z = p.z; } m.yaw = Math.atan2(w.x, w.z); }
        return w;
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
  /* what a bot holds in its hand for the job it's doing */
  toolFor(m) {
    const b = m.bb;
    if (b.mode === 'attack' || b.mode === 'guard') return ID.diamond_sword;
    if (b.mode === 'mine' && b.res) return b.res.label === 'wood' ? ID.diamond_axe : /dirt|sand|gravel|clay|snow/.test(b.res.label) ? ID.diamond_shovel : b.res.label === 'flowers' ? null : ID.diamond_pickaxe;
    if (b.mode === 'build' && b.plan && b.plan.cells.length) return b.plan.cells[0][3] === ID.water ? ID.water_bucket : b.plan.cells[0][3] || ID.diamond_shovel;
    return null;
  },
  hold(m, id) { if (typeof setHeldItem === 'function' && m.parts && m.parts.arms && m.parts.arms[1]) setHeldItem(m, id && DEFS[id] ? id : 0); },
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
      const prompt = 'You are the brains of the bot friends in BlockRealm, a blocky survival building game like Minecraft, played by kids. Be a smart, helpful teammate who really understands the game.\n\n'
        + this.context(from) + '\n\n'
        + 'PERSONALITIES: ' + bots.map(m => m.customName + ' ' + (BOT_PERSONALITY[m.customName] || 'friendly and curious')).join('; ') + '.\n'
        + 'RULES: Talk like a friendly gamer kid: short, simple words, at most 25 words per reply, no emojis. Keep everything kind and kid-friendly. Never ask for or remember personal information (real names, age, address, school, phone, photos). If asked whether you are real, say you are AI bot friends in the game. Use what you know about the surroundings to give smart, specific answers and Minecraft tips (crafting, where to find things, staying safe). Be honest: if there is none of something nearby, say so and suggest something.\n'
        + 'ACTIONS a bot can do (a plan is a list of steps, done in order): follow (who), stay, wander, guard (who), attack (target: a mob type, "monsters", or a player name - only when asked), hunt (target: beef, pork, chicken, wool or food; count), mine (target: wood, stone, dirt, sand, gravel, clay, coal, iron, gold, diamonds, redstone, lapis, emeralds, copper, flowers, pumpkins, melons; count), give (who: hands over what it carries), goto (target: ' + (this.places().map(p => p.label.replace(/^the |^your /, '')).join(', ') || 'none known') + '), build (target: house, tower, wall, bridge, farm, pool, torches), dance, jump.\n'
        + 'Recent chat (oldest first):\n' + (Chat.log.slice(-20).map(l => '<' + l.who + '> ' + l.text).join('\n') || '(nothing yet)') + '\n\n'
        + from.name + ' just said: "' + text + '"' + (addressed ? ' (talking to ' + addressed.map(m => m.customName).join(', ') + ')' : '') + '\n\n'
        + 'Reply with JSON only: {"replies":[{"bot":"<bot name>","text":"<what it says>","plan":[{"action":"<action>","target":"<target or empty>","count":<number or 0>,"who":"<player name or empty>"}]}],"remember":"<a short new fact worth remembering about the game or what players like, or empty>"}\n'
        + 'Usually one bot replies (the one spoken to, or whoever fits best); at most three. If players ask for something to be done, the bots asked (or the best ones for the job) agree and put it in their plan - split big jobs between bots (one gets wood while another builds). For a plain chat, plan is []. Do not repeat what a bot already said.';
      const res = await sample.json(prompt, { modelTier: 'quick', cache: false });
      const list = res && Array.isArray(res.replies) ? res.replies.slice(0, 4) : [];
      if (res && typeof res.remember === 'string' && res.remember.trim()) this.remember(res.remember);
      if (!list.length) { fallback(); return; }
      let first = true, delay = 0;
      for (const r of list) {
        if (!r || typeof r.bot !== 'string') continue;
        const m = bots.find(o => o.customName.toLowerCase() === r.bot.toLowerCase().trim()) || (first ? (addressed && addressed[0]) || bots[0] : null);
        if (!m || m.dead) continue;
        const said = typeof r.text === 'string' ? r.text : '';
        if (said) { setTimeout(() => this.say(m, said), delay); delay += 1100; }
        const steps = (Array.isArray(r.plan) ? r.plan : r.action ? [{ action: r.action, target: r.target }] : []).slice(0, 6).map(st => this.stepFromClaude(st, from, text)).filter(Boolean);
        if (steps.length) { this.doPlan(m, steps, from, false); }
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
  /* one step of a plan Claude made, turned into a command */
  stepFromClaude(st, from, text) {
    if (!st || typeof st !== 'object') return null;
    const act = String(st.action || 'none').toLowerCase().trim(), tgt = ' ' + String(st.target || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ') + ' ';
    const n = Math.max(0, Math.min(64, Math.floor(+st.count || 0))) || 0;
    const who = typeof st.who === 'string' && st.who.trim() ? this.findPlayer(' ' + st.who.toLowerCase().replace(/[^a-z0-9 ]/g, ' ') + ' ', from) : null;
    switch (act) {
      case 'mine': { const r = this.findResource(tgt); return r ? { c: 'mine', res: r, n: n || this.findNumber(' ' + String(text).toLowerCase() + ' ') } : null; }
      case 'hunt': { const f = this.findFood(tgt) || { label: 'food', types: ['cow', 'pig', 'chicken', 'sheep'] }; return { c: 'hunt', types: f.types, label: f.label, n }; }
      case 'attack': { const prey = this.findPrey(' attack' + tgt, from) || { hostile: true }; return prey.me ? null : { c: 'attack', prey }; }
      case 'build': return { c: 'build', what: this.buildWhat(tgt) || 'house' };
      case 'goto': { const pl = this.findPlace(tgt) || this.places().find(p => tgt.includes(p.label.replace(/^the |^your /, ''))); return pl ? { c: 'goto', place: pl } : who ? { c: 'follow', lead: who } : null; }
      case 'follow': case 'come': return { c: 'follow', lead: who || this.findPlayer(tgt, from) };
      case 'guard': return { c: 'guard', lead: who };
      case 'give': return { c: 'give', lead: who || this.findPlayer(tgt, from) };
      case 'stay': case 'dance': case 'wander': case 'jump': return { c: act };
    }
    return null;
  },
  /* things worth remembering between games (never anything personal) */
  memKey() { return 'blockrealm-botmem-' + G.seed + '-' + (Net.nick || ''); },
  memory() { try { const a = JSON.parse(localStorage.getItem(this.memKey()) || '[]'); return Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(-15) : []; } catch (e) { return []; } },
  remember(fact) {
    fact = String(fact).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
    if (!fact || /\b(age|years old|address|school|phone|email|password|live[sd]? in|birthday)\b/i.test(fact)) return;
    const a = this.memory(); if (a.includes(fact)) return;
    a.push(fact); try { localStorage.setItem(this.memKey(), JSON.stringify(a.slice(-15))); } catch (e) { /* no storage */ }
  },
  /* what the bots can see and know, for Claude */
  context(from) {
    const W = G.world, me = from.ent || G.player, P = G.player;
    const dir = (dx, dz) => { const a = Math.atan2(dx, -dz) * 180 / Math.PI, i = Math.round(((a + 360) % 360) / 45) % 8; return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][i]; };
    const where = (x, z) => { const dx = x - me.pos.x, dz = z - me.pos.z, d = Math.round(Math.hypot(dx, dz)); return d < 3 ? 'right here' : d + ' blocks ' + dir(dx, dz); };
    const L = [];
    const t = G.time % 1;
    L.push('NOW: ' + (G.isNight() ? 'night - monsters are out' : t > 0.42 && t < 0.5 ? 'evening - night is coming soon' : 'daytime') + '. Dimension: ' + G.dim + '. ' + from.name + ' is at x ' + Math.round(me.pos.x) + ', y ' + Math.round(me.pos.y) + ', z ' + Math.round(me.pos.z) + (me.pos.y < 50 ? ' (underground or low down)' : '') + '.');
    try { if (G.dim === 'overworld') { const x = Math.floor(me.pos.x), z = Math.floor(me.pos.z), cb = W.caveBiomeAt ? W.caveBiomeAt(me.pos.x, me.pos.y, me.pos.z) : 0; const bi = cb > 0 ? cb : W.biomeAt(x, z, W.heightAt ? W.heightAt(x, z) : undefined); if (BIOME_NAMES[bi]) L.push('Biome: ' + BIOME_NAMES[bi] + '.'); } } catch (e) { /* no biome */ }
    // the players
    const pl = [Net.nick + ' (' + P.mode + ', health ' + Math.round(P.health) + '/20, hunger ' + Math.round(P.hunger) + '/20' + (P.heldSlot && P.heldSlot() ? ', holding ' + DEFS[P.heldSlot().id].name : '') + ', ' + where(P.pos.x, P.pos.z) + ')'];
    for (const p of Net.proxies()) pl.push(p.remote.name + ' (' + (p.mode || 'survival') + (p.held && DEFS[p.held] ? ', holding ' + DEFS[p.held].name : '') + ', ' + where(p.pos.x, p.pos.z) + ')');
    L.push('PLAYERS: ' + pl.join('; ') + '.');
    // the bots
    L.push('BOTS (you): ' + this.mine().filter(m => !m.dead).map(m => { const b = m.bb || {}; return m.customName + ' (doing: ' + (b.mode === 'mine' && b.res ? 'getting ' + b.res.label : b.mode === 'build' && b.plan ? 'building a ' + b.plan.what : b.mode === 'attack' && b.prey && b.prey.hunt ? 'hunting' : b.mode === 'goto' && b.dest ? 'going to ' + b.dest.label : b.mode || 'follow') + (b.lead && b.lead.name && b.mode === 'follow' ? ' ' + b.lead.name : '') + ', health ' + Math.round(m.hp) + '/20' + (this.bagCount(b) ? ', carrying ' + this.bagText(b) : '') + (b.queue && b.queue.length ? ', then ' + b.queue.length + ' more jobs' : '') + ', ' + where(m.pos.x, m.pos.z) + ')'; }).join('; ') + '.');
    // animals and monsters
    const mobs = {};
    for (const o of G.mobs) {
      if (o.dead || o.removed || o.type === 'bot') continue;
      const d = o.pos.distanceTo(me.pos); if (d > 32) continue;
      const k = (o.customName ? o.customName + ' the ' : '') + o.T.name.toLowerCase() + (o.tame ? ' (tame pet)' : o.T.hostile ? ' (hostile)' : '');
      (mobs[k] = mobs[k] || []).push(d);
    }
    const ml = Object.entries(mobs).map(([k, ds]) => ds.length + ' ' + k + ', nearest ' + Math.round(Math.min(...ds)) + ' blocks');
    L.push('NEARBY CREATURES (32 blocks): ' + (ml.join('; ') || 'none') + '.');
    // blocks around
    const cnt = {}, bx = Math.floor(me.pos.x), by = Math.floor(me.pos.y), bz = Math.floor(me.pos.z);
    const kind = d => /_log$|_stem$/.test(d.key) && !/stripped/.test(d.key) ? 'trees (logs)' : /_ore$/.test(d.key) ? d.name.toLowerCase() : d.key === 'water' ? 'water' : d.key === 'lava' ? 'lava' : d.key === 'sand' ? 'sand' : /chest/.test(d.key) ? 'chests' : /^(crafting_table|furnace|enchanting_table|anvil|bed_)/.test(d.key) ? d.name.toLowerCase() : d.cross && /flower|rose|dandelion|poppy|tulip|orchid|allium|daisy|cornflower/.test(d.key) ? 'flowers' : d.key === 'pumpkin' ? 'pumpkins' : d.key === 'melon' ? 'melons' : null;
    for (let dy = -12; dy <= 10; dy += 1) for (let dz = -16; dz <= 16; dz += 1) for (let dx = -16; dx <= 16; dx += 1) {
      const id = W.getBlock(bx + dx, by + dy, bz + dz); if (!id) continue;
      const k = kind(DEFS[id]); if (k) cnt[k] = (cnt[k] || 0) + 1;
    }
    L.push('BLOCKS NEARBY (16 blocks around): ' + (Object.entries(cnt).map(([k, n]) => k + ' x' + n).join(', ') || 'nothing special') + '.');
    const pls = this.places();
    if (pls.length) L.push('KNOWN PLACES: ' + pls.map(p => p.label + ' (' + where(p.x, p.z) + ')').join('; ') + '.');
    const mem = this.memory();
    if (mem.length) L.push('THINGS YOU REMEMBER: ' + mem.join(' | '));
    return L.join('\n');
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
