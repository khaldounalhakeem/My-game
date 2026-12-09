'use strict';
/* ---------- chat, and bot players that join the game, talk and do what you ask ----------
   Bots are mobs of type 'bot' drawn like players. The device that added them runs them; friends see
   them as puppets like any other pet. Short commands ("follow me", "get wood") work at once; anything
   else is answered by Claude (the sample capability) when the viewer allows it, with simple
   replies when not. */

const BOT_NAMES = ['Max', 'Zoe', 'Leo', 'Mia', 'Sam', 'Ava', 'Ben', 'Ivy', 'Kai', 'Lily'];
const BOT_MAX = 10;
const BOT_PERSONALITY = { Max: 'brave, loves fighting monsters and protecting friends', Zoe: 'funny, tells jokes and silly puns', Leo: 'a master builder, full of building ideas', Mia: 'loves animals and pets, very kind', Sam: 'an explorer who loves caves and finding treasure', Ava: 'a clever miner who knows where every ore hides', Ben: 'a farmer and cook who loves food', Ivy: 'an artist who loves pretty blocks and colors', Kai: 'super fast and loves races and parkour', Lily: 'a calm helper who gives great tips' };
/* going on a trip for something rare: how deep it is, and about how long one takes to find */
const BOT_LEVEL = { diamonds: 9, redstone: 9, lapis: 18, gold: 18, iron: 30, coal: 45, emeralds: 30, copper: 40, ores: 14, 'netherite scrap': 15, netherite: 15, 'ancient debris': 15 };
const BOT_FIND_SECS = { diamonds: 40, emeralds: 60, gold: 20, redstone: 10, lapis: 12, iron: 12, coal: 6, copper: 8, wood: 4, stone: 1, ores: 8, 'netherite scrap': 50, netherite: 50, 'ancient debris': 50 };
const BOT_RARE = /^(diamonds|emeralds|gold|redstone|lapis|netherite|netherite scrap|ancient debris)$/;
const BOT_GROUP_RE = { '#sword': /_sword$/, '#pickaxe': /_pickaxe$/, '#axe': /_axe$/, '#shovel': /_shovel$/, '#hoe': /_hoe$/, '#helmet': /_helmet$/, '#chestplate': /_chestplate$/, '#leggings': /_leggings$/, '#boots': /_boots$/, '#armor': /_(helmet|chestplate|leggings|boots)$/ };
const BOT_STATION = { table: 'crafting_table', furnace: 'furnace', smithing: 'smithing_table' };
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
  /* whose bots: the player account (or, without accounts, the name) */
  who() { return G.acct || Net.nick || ''; },
  storeKey(old) { return 'blockrealm-bots-' + (G.seed !== undefined ? G.seed : 'x') + '-' + (old ? Net.nick || '' : this.who()); },
  names() { try { const a = JSON.parse(localStorage.getItem(this.storeKey()) || localStorage.getItem(this.storeKey(true)) || '[]'); return Array.isArray(a) ? a.filter(n => typeof n === 'string').slice(0, BOT_MAX) : []; } catch (e) { return this.mem || []; } },
  setNames(a) { this.mem = a; try { localStorage.setItem(this.storeKey(), JSON.stringify(a)); } catch (e) { /* no storage */ } },
  mine() { return G.mobs.filter(m => m.type === 'bot' && !m.remoteCtl && !m.removed); },
  /* names of my bots that a friend's game is already running here (and that friend wins the tie) */
  twins() {
    const out = new Set(), me = String(Net.uid || '');
    for (const m of G.mobs) if (m.type === 'bot' && m.remoteCtl && !m.removed && !m.dead && m.customName && String(m.remoteCtl) < me) out.add(m.customName);
    return out;
  },
  all() { return G.mobs.filter(m => m.type === 'bot' && !m.removed && !m.dead); },
  takenNames() {
    const s = new Set(this.all().map(m => m.customName));
    if (Net.peers) for (const rp of Net.peers.values()) if (rp.name) s.add(rp.name);
    s.add(Net.nick);
    return s;
  },
  add(count, from) {
    const have = this.names(), taken = this.takenNames(), out = [];
    for (const n of BOT_NAMES.slice(from || 0).concat(BOT_NAMES.slice(0, from || 0))) { if (have.length + out.length >= Math.min(BOT_MAX, have.length + count)) break; if (!have.includes(n) && !taken.has(n)) out.push(n); }
    for (let i = 1; have.length + out.length < Math.min(BOT_MAX, have.length + count) && i < 99; i++) { const n = 'Bot' + i; if (!have.includes(n) && !taken.has(n)) out.push(n); }
    this.setNames(have.concat(out));
    this.respawnAt = 0;
    this.tick(0, true);
    return out;
  },
  removeAll() {
    for (const m of this.mine()) { G.particles.burst(m.pos.x, m.pos.y + 1, m.pos.z, [0xffffff, 0xdddddd], 12, 1.5); m.removeSilently(); }
    this.setNames([]); this.away = {}; this.bags = {}; this.saveData();
  },
  spawn(name, near, at) {
    const P = near || G.player, a = Math.random() * Math.PI * 2;
    let x = P.pos.x + Math.cos(a) * 3, z = P.pos.z + Math.sin(a) * 3, y = G.world.surfaceY(Math.floor(x), Math.floor(z)) + 1;
    if (!Number.isFinite(y) || Math.abs(y - P.pos.y) > 6) { const s = this.standAt(P.pos.x + Math.cos(a) * 2, P.pos.y, P.pos.z + Math.sin(a) * 2, 2); if (s) { x = s.x; y = s.y; z = s.z; } else { x = P.pos.x; z = P.pos.z; y = P.pos.y; } }
    if (at) { x = at.x; y = at.y; z = at.z; }
    const m = spawnMob('bot', x, y + 0.05, z);
    m.tame = true; m.claimed = true;
    m.setName(name);
    const kept = this.bags && this.bags[name];
    m.bb = { mode: 'follow', lead: null, bag: kept ? kept.bag : {}, special: kept ? kept.special || [] : [], spot: a };
    this.saveBag(m);
    G.particles.burst(x, y + 1, z, [0xffffff, 0x9ad0ff], 14, 1.5);
    return m;
  },
  /* keeps this device's bots in the world (back again a few seconds after one is lost) */
  tick(dt, now) {
    if (G.state !== 'play' || !G.world || !G.player) return;
    this.loadData();
    this.checkT = (this.checkT || 0) - dt;
    if (this.checkT > 0 && !now) return;
    const step = Math.min(3, 1 - this.checkT);
    this.checkT = 1;
    // Nabil asked for five bot friends in his world: they arrive once, by themselves, for whoever plays
    // there (his brother gets his own five, with other names, so they never mix up)
    const nick = Net.nick || '', me = String(this.who()).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!this.gaveFirst && G.seed === 1310457622 && nick && !/^Player\d{3}$/.test(nick) && Date.now() - (G.playSince || 0) > 8000) {
      this.gaveFirst = true;
      const fk = 'blockrealm-bots-first-' + G.seed + (me === 'nabil' ? '' : '-' + me);
      let done = !!this.firstDone; try { done = done || !!localStorage.getItem(fk); localStorage.setItem(fk, '1'); } catch (e) { /* no storage: the world save remembers */ }
      this.firstDone = true;
      if (!done && !this.names().length) {
        const got = this.add(5, me === 'nabil' ? 0 : 5);
        G.ui.message(got.join(', ') + ' joined the game!', 'gold');
        G.ui.message('Press T (or the Chat button) to talk to them. Try "follow me", "get wood", "build a house", "fight zombies" or "dance"!', 'gold');
        setTimeout(() => { const b = this.mine(); b.forEach((m, i) => setTimeout(() => this.say(m, ['Hi ' + nick + '!', 'Hey! What are we doing today?', 'Hello everyone!', 'Hi! I love this world!', 'Let\'s go on an adventure!'][i % 5]), i * 700)); }, 1200);
        return;
      }
    }
    if (this.sample === null && !this.samplePromise) this.getSample(); // find out early whether Claude can answer (asks nothing yet)
    this.social();
    const want = this.names(), P = G.player, W = G.world, rd = W.renderDist * 16 - 8;
    let have = this.mine();
    for (const m of have) if (!want.includes(m.customName)) m.removeSilently();
    // the same bot (same name) is already here from a friend's game (they play with the same bots): only one copy
    // stays - the one of whoever has the smaller id - so 10 bots never turn into 20
    const twin = this.twins();
    for (const m of have) if (twin.has(m.customName) && !m.dead) { this.saveBag(m); m.removeSilently(); }
    if (twin.size) have = this.mine();
    // bots far away (left behind, or off on a trip past the loaded land) carry on out of sight
    if (!P.dead) for (const m of have) if (!m.dead && !m.removed && want.includes(m.customName) && (!W.isLoaded(m.pos.x, m.pos.z) || Math.hypot(m.pos.x - P.pos.x, m.pos.z - P.pos.z) > rd)) this.goAway(m);
    this.awayTick(now ? 0 : Math.max(0, step));
    if (this.dirty || Date.now() - (this.savedAt || 0) > 5000) { this.savedAt = Date.now(); this.saveData(); }
    have = this.mine();
    const missing = want.filter(n => !have.some(m => m.customName === n && !m.dead) && !(this.away && this.away[n]) && !twin.has(n));
    // the ones that came through the portal with you are right behind you
    const along = missing.filter(n => this.comeAlong && this.comeAlong.has(n));
    if (along.length && !P.dead) { for (const n of along) { this.comeAlong.delete(n); const m = this.spawn(n); m.bb.lead = { ent: G.player, peer: null, name: Net.nick }; } return; }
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
    for (const m of bots) if (this.away && this.away[m.customName]) { delete this.away[m.customName]; this.dirty = true; } // it's right here
    const awayN = Object.keys(this.away || {}).filter(n => this.names().includes(n));
    if (!bots.length && !awayN.length) return;
    const low = ' ' + text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ';
    const everyone = / (everyone|everybody|all of you|you all|guys|bots|team) /.test(low);
    let who = bots.filter(m => low.includes(' ' + m.customName.toLowerCase() + ' '));
    let awayWho = awayN.filter(n => low.includes(' ' + n.toLowerCase() + ' ') || everyone);
    const named = who.length > 0 || awayWho.length > 0;
    // bots away on a trip only hear their own name (or "everyone"); so do bots busy far away on one
    if (!named) { who = everyone ? bots : bots.filter(m => !(m.bb && m.bb.trip)); if (!who.length) { who = bots; if (!who.length) awayWho = awayN; } }
    const first = who[0] || (awayWho.length ? this.fake(awayWho[0]) : null);
    if (/ (be quiet|shh+|stop talking|quiet) /.test(low)) { this.quiet = true; if (first) this.say(first, 'Okay, we\'ll be quiet.'); return; }
    if (/ (you can talk|talk again|be loud|stop being quiet) /.test(low)) { this.quiet = false; if (first) this.say(first, 'Yay, we can talk again!'); return; }
    // "the ones with swords defend me, the ones with pickaxes mine stone": each group by what it carries
    if (!named && this.toolGroups(low).length) { this.hearGroups(this.toolGroups(low), bots, from); return; }
    // the order with the names taken out, then cut into steps: "get wood and then build a house"
    let rest = low;
    for (const n of BOT_NAMES.concat(this.names())) rest = rest.split(' ' + n.toLowerCase() + ' ').join(' ');
    rest = rest.replace(/ (everyone|everybody|all of you|you all|guys|bots|team|please|can you|could you|will you|hey|ok|okay|like|um|uh) /g, ' ').replace(/ (everyone|everybody|please|like) /g, ' ').replace(/\s+/g, ' ');
    const parts = rest.split(/ (?:and then|then|after that|and also|and|after) /).map(t => ' ' + t.trim() + ' ').filter(t => t.trim());
    let steps = parts.map(t => this.parse(t, from));
    const question = /\?/.test(text) || /^ (what|why|how|where|who|when|which|do you|are you|is there|did you|have you|tell me) /.test(low);
    const smart = this.claudeReady();
    const clear = steps.length > 0 && steps.every(Boolean) && !question;
    steps = steps.filter(st => !st || st.c !== 'note');
    // "mine 10 diamonds and give them to me": one job, and they come back with it by themselves
    for (let i = 0; i + 1 < steps.length; i++) { const a = steps[i], g = steps[i + 1]; if (a && g && g.c === 'give' && !(g.items && g.items.length) && ['mine', 'hunt', 'craft'].includes(a.c)) { if (a.c === 'craft') a.give = true; else a.bring = true; steps.splice(i + 1, 1); i--; } }
    const job = steps.some(st => st && ['mine', 'hunt', 'build', 'goto', 'craft', 'stairs'].includes(st.c));
    const giveSome = steps.length === 1 && steps[0] && steps[0].c === 'give' && steps[0].items && steps[0].items.length;
    // several bots on one job with a number ("everyone get 10 diamonds"): the number is shared out between them
    const crew = (job || giveSome) && !named && !everyone && who.length ? 1 : who.length + awayWho.length;
    const share = (list, i) => crew < 2 ? list : list.map(st => !st || !(st.c === 'mine' || st.c === 'hunt') || !st.n ? st : st.n >= crew ? Object.assign({}, st, { n: Math.floor(st.n / crew) + (i < st.n % crew ? 1 : 0) }) : i < st.n ? Object.assign({}, st, { n: 1 }) : 'skip').filter(st => st !== 'skip');
    // bots that are away (mining far off, in the Nether...) answer from where they are
    if (awayWho.length) {
      const st = steps.filter(Boolean);
      awayWho.forEach((n, j) => { const mine = share(st, who.length + j); if (mine.length || !st.length) this.awayOrder(n, mine, from, text, smart && !clear); });
      if (!who.length || (named && !bots.some(m => low.includes(' ' + m.customName.toLowerCase() + ' ')))) return;
    }
    if (!who.length) return;
    // a job (get, hunt, build, craft, go somewhere) asked of nobody in particular: one bot does it, or Claude shares it out
    // "give me 10 steak": everyone who has some chips in until there's enough (and someone hunts for the rest)
    if (giveSome && clear && steps[0].items.some(it => it.n > 0) && (!named || everyone || who.length > 1)) { this.shareGive(who, steps[0], from, everyone || who.length > 1); return; }
    if ((job || giveSome) && !named && !everyone) {
      if (smart && job && (steps.length > 1 || / (someone|somebody|anyone|who can|help) /.test(low))) { this.chatter(text, from, null); return; }
      const sp = from.ent || G.player, now = Date.now();
      // crafting or handing something over: the bot that has the things (or was just given them)
      const things = steps.flatMap(st => st && st.c === 'craft' ? [{ key: st.key }] : st && st.items ? st.items : []);
      const hasThings = m => things.reduce((a, it) => a + this.groupIds(it.key).reduce((c, id) => c + this.count(m.bb || { bag: {} }, id), 0), 0);
      const busy = m => (m.bb && m.bb.mode !== 'follow' && m.bb.mode !== 'stay') ? 1 : 0;
      const free = who.slice().sort((a, c) => (hasThings(c) - hasThings(a)) || (((c.bb && c.bb.gotAt) || 0) > now - 120000 ? 1 : 0) - (((a.bb && a.bb.gotAt) || 0) > now - 120000 ? 1 : 0) || (busy(a) - busy(c)) || a.pos.distanceTo(sp.pos) - c.pos.distanceTo(sp.pos));
      who = [free[0]];
    }
    // plain short orders happen right away; anything else is worked out by Claude
    if (clear && (!smart || rest.trim().split(' ').length <= 7 + 4 * (Math.max(1, steps.length) - 1))) {
      if (!steps.length) return;
      who.forEach((m, i) => this.doPlan(m, share(steps, i), from, i === 0 || crew > 1));
      return;
    }
    if (!smart && steps.some(Boolean) && !question) { who.forEach((m, i) => this.doPlan(m, share(steps.filter(Boolean), i), from, i === 0 || crew > 1)); return; }
    this.chatter(text, from, named ? who : null);
  },
  /* groups picked by the tool they carry: [{kind, at, end, cmd}] */
  TOOL_KIND: { sword: 'sword', swords: 'sword', pickaxe: 'pickaxe', pickaxes: 'pickaxe', pick: 'pickaxe', picks: 'pickaxe', axe: 'axe', axes: 'axe', shovel: 'shovel', shovels: 'shovel', bow: 'bow', bows: 'bow', hoe: 'hoe', hoes: 'hoe' },
  toolGroups(low) {
    const T = '(swords?|pickaxes?|picks?|axes?|shovels?|bows?|hoes?)';
    const re = new RegExp(' (?:(?:the ones|those|whoever|the guys|guys|the bots|bots|anyone|everyone|people|ones|whoever has|who ever)(?: who| that| which| with)?(?: got| have| has| had| holding| carrying| are holding| is holding)?(?: a| an| the| their| his| her)? ' + T + '|' + T + ' (?:guys|people|bots|ones|team)|(?:if you have|if you got|you with|those with|the ones with)(?: a| an| the)? ' + T + ')(?= )', 'g');
    const found = []; let mm;
    while ((mm = re.exec(low))) found.push({ kind: this.TOOL_KIND[mm[1] || mm[2] || mm[3]], at: mm.index, end: mm.index + mm[0].length });
    return found.map((g, i) => Object.assign(g, { cmd: ' ' + low.slice(g.end, i + 1 < found.length ? found[i + 1].at : low.length).replace(/^ (and|then|also|go and|should|can|will|please|must|you|to) /, ' ').trim() + ' ' }));
  },
  hasTool(m, kind) {
    const b = m.bb || { bag: {} }, ids = Object.keys(b.bag || {}).filter(id => b.bag[id] > 0).map(Number).concat((b.special || []).map(x => x.id));
    const re = { sword: /_sword$/, pickaxe: /_pickaxe$/, axe: /_axe$/, shovel: /_shovel$/, bow: /^(bow|crossbow)$/, hoe: /_hoe$/ }[kind];
    return ids.some(id => DEFS[id] && re.test(DEFS[id].key));
  },
  hearGroups(groups, bots, from) {
    const used = new Set(), names = { sword: 'swords', pickaxe: 'pickaxes', axe: 'axes', shovel: 'shovels', bow: 'bows', hoe: 'hoes' };
    for (const g of groups) {
      let members = bots.filter(m => !used.has(m) && this.hasTool(m, g.kind));
      if (!members.length) members = bots.filter(m => this.hasTool(m, g.kind)); // someone with two tools does both jobs' first one
      const parts = g.cmd.split(/ (?:and then|then|after that|and) /).map(t => ' ' + t.trim() + ' ').filter(t => t.trim());
      const steps = parts.map(t => this.parse(t, from)).filter(st => st && st.c !== 'note');
      if (!members.length) { const m = bots[0]; if (m) this.say(m, 'Nobody has ' + (g.kind === 'axe' ? 'an axe' : 'a ' + g.kind) + '! Throw one to us (press Q).'); continue; }
      if (!steps.length) { this.say(members[0], 'We have the ' + names[g.kind] + ', but what should we do?'); continue; }
      members.forEach((m, i) => {
        used.add(m);
        const n = members.length, mine = steps.map(st => !(st.c === 'mine' || st.c === 'hunt') || !st.n ? st : st.n >= n ? Object.assign({}, st, { n: Math.floor(st.n / n) + (i < st.n % n ? 1 : 0) }) : i < st.n ? Object.assign({}, st, { n: 1 }) : null).filter(Boolean);
        if (mine.length) this.doPlan(m, mine, from, i === 0);
      });
    }
  },
  /* hand over a number of things from several bots: each gives what it has until there's enough */
  shareGive(who, st, from, all) {
    const sp = from.ent || G.player, plan = new Map(), short = [];
    const add = (m, it) => { if (!plan.has(m)) plan.set(m, []); plan.get(m).push(it); };
    for (const it of st.items) {
      const cnt = m => this.groupIds(it.key).reduce((c, id) => c + this.count(m.bb || { bag: {} }, id), 0);
      const has = who.filter(m => cnt(m) > 0).sort((a, c) => cnt(c) - cnt(a) || a.pos.distanceTo(sp.pos) - c.pos.distanceTo(sp.pos));
      if (!it.n) { for (const m of all ? has : has.slice(0, 1)) add(m, { key: it.key, n: 0 }); if (!has.length) short.push({ key: it.key, n: 0, have: 0 }); continue; }
      let left = it.n;
      for (const m of has) { if (left <= 0) break; const k = Math.min(left, cnt(m)); add(m, { key: it.key, n: k }); left -= k; }
      if (left > 0) short.push({ key: it.key, n: left, have: it.n - left });
    }
    let first = true;
    for (const [m, items] of plan) { this.doPlan(m, [{ c: 'give', lead: st.lead, items }], from, first); first = false; }
    for (const s of short) {
      const name = this.keyText(s.key, s.n || 2), meat = this.MEAT[s.key];
      const free = who.filter(m => !plan.has(m) && !(m.bb && m.bb.trip)).sort((a, c) => a.pos.distanceTo(sp.pos) - c.pos.distanceTo(sp.pos))[0] || who.find(m => !(m.bb && m.bb.trip)) || who[0];
      if (!free) continue;
      if (meat && s.n) {
        // food: go and get the rest (and cook it)
        this.say(free, (s.have ? 'That\'s all we had. ' : 'None of us has any. ') + 'I\'ll go hunt for ' + s.n + ' more!');
        const after = plan.get(free); plan.delete(free);
        this.doPlan(free, [...(after ? [{ c: 'give', lead: st.lead, items: after }] : []), { c: 'hunt', types: [meat[0]], label: meat[2], n: s.n, meat: meat[1], cook: meat[1] !== s.key ? s.key : null, quiet: true }], from, false);
      } else this.say(free, s.have ? 'We only had ' + this.keyText(s.key, s.have) + ', sorry!' : 'None of us has ' + this.keyText(s.key, 0) + '.' + (BOT_RARE.test(s.key.replace(/_/g, ' ')) || this.findResource(' ' + s.key.replace(/_/g, ' ') + ' ') ? ' Want us to go get some?' : ''));
    }
  },
  /* food you can hunt for: [animal, raw meat, what to call it] */
  MEAT: { steak: ['cow', 'beef', 'beef'], beef: ['cow', 'beef', 'beef'], cooked_porkchop: ['pig', 'porkchop', 'pork'], porkchop: ['pig', 'porkchop', 'pork'], cooked_chicken: ['chicken', 'chicken', 'chicken'], chicken: ['chicken', 'chicken', 'chicken'], cooked_mutton: ['sheep', 'mutton', 'wool'], mutton: ['sheep', 'mutton', 'wool'] },
  claudeReady() { return !!this.sample && !this.noClaude && Date.now() > (this.waitUntil || 0); },
  /* a list of things to do, one after the other */
  doPlan(m, steps, from, first) {
    const b = m.bb || (m.bb = { mode: 'follow', bag: {} });
    steps = steps.filter(st => st && st.c !== 'note');
    if (!steps.length) return;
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
    // stuck down a cave: "build me stairs to go up", "dig a way out"
    if (has(/ (stairs|staircase|steps|way up|way out|get me out|get us out|dig up|dig me up|i m stuck|im stuck|tunnel up) /) && !has(/ (craft|down|downstairs) /) && !this.findItems(low).some(it => /_stairs$/.test(it.key))) return { c: 'stairs' };
    if (has(/ use (the |a |your |my )?(smithing table|crafting table|furnace|table) /) && !has(/ (craft|make|smith|upgrade|smelt|cook|forge|create|turn) /)) return { c: 'note' };
    // "smelt this", "cook it", "smelt everything": whatever it carries that goes in a furnace (food first)
    if (has(/ (smelt|smelt it|smell|cook|roast|burn) (this|it|that|these|them|those|everything|all|my stuff|your stuff|the stuff|stuff|what you have|the food|the meat|meat|food) /) && !this.findItems(low).some(it => it.key[0] !== '#' && SMELT[ID[it.key]])) return { c: 'smeltAny', give: true };
    // crafting: "craft a diamond pickaxe", "make a netherite pickaxe", "smelt the debris"
    if (has(/ (craft|make|smith|upgrade|smelt|cook|forge|create|turn) /) && !this.buildWhat(low)) {
      const t = this.craftTarget(low);
      if (t) return { c: 'craft', key: t.key, n: t.n, all: t.all, give: has(/ (for me|give|bring|me a|me an|me some|me the|me \d+) /) };
    }
    const items = this.findItems(low), gear = items.some(it => { if (BOT_GROUP_RE[it.key]) return true; const d = DEFS[ID[it.key]]; return d && ((d.tool && typeof d.tool === 'object') || d.armor || /_sword$/.test(d.key)); });
    if (has(/ (give|hand|drop|throw) /) || (has(/ bring (me|us|it|them|everything|what|all) /) && (gear || !(this.findResource(low) || this.findFood(low))))) return { c: 'give', lead: this.findPlayer(low, from), items };
    if (has(/ (what do you have|what did you get|inventory|your stuff|show me) /)) return { c: 'bag' };
    if (has(/ (build|make|dig) /) && this.buildWhat(low)) return { c: 'build', what: this.buildWhat(low) };
    if (has(/ (light|torches|torch) /) && has(/ (light|put|place|torches) /)) return { c: 'build', what: 'torches' };
    const res0 = this.findResource(low);
    if (res0 && !gear && has(/ (bring|fetch|get me|for me) /)) return { c: 'mine', res: res0, n: this.findNumber(low), bring: true, trip: has(/ (go|explore|trip|adventure) /) };
    const food = this.findFood(low);
    if (food && has(/ (get|hunt|find|bring|catch|collect|gather|kill|need|want|hungry) /)) return { c: 'hunt', types: food.types, label: food.label, n: this.findNumber(low) };
    if (has(/ hungry /)) return { c: 'hunt', types: ['cow', 'pig', 'chicken', 'sheep'], label: 'food', n: 0 };
    const place = this.findPlace(low);
    if (place && has(/ (go|take|walk|run|come|lead|show|head) /)) return { c: 'goto', place };
    const prey = this.findPrey(low, from);
    if (has(/ (attack|kill|fight|hit|punch|get rid of) /) && prey) return { c: 'attack', prey };
    if (has(/ (guard|protect|defend|keep me safe|save me|help me fight) /)) return { c: 'guard' };
    const res = this.findResource(low);
    if (res && !gear && has(/ (mine|get|collect|chop|dig|find|gather|bring|cut|farm|search|look for) /)) return { c: 'mine', res, n: this.findNumber(low), trip: has(/ (go|explore|trip|adventure) /), bring: has(/ (bring|for me) /) };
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
    if (typeof CASTLE !== 'undefined' && G.seed === CASTLE.seed && G.dim === 'overworld') {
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
    [/ (netherite scrap|netherite scraps|scrap|scraps) /, 'netherite scrap', d => d.key === 'ancient_debris'],
    [/ (ancient debris|debris) /, 'ancient debris', d => d.key === 'ancient_debris'],
    [/ (netherite|netherite ingot|netherite ingots|netherites) /, 'netherite', d => d.key === 'ancient_debris'],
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
      return ids.size ? { label, ids, nether: /netherite|debris/.test(label) } : null;
    }
    return null;
  },

  /* start doing a command */
  doCmd(m, cmd, from, first) {
    const b = m.bb || (m.bb = { mode: 'follow', bag: {} });
    const ok = (t) => { if (first || Math.random() < 0.35) this.say(m, t); };
    const lead = { ent: from.ent, peer: from.peer, name: from.name };
    // just asking (what it has, a jump, or something it can't give) doesn't stop the job it's doing
    const busy = { timer: b.timer, block: b.block };
    const keepJob = () => { b.timer = busy.timer; b.block = busy.block; };
    if (cmd.c === 'bag' || cmd.c === 'jump' || cmd.c === 'note') { if (cmd.c === 'jump') b.jumps = 3; if (cmd.c === 'bag') { const g = this.gear(m); this.say(m, (this.bagCount(b) ? 'I have ' + this.bagText(b) + '.' : 'My pockets are empty.') + ' I\'m using ' + this.itemText(g.pick, 1) + ' and ' + this.itemText(g.sword, 1) + '.'); } if (b.queue && b.queue.length && !['mine', 'build', 'craft', 'attack', 'give', 'goto', 'portal', 'return'].includes(b.mode)) this.finish(m, b.mode); return; }
    b.timer = 0; b.block = null; b.stuckT = 0; b.followBest = Infinity; b.followStuck = 0; b.meat = null;
    // deep in a mine with something to hand over: walk back out the way it came first
    const backFirst = () => {
      const Lb = this.leader(b);
      if (b.crumbs && b.crumbs.length > 1 && Lb && Lb.pos && (Math.hypot(Lb.pos.x - m.pos.x, Lb.pos.z - m.pos.z) > 14 || m.pos.y < Lb.pos.y - 4)) { b.mode = 'return'; b.path = b.crumbs.slice().reverse(); b.crumbs = null; b.bestD = Infinity; b.lostT = 0; b.wantGive = true; b.trip = null; }
    };
    switch (cmd.c) {
      case 'stay': b.mode = 'stay'; ok(['Okay, I\'ll stay here.', 'Staying!', 'Not moving!'][Math.random() * 3 | 0]); break;
      case 'follow': {
        b.lead = cmd.lead || lead;
        const Lf = this.leader(b), far = Lf && Lf.pos ? Math.hypot(Lf.pos.x - m.pos.x, Lf.pos.z - m.pos.z) : 0;
        // called back from a trip: walk back the way it came (out of the mine), then bring what it found
        if (b.crumbs && b.crumbs.length > 1 && Lf && Lf.pos && (far > 14 || m.pos.y < Lf.pos.y - 4)) {
          b.mode = 'return'; b.path = b.crumbs.slice().reverse(); b.crumbs = null; b.bestD = Infinity; b.lostT = 0;
          ok(['Coming back!', 'On my way back!', 'Coming! I\'ll walk back.'][Math.random() * 3 | 0]);
        } else { b.mode = 'follow'; ok(cmd.lead && cmd.lead.name !== from.name ? 'Following ' + cmd.lead.name + '!' : ['Coming!', 'Right behind you!', 'On my way!'][Math.random() * 3 | 0]); }
        if (b.trip && b.trip.got && this.count(b, b.trip.got) > 0 && !b.giveItems) b.giveItems = [{ key: DEFS[b.trip.got].key, n: this.count(b, b.trip.got) }];
        if (b.giveItems && b.mode === 'follow') b.mode = 'give';
        if (b.mode === 'return' && b.giveItems) b.wantGive = true;
        b.trip = null;
        break;
      }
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
      case 'mine': {
        const res = cmd.res, want = cmd.n || (BOT_RARE.test(res.label) ? (res.nether ? 2 : 3) : 8), prod = this.product(res);
        b.lead = lead; b.res = res; b.left = want; b.bring = !!cmd.bring; b.trip = null; b.block = null; b.scanned = false; b.skip = null;
        // already carrying enough: just hand it over
        if (cmd.bring && prod && this.count(b, prod) >= want) { b.giveItems = [{ key: DEFS[prod].key, n: want }]; b.mode = 'give'; ok('I already have ' + this.itemText(prod, want) + '! Here you go.'); break; }
        if (res.nether && G.dim !== 'nether') { this.startNether(m, want, ok); break; }
        if (!this.canMineAny(m, res)) { this.say(m, 'I need a better pickaxe for ' + res.label + '! Throw me ' + (res.nether ? 'a diamond or netherite pickaxe.' : 'an iron or diamond pickaxe.')); this.finish(m); break; }
        b.mode = 'mine'; b.timer = 120;
        if (cmd.trip || BOT_RARE.test(res.label)) {
          // a real trip: off on its own, digging down and along until it finds them (call it to come back)
          const L0 = lead.ent || G.player, a = L0 && L0.pos ? Math.atan2(m.pos.x - L0.pos.x, m.pos.z - L0.pos.z) : Math.random() * 6.28;
          b.trip = { level: BOT_LEVEL[res.label] !== undefined ? BOT_LEVEL[res.label] : null, dir: Math.round(a / (Math.PI / 2)) * (Math.PI / 2), sx: m.pos.x, sz: m.pos.z, legT: 0, got: prod };
          b.crumbs = [[m.pos.x, m.pos.y, m.pos.z]]; b.timer = 600;
          ok(['Okay! I\'m going to find ' + want + ' ' + res.label + '. Call me if you need me!', 'On it! Off to find ' + res.label + '. Say "' + m.customName + ' come back" when you want me.', 'Adventure time! I\'ll go find ' + want + ' ' + res.label + '.'][Math.random() * 3 | 0]);
        } else ok('Okay, I\'ll get ' + b.left + ' ' + res.label + '!');
        break;
      }
      case 'give': {
        b.lead = cmd.lead || lead;
        if (cmd.items && cmd.items.length) {
          const have = cmd.items.filter(it => this.groupIds(it.key).some(id => this.count(b, id) > 0));
          if (!have.length) { keepJob(); this.say(m, 'I don\'t have ' + cmd.items.map(it => this.keyText(it.key, 0)).join(' or ') + '.' + (this.bagCount(b) ? ' I have ' + this.bagText(b) + '.' : '')); break; }
          b.giveItems = have; b.mode = 'give'; backFirst(); ok(b.mode === 'return' ? 'Coming! I\'ll bring ' + (have.length > 1 ? 'them' : 'it') + '.' : 'Here you go!'); break;
        }
        b.giveItems = null;
        if (this.bagCount(b)) { b.mode = 'give'; backFirst(); ok(b.mode === 'return' ? 'Coming back with everything!' : 'Here you go!'); } else { keepJob(); this.say(m, 'I don\'t have anything yet. Ask me to get something, or throw me things!'); }
        break;
      }
      case 'bag': { const g = this.gear(m); this.say(m, (this.bagCount(b) ? 'I have ' + this.bagText(b) + '.' : 'My pockets are empty.') + ' I\'m using ' + this.itemText(g.pick, 1) + ' and ' + this.itemText(g.sword, 1) + '.'); break; }
      case 'craft': {
        b.lead = lead;
        let n = cmd.n || 1;
        if (cmd.all) { const inp = this.smeltInput(cmd.key, b); n = inp ? Math.max(1, this.count(b, inp)) : 1; }
        // food cooks right away on its campfire (no furnace, no coal, no waiting)
        { const oid = ID[cmd.key], raw = oid !== undefined && DEFS[oid] && DEFS[oid].food ? this.smeltInput(cmd.key, b) : null;
          if (raw) {
            const k = Math.min(this.count(b, raw), Math.max(n, cmd.all ? 999 : n));
            this.take(b, raw, k); this.addItem(m, oid, k);
            G.particles.burst(m.pos.x, m.pos.y + 0.6, m.pos.z, [0xff8a1a, 0xffd04a, 0x555555], 10, 1.2);
            if (cmd.give) { this.say(m, 'I cooked ' + this.itemText(oid, k) + ' on my campfire! Here you go!'); b.giveItems = [{ key: cmd.key, n: this.count(b, oid) }]; b.mode = 'give'; }
            else { this.say(m, 'I cooked ' + this.itemText(oid, k) + ' on my campfire! Say "give me the ' + DEFS[oid].name.toLowerCase() + '" when you want it.'); this.finish(m); }
            break;
          } }
        const pl = this.craftPlan(m, cmd.key, n);
        const name = this.keyText(cmd.key, n);
        if (!pl.steps) {
          const miss = Object.entries(pl.miss || {}).map(([k, c]) => this.keyText(k, c));
          this.say(m, miss.length ? 'To make ' + name + ' I need ' + miss.join(' and ') + '. Throw them to me (press Q)!' : 'I don\'t know how to make that.');
          this.finish(m); break;
        }
        b.mode = 'craft'; b.craft = { key: cmd.key, n, steps: pl.steps, i: 0, t: 0, placed: [], at: {}, give: !!cmd.give }; b.timer = 120;
        const st = new Set(pl.steps.map(x => x.r.st).filter(Boolean));
        ok(st.has('smithing') ? 'To the smithing table! Making ' + name + '.' : st.has('furnace') ? 'Okay, smelting ' + name + '!' : 'Okay, crafting ' + name + '!');
        break;
      }
      case 'smeltAny': {
        // food first, then ores and the rest
        const ids = Object.keys(b.bag).map(Number).filter(id => b.bag[id] > 0 && SMELT[id]);
        const food = id => DEFS[SMELT[id][0]] && DEFS[SMELT[id][0]].food ? 0 : 1;
        ids.sort((a, c) => food(a) - food(c));
        if (!ids.length) {
          const P = G.player, held = P.heldSlot && P.heldSlot();
          this.say(m, held && SMELT[held.id] ? 'Throw me the ' + DEFS[held.id].name.toLowerCase() + ' first (press Q), then I\'ll smelt it!' : 'I don\'t have anything to smelt. Throw it to me first (press Q)!');
          this.finish(m); break;
        }
        const id = ids[0], outKey = DEFS[SMELT[id][0]].key;
        this.doCmd(m, { c: 'craft', key: outKey, n: this.count(b, id), give: cmd.give !== false }, from, first);
        break;
      }
      case 'note': this.finish(m); break;
      case 'hunt': {
        b.mode = 'attack'; b.prey = { types: cmd.types, hunt: true }; b.lead = lead; b.target = null; b.hadTarget = false; b.loot = null; b.timer = 90; b.skipMobs = null; b.bestD = Infinity; b.lostT = 0;
        b.kills = 0; b.want = cmd.n || 3; b.huntLabel = cmd.label;
        if (cmd.meat && ID[cmd.meat] !== undefined) { b.meat = cmd.meat; b.meatN = cmd.n || 3; b.cook = cmd.cook && ID[cmd.cook] !== undefined ? cmd.cook : null; b.want = 99; }
        if (!cmd.quiet) ok(cmd.label === 'food' ? 'I\'ll go hunt for some food!' : 'Okay, getting ' + cmd.label + '!');
        break;
      }
      case 'goto': {
        const pl = cmd.place, d = Math.hypot(pl.x - m.pos.x, pl.z - m.pos.z);
        if (d > 400) { this.say(m, pl.label[0].toUpperCase() + pl.label.slice(1) + ' is too far away to walk to!'); this.finish(m); return; }
        b.mode = 'goto'; b.dest = pl; b.lead = lead; b.timer = 20 + d / 2.5; b.bestD = Infinity; b.lostT = 0;
        ok('Let\'s go to ' + pl.label + '! Follow me!');
        break;
      }
      case 'stairs': {
        const L = lead.ent || G.player;
        // several bots told: each digs its own staircase, a different way up
        const others = this.mine().filter(o => o !== m && !o.dead && o.bb && o.bb.mode === 'stairs' && o.bb.stairs);
        const yaw = L.yaw !== undefined ? L.yaw : L.remote && L.remote.yaw !== undefined ? L.remote.yaw : 0, x = Math.floor(L.pos.x), y = Math.floor(L.pos.y + 0.01), z = Math.floor(L.pos.z);
        if (this.skyAbove(x, y, z)) { this.say(m, 'You can already see the sky from there! Just walk up.'); this.finish(m); break; }
        const st = this.stairsPlan(x, y, z, yaw, new Set(others.filter(o => Math.abs(o.bb.stairs.x - x) + Math.abs(o.bb.stairs.z - z) < 4).map(o => o.bb.stairs.ax + ',' + o.bb.stairs.az)));
        if (!st && others.length) {
          // no other way up left: help dig one of the staircases (the one with the fewest diggers)
          const crew = o => this.mine().filter(q => q.bb && q.bb.stairs === o.bb.stairs).length, buddy = others.slice().sort((a, c) => crew(a) - crew(c))[0];
          b.mode = 'stairs'; b.lead = lead; b.stairs = buddy.bb.stairs; b.timer = 900; b.digT = 0; b.bestD = Infinity; b.lostT = 0;
          ok(['I\'ll help ' + buddy.customName + ' dig!', 'Helping ' + buddy.customName + ' with the stairs!'][Math.random() * 2 | 0]); break;
        }
        if (!st) { this.say(m, 'I can\'t dig a safe way up from here (water or lava, or someone built above us). Let\'s try another spot!'); this.finish(m); break; }
        b.mode = 'stairs'; b.lead = lead; b.stairs = st; b.timer = 900; b.digT = 0; b.bestD = Infinity; b.lostT = 0;
        ok(['Okay! I\'ll dig stairs up to the surface. Follow me!', 'Stairs coming up! Stay right behind me.', 'On it! Digging a way up, ' + st.steps + ' steps.'][Math.random() * 3 | 0]);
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
  bagCount(b) { return Object.values(b.bag || {}).reduce((a, n) => a + n, 0) + (b.special || []).reduce((a, x) => a + x.count, 0); },
  bagText(b) {
    const t = {}; for (const [id, n] of Object.entries(b.bag || {})) t[id] = (t[id] || 0) + n; for (const x of b.special || []) t[x.id] = (t[x.id] || 0) + x.count;
    return Object.entries(t).map(([id, n]) => this.itemText(+id, n)).join(', ');
  },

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
    if (keep) for (const [did, n] of getDrops(def, Math.random)) if (DEFS[did]) { this.addItem(m, did, n); if (m.bb.res && m.bb.res.ids.has(id)) m.bb.left -= n; }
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
    if (!b.bag) b.bag = {};
    // things thrown to it, things on the ground while working, and the way back from a trip
    this.pickup(m, dt);
    if (b.thankAt && Date.now() > b.thankAt) this.thank(m);
    if (b.trip && !b.trip.done && b.mode === 'mine') this.crumb(m);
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
        const ax = m.pos.x - h.pos.x, az = m.pos.z - h.pos.z, al = Math.hypot(ax, az) || 1, far = b.trip || L.pos.distanceTo(m.pos) > 40, lx = far ? 0 : L.pos.x - m.pos.x, lz = far ? 0 : L.pos.z - m.pos.z, ll = Math.hypot(lx, lz) || 1;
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
        this.hold(m, this.gear(m).sword);
        const w = this.walkTo(m, h.pos.x, h.pos.y, h.pos.z, dt, 1.6);
        this.strike(m, h, this.swordDmg(m));
        return w;
      }
    }
    b.fighting = false;
    this.hold(m, this.toolFor(m));
    // go and catch something thrown to it
    if (b.seek && !b.seek.done && b.mode !== 'attack') {
      const d = b.seek;
      if (Math.hypot(d.pos.x - m.pos.x, d.pos.z - m.pos.z) < 1.2 && Math.abs(d.pos.y - m.pos.y) < 2) this.grab(m, d);
      else return this.walkTo(m, d.pos.x, d.pos.y, d.pos.z, dt, 0.2);
    }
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
          if (p.hunt && t && (b.meat ? this.count(b, ID[b.meat]) + (b.cook ? this.count(b, ID[b.cook]) : 0) >= b.meatN : b.kills >= b.want)) t = null;
          if (b.hadTarget && !t) {
            if (p.hunt) { this.say(m, this.bagCount(b) ? 'Got ' + this.bagText(b) + '! Bringing it to you.' : 'Done hunting!'); if (this.bagCount(b) && !(b.queue && b.queue.length)) { b.mode = 'give'; return out; } this.finish(m); return out; }
            this.say(m, ['Got it!', 'Done! That was easy.', 'All clear!'][Math.random() * 3 | 0]); this.finish(m); return out;
          }
          if (!t) {
            const foodN = Object.keys(b.bag).reduce((a, id) => a + (DEFS[id] && (DEFS[id].food || /^(beef|porkchop|chicken|mutton|leather|feather|white_wool)$/.test(DEFS[id].key)) ? b.bag[id] : 0), 0);
            if (p.hunt && foodN) { this.say(m, 'No more animals around here. Bringing what I got!'); b.giveItems = Object.keys(b.bag).filter(id => DEFS[id] && DEFS[id].food).map(id => ({ key: DEFS[id].key, n: b.bag[id] })); if (!b.giveItems.length) b.giveItems = null; b.mode = 'give'; return out; }
            if (p.hunt) {
              // nothing to hunt here: off alone to find some, cook it, and come back with it
              const ty = (p.types || [])[0], cooked = b.cook || { cow: 'steak', pig: 'cooked_porkchop', chicken: 'cooked_chicken', sheep: 'cooked_mutton' }[ty] || 'steak';
              const want = Math.max(1, b.meatN || (b.want && b.want < 99 ? b.want : 0) || 3);
              b.ft = { key: cooked, n: want, types: p.types || ['cow', 'pig', 'chicken', 'sheep'], t: 0, dir: Math.random() * 6.283, sx: m.pos.x, sz: m.pos.z };
              b.mode = 'foodtrip'; b.target = null;
              this.say(m, ['There are no animals around here. I\'ll go find some by myself!', 'No animals here! I\'ll go hunting far away and come back with food.'][Math.random() * 2 | 0]);
              return out;
            }
            this.say(m, 'I can\'t find ' + (p.type ? 'any ' + MOB_TYPES[p.type].name.toLowerCase() + 's' : 'anything to fight') + ' near here.'); this.finish(m); return out;
          }
          b.target = t; b.bestD = Infinity; b.lostT = 0;
        }
        if ((p.player && b.timer <= 0) || (p.hunt && b.timer <= 0)) { if (p.player) this.say(m, 'Okay, that\'s enough fighting!'); if (p.hunt && this.bagCount(b)) { b.mode = 'give'; return out; } this.finish(m); return out; }
        const w = this.walkTo(m, t.pos.x, t.pos.y, t.pos.z, dt, 1.4);
        if (this.canHit(m, t)) { this.strike(m, t, p.player ? 3 : this.swordDmg(m)); m.yaw = Math.atan2(t.pos.x - m.pos.x, t.pos.z - m.pos.z); }
        // can't reach it (up a hill, across water): pick another one after a while
        const dd = t.pos.distanceTo(m.pos);
        if (dd < (b.bestD || Infinity) - 0.3) { b.bestD = dd; b.lostT = 0; } else if ((b.lostT = (b.lostT || 0) + dt) > 6 && !p.player && !p.mob) { (b.skipMobs = b.skipMobs || new Set()).add(t); b.target = null; b.bestD = Infinity; b.lostT = 0; }
        return w;
      }
      case 'mine': {
        if ((b.left <= 0 || b.timer <= 0) && b.trip) { this.tripDone(m); return out; }
        if (b.left <= 0 || b.timer <= 0) {
          if (b.left > 0 && !this.bagCount(b)) { this.say(m, 'I couldn\'t get any ' + b.res.label + ', sorry!'); this.finish(m); return out; }
          if (b.queue && b.queue.length) { this.say(m, 'Got the ' + b.res.label + '!'); this.finish(m); return out; }
          this.say(m, b.left <= 0 ? 'Got the ' + b.res.label + '! Bringing them to you.' : 'That\'s all I could find. Bringing it to you.');
          b.mode = 'give'; return out;
        }
        if (b.block && (G.world.getBlock(b.block.x, b.block.y, b.block.z) === 0 || !b.res.ids.has(G.world.getBlock(b.block.x, b.block.y, b.block.z)))) b.block = null;
        if (!b.block) {
          b.scanT = (b.scanT || 0) - dt;
          if (!b.trip || !b.scanned || b.scanT <= 0) {
            b.block = b.trip && b.scanned ? this.findNear(m, b.res.ids, b.trip.level === null ? 10 : 5) : this.findBlock(m, b.res.ids);
            b.scanned = true; b.scanT = b.trip && b.trip.level === null ? 2 : 0.8; b.mineT = 0; b.stuckT = 0; b.bestD = Infinity; b.lostT = 0;
            if (b.block && !this.canMine(m, G.world.getBlock(b.block.x, b.block.y, b.block.z))) {
              (b.skip = b.skip || new Set()).add(b.block.x + ',' + b.block.y + ',' + b.block.z); b.block = null;
              if (!b.toldTier) { b.toldTier = true; this.say(m, 'I need a better pickaxe for that! Throw me one?'); }
            }
          }
          if (!b.block && b.trip) return this.seek(m, dt);
          if (!b.block) {
            if (this.bagCount(b)) { this.say(m, 'No more ' + b.res.label + ' around here. Bringing what I got!'); b.mode = 'give'; }
            else {
              // none near here: off alone to find some (and bring it back)
              this.say(m, 'There\'s no ' + b.res.label + ' around here. I\'ll go find some by myself!');
              const q = b.queue; this.doCmd(m, { c: 'mine', res: b.res, n: b.left > 0 ? b.left : 0, trip: true, bring: true }, b.lead || b.from || { ent: G.player, peer: null, name: Net.nick }, false); b.queue = q;
            }
            return out;
          }
        }
        const t = b.block, cx = t.x + 0.5, cy = t.y + 0.5, cz = t.z + 0.5;
        const reach = Math.hypot(cx - m.pos.x, cy - (m.pos.y + 1.5), cz - m.pos.z);
        if (reach < 4.6) {
          m.yaw = Math.atan2(cx - m.pos.x, cz - m.pos.z);
          b.mineT = (b.mineT || 0) + dt;
          if (Math.random() < dt * 6) { m.swingT = 0.3; G.particles.burst(cx, cy, cz, [0x888888, 0x666666], 2, 1, 0.08); }
          if (b.mineT > this.mineTime(m, G.world.getBlock(t.x, t.y, t.z))) { this.breakFor(m, t.x, t.y, t.z, true); b.block = null; }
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
        if (b.meat) {
          const raw = ID[b.meat], ck = b.cook ? ID[b.cook] : null, n = Math.min(b.meatN, this.count(b, raw));
          if (ck !== null && n > 0) { this.take(b, raw, n); this.addItem(m, ck, n); this.say(m, 'I cooked ' + this.itemText(ck, n) + ' on my campfire!'); }
          b.giveItems = [{ key: b.cook || b.meat, n: b.meatN }]; b.meat = null;
        }
        const Lg = L || G.player, d = Lg.pos.distanceTo(m.pos);
        if (d > 2.6) return this.walkTo(m, Lg.pos.x, Lg.pos.y, Lg.pos.z, dt, 1.5);
        m.yaw = Math.atan2(Lg.pos.x - m.pos.x, Lg.pos.z - m.pos.z);
        const list = [];
        if (b.giveItems && b.giveItems.length) {
          for (const it of b.giveItems) { let left = it.n || 99999; for (const id of this.groupIds(it.key)) { if (left <= 0) break; for (const q of this.take(b, id, left)) { list.push(q); left -= q.count; } } }
        } else {
          for (const id of Object.keys(b.bag).map(Number)) list.push(...this.take(b, id, b.bag[id]));
          for (const sp of (b.special || []).slice()) list.push(...this.take(b, sp.id, sp.count));
        }
        for (const q of list) { let left = q.count; while (left > 0) { const k = q.ex ? left : Math.min(64, left); left -= k; const dd = G.spawnDrop(q.id, k, (m.pos.x + Lg.pos.x) / 2, Lg.pos.y + 0.8, (m.pos.z + Lg.pos.z) / 2, new THREE.Vector3(0, 1, 0), q.ex); if (dd) dd.noBot = true; } }
        b.giveItems = null; m.swingT = 0.3; this.finish(m);
        return out;
      }
      case 'foodtrip': {
        // walking off to hunt somewhere else: animals seen on the way are hunted right here instead
        const F = b.ft; if (!F) { this.finish(m); return out; }
        F.t += dt; F.scan = (F.scan || 0) - dt;
        if (F.scan <= 0) {
          F.scan = 1;
          const o = G.mobs.find(q => !q.dead && !q.removed && !q.remoteCtl && F.types.includes(q.type) && !q.penned && !q.leash && !q.customName && !q.baby && q.pos.distanceTo(m.pos) < 28);
          if (o) { const raw = { steak: 'beef', cooked_porkchop: 'porkchop', cooked_chicken: 'chicken', cooked_mutton: 'mutton' }[F.key]; b.ft = null; this.doCmd(m, { c: 'hunt', types: F.types, label: 'food', n: F.n, meat: raw, cook: F.key, quiet: true }, b.lead || { ent: G.player, peer: null, name: Net.nick }, false); this.say(m, 'Found some animals!'); return out; }
        }
        const far = Math.hypot(m.pos.x - F.sx, m.pos.z - F.sz);
        if (F.t > 30 || far > 56) { this.goAway(m); return out; }
        const W = G.world;
        if (!W.isLoaded(m.pos.x + Math.sin(F.dir) * 10, m.pos.z + Math.cos(F.dir) * 10) || (F.stuck = (Math.hypot(m.pos.x - (F.lx || 0), m.pos.z - (F.lz || 0)) < 0.6 ? (F.stuck || 0) + dt : 0)) > 3) { F.dir += 1.3; F.stuck = 0; }
        if (Math.hypot(m.pos.x - (F.lx || 0), m.pos.z - (F.lz || 0)) > 1) { F.lx = m.pos.x; F.lz = m.pos.z; }
        return this.walkTo(m, m.pos.x + Math.sin(F.dir) * 6, m.pos.y, m.pos.z + Math.cos(F.dir) * 6, dt, 0.3);
      }
      case 'craft': {
        const C = b.craft;
        if (!C) { this.finish(m); return out; }
        if (C.i >= C.steps.length) { this.craftEnd(m, true); return out; }
        if (b.timer <= 0) { this.say(m, 'Hmm, I can\'t get to the table.'); this.craftEnd(m, false); return out; }
        const x = C.steps[C.i], st = x.r.st && BOT_STATION[x.r.st] ? x.r.st : null;
        if (st) {
          const sid = ID[BOT_STATION[st]];
          let p = C.at[st];
          if (!p || G.world.getBlock(p.x, p.y, p.z) !== sid) {
            p = this.findStation(m, st) || (this.count(b, sid) > 0 ? this.placeStation(m, st) : null);
            if (!p) { this.say(m, 'I need ' + this.itemText(sid, 1) + ' for that!'); this.craftEnd(m, false); return out; }
            C.at[st] = p; b.bestD = Infinity; b.lostT = 0;
          }
          const d = Math.hypot(p.x + 0.5 - m.pos.x, p.z + 0.5 - m.pos.z);
          if (d > 2.6 || Math.abs(p.y - m.pos.y) > 2.5) {
            if (d < (b.bestD || Infinity) - 0.3) { b.bestD = d; b.lostT = 0; } else if ((b.lostT = (b.lostT || 0) + dt) > 6) { b.lostT = 0; b.bestD = Infinity; this.hopNear(m, p.x + 0.5, p.z + 0.5, p.y); }
            return this.walkTo(m, p.x + 0.5, p.y, p.z + 0.5, dt, 1.6);
          }
          m.yaw = Math.atan2(p.x + 0.5 - m.pos.x, p.z + 0.5 - m.pos.z);
          if (st === 'furnace' && Math.random() < dt * 5) G.particles.burst(p.x + 0.5, p.y + 0.9, p.z + 0.5, [0xff8a1a, 0xffd04a, 0x555555], 2, 0.6, 0.08, -1);
        }
        C.t += dt;
        if (Math.random() < dt * 4) m.swingT = 0.3;
        const dur = st === 'furnace' ? Math.min(3, 0.6 + 0.25 * x.times) : st === 'smithing' ? 1.6 : Math.min(2, 0.6 + 0.15 * x.times);
        if (C.t < dur) return out;
        C.t = 0;
        if (!this.doStep(m, x)) {
          // something went missing (given away?): plan again with what it has now
          const pl = this.craftPlan(m, C.key, C.n);
          if (pl.steps) { C.steps = pl.steps; C.i = 0; return out; }
          const miss = Object.entries(pl.miss || {}).map(([k, c]) => this.keyText(k, c));
          this.say(m, 'Oh no, I\'m missing ' + (miss.join(' and ') || 'something') + '!'); this.craftEnd(m, false); return out;
        }
        C.i++;
        return out;
      }
      case 'portal': {
        const p = b.portal, W = G.world;
        if (!p || W.getBlock(p.x, p.y, p.z) !== ID.nether_portal) { this.say(m, 'The portal is gone!'); b.trip = null; this.finish(m); return out; }
        const d = Math.hypot(p.x + 0.5 - m.pos.x, p.z + 0.5 - m.pos.z), inside = W.getBlock(Math.floor(m.pos.x), Math.floor(m.pos.y + 0.2), Math.floor(m.pos.z)) === ID.nether_portal;
        if ((d < 0.75 || inside) && Math.abs(p.y - m.pos.y) < 1.6) {
          G.particles.burst(m.pos.x, m.pos.y + 1, m.pos.z, [0xaa44ff, 0x6a1ad8, 0xd8a0ff], 24, 2); G.sound.play('teleport', m.pos);
          this.say(m, ['Going in! See you soon!', 'Into the Nether! Bye!', 'Here I go!'][Math.random() * 3 | 0]);
          this.goAway(m, { dim: 'nether', x: p.x / 8, y: 15, z: p.z / 8, portal: { dim: G.dim, x: p.x, y: p.y, z: p.z } });
          return out;
        }
        if (b.timer <= 0) { this.say(m, 'I can\'t get to the portal!'); b.trip = null; this.finish(m); return out; }
        if (d < (b.bestD || Infinity) - 0.4) { b.bestD = d; b.lostT = 0; } else if ((b.lostT = (b.lostT || 0) + dt) > 6) { b.lostT = 0; b.bestD = Infinity; this.hopNear(m, p.x + 0.5 + (Math.random() - 0.5) * 3, p.z + 0.5 + (Math.random() - 0.5) * 3, p.y); }
        return this.walkTo(m, p.x + 0.5, p.y, p.z + 0.5, dt, 0.05);
      }
      case 'return': {
        const path = b.path || [];
        if (!path.length || (L && L.pos && Math.hypot(L.pos.x - m.pos.x, L.pos.z - m.pos.z) < 7 && Math.abs(L.pos.y - m.pos.y) < 3)) {
          b.path = null;
          if (b.giveItems || b.wantGive) { b.wantGive = false; b.mode = 'give'; } else this.finish(m);
          return out;
        }
        const dist = c => Math.hypot(c[0] - m.pos.x, c[1] - m.pos.y, c[2] - m.pos.z);
        while (path.length > 1 && dist(path[1]) < dist(path[0])) path.shift();
        const c = path[0], d = Math.hypot(c[0] - m.pos.x, c[2] - m.pos.z);
        if (d < 0.8 && Math.abs(c[1] - m.pos.y) < 1.3) { path.shift(); b.bestD = Infinity; b.lostT = 0; return out; }
        const dd = d + Math.abs(c[1] - m.pos.y);
        if (dd < (b.bestD || Infinity) - 0.3) { b.bestD = dd; b.lostT = 0; }
        else if ((b.lostT = (b.lostT || 0) + dt) > 2.5) {
          // something's in the way (gravel fell in?): dig through
          b.digT = (b.digT || 0) - dt;
          if (b.digT <= 0) { b.digT = 0.45; this.dig(m, { x: Math.floor(c[0]), y: Math.floor(c[1]), z: Math.floor(c[2]) }); }
          if (b.lostT > 10) { path.shift(); b.lostT = 0; b.bestD = Infinity; }
          const ux = (c[0] - m.pos.x) / (d || 1), uz = (c[2] - m.pos.z) / (d || 1);
          m.yaw = Math.atan2(ux, uz);
          return { x: ux, z: uz, speed: 2.5, jump: c[1] > m.pos.y + 0.5 };
        }
        const ux = (c[0] - m.pos.x) / (d || 1), uz = (c[2] - m.pos.z) / (d || 1);
        m.yaw = Math.atan2(ux, uz);
        return { x: ux, z: uz, speed: m.pos.y < (L && L.pos ? L.pos.y : m.pos.y) - 3 ? 3.6 : 4.3, jump: c[1] > m.pos.y + 0.6 && d < 1.6 };
      }
      case 'stairs': {
        const S = b.stairs, W = G.world;
        if (!S || b.timer <= 0) { this.say(m, 'I couldn\'t finish the stairs, sorry!'); b.stairs = null; this.finish(m); return out; }
        const k = S.k, px = S.x + S.ax * (k - 1) + 0.5, pz = S.z + S.az * (k - 1) + 0.5, py = S.y + k - 1;
        const cx = S.x + S.ax * k + 0.5, cz = S.z + S.az * k + 0.5, fy = S.y + k;
        // where it is along the stairs: on the step it digs from, or moving up onto the next one
        const along = (m.pos.x - px) * S.ax + (m.pos.z - pz) * S.az, sideOff = (m.pos.x - px) * -S.az + (m.pos.z - pz) * S.ax;
        const onTrack = along > -0.9 && along < 1.4 && Math.abs(sideOff) < 0.9 && m.pos.y > py - 0.7 && m.pos.y < fy + 0.6;
        if (!onTrack) {
          // walk over to the stairs (and hop there if it can't get through)
          const dd = Math.hypot(px - m.pos.x, pz - m.pos.z) + Math.abs(py - m.pos.y);
          if (dd < (b.bestD || Infinity) - 0.3) { b.bestD = dd; b.lostT = 0; } else if ((b.lostT = (b.lostT || 0) + dt) > 5) { b.lostT = 0; b.bestD = Infinity; if (!this.hopNear(m, px, pz, py)) { m.pos.set(px, py, pz); m.vel.set(0, 0, 0); } }
          const w = this.walkTo(m, px, py, pz, dt, 0.15);
          if (py > m.pos.y + 0.5 && Math.hypot(px - m.pos.x, pz - m.pos.z) < 1.8 && m.onGround) w.jump = true;
          return w;
        }
        b.bestD = Infinity; b.lostT = 0;
        m.yaw = Math.atan2(S.ax, S.az);
        // pushed about (by you or another bot) and not getting up the step: hop onto it
        const prog = along + m.pos.y + k * 2;
        if (prog > (b.stairBest || -Infinity) + 0.2) { b.stairBest = prog; b.stairT = 0; }
        else if ((b.stairT = (b.stairT || 0) + dt) > 4 && !this.stairCells(S, k).some(([x, y, z]) => DEFS[W.getBlock(x, y, z)].solid) && DEFS[W.getBlock(Math.floor(cx), fy - 1, Math.floor(cz))].solid) {
          b.stairT = 0; m.pos.set(cx, fy, cz); m.vel.set(0, 0, 0);
        }
        // made it up onto the new step: out in the open, or on to the next one
        if (along > 0.55 && m.pos.y >= fy - 0.05) {
          if (this.skyAbove(Math.floor(cx), fy, Math.floor(cz))) { b.stairs = null; this.say(m, ['We\'re out! Come on up!', 'The stairs are done! I can see the sky!', 'Made it to the top! Follow the stairs up.'][Math.random() * 3 | 0]); this.finish(m, 'stay'); b.mode = 'stay'; setTimeout(() => { if (b.mode === 'stay' && !b.stairs) this.finish(m); }, 15000); return out; }
          S.k++; b.digT = 0; return out;
        }
        // dig out the next step, like a player would (one block at a time)
        for (const [qx, qy, qz] of this.stairCells(S, k)) {
          const id = W.getBlock(qx, qy, qz), d = DEFS[id];
          if (!d || !d.solid) continue;
          if (!this.safeToDig(qx, qy, qz) || d.hardness >= 50 || d.hardness < 0) {
            // water, lava or a build in the way: turn and dig up another way from here
            const again = this.stairsPlan(Math.floor(px), py, Math.floor(pz), Math.atan2(-S.az, -S.ax));
            if (again && !(again.ax === S.ax && again.az === S.az)) { b.stairs = again; this.say(m, 'Something\'s in the way. I\'ll go up another way!'); }
            else { b.stairs = null; this.say(m, 'I can\'t dig any further here, it\'s not safe!'); this.finish(m); }
            return out;
          }
          b.digT = (b.digT || 0) + dt; b.stairT = 0;
          if (Math.random() < dt * 6) { m.swingT = 0.3; G.particles.burst(qx + 0.5, qy + 0.5, qz + 0.5, [0x888888, 0x666666], 2, 1, 0.08); }
          if (b.digT >= this.mineTime(m, id) * 0.75) { b.digT = 0; this.breakFor(m, qx, qy, qz, true); }
          return out;
        }
        // a hole or water under the next step: put a block there to stand on
        const flx = Math.floor(cx), flz = Math.floor(cz), fl = W.getBlock(flx, fy - 1, flz);
        if (!DEFS[fl] || !DEFS[fl].solid || DEFS[fl].liquid) {
          const blk = this.count(b, ID.cobblestone) ? ID.cobblestone : this.count(b, ID.dirt) ? ID.dirt : ID.cobblestone;
          this.take(b, blk, 1); W.setBlock(flx, fy - 1, flz, blk); m.swingT = 0.3; b.stairT = 0;
          G.sound.play('place', new THREE.Vector3(flx + 0.5, fy - 0.5, flz + 0.5), blk);
          return out;
        }
        // a torch now and then so it's not dark
        if (k % 6 === 0 && S.litK !== k && ID.torch !== undefined) {
          S.litK = k;
          const tx = Math.floor(px) - S.az, tz = Math.floor(pz) + S.ax, tid = W.getBlock(tx, py + 1, tz);
          if (DEFS[tid] && DEFS[tid].solid && this.safeToDig(tx, py + 1, tz) && DEFS[tid].hardness < 50) { W.setBlock(tx, py + 1, tz, ID.torch); G.sound.play('place', new THREE.Vector3(tx + 0.5, py + 1.5, tz + 0.5), ID.torch); m.swingT = 0.3; return out; }
        }
        // step up: walk onto the next step and jump
        const ux = cx - m.pos.x, uz = cz - m.pos.z, ul = Math.hypot(ux, uz) || 1;
        return { x: ux / ul, z: uz / ul, speed: 2.8, jump: m.onGround && m.pos.y < fy - 0.3 && along > -0.2 };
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
  /* ---------- what a bot carries: its bag (plain items) and special things (enchanted or named) ---------- */
  addItem(m, id, n, ex) {
    const b = m.bb; if (!DEFS[id] || !(n > 0)) return;
    if (ex && (ex.e || ex.n || ex.c)) (b.special = b.special || []).push({ id, count: n, e: ex.e, n: ex.n, c: ex.c });
    else b.bag[id] = (b.bag[id] || 0) + n;
    b.gear = null; this.dirty = true;
  },
  count(b, id) { let n = (b.bag && b.bag[id]) || 0; for (const s of b.special || []) if (s.id === id) n += s.count; return n; },
  /* takes up to n of something: [{ id, count, ex }] */
  take(b, id, n) {
    const out = [], k = Math.min(n, b.bag[id] || 0);
    if (k > 0) { b.bag[id] -= k; if (!b.bag[id]) delete b.bag[id]; out.push({ id, count: k }); n -= k; }
    if (n > 0 && b.special) for (let i = 0; i < b.special.length && n > 0; i++) {
      const s = b.special[i]; if (s.id !== id) continue;
      const t = Math.min(n, s.count); s.count -= t; n -= t; out.push({ id, count: t, ex: { e: s.e, n: s.n, c: s.c } });
      if (!s.count) b.special.splice(i--, 1);
    }
    b.gear = null; this.dirty = true;
    return out;
  },
  groupIds(key) {
    if (key && BOT_GROUP_RE[key]) return (this.bg = this.bg || {})[key] || (this.bg[key] = DEFS.filter(d => d && d.key && BOT_GROUP_RE[key].test(d.key)).map(d => d.id !== undefined ? d.id : ID[d.key]).filter(x => x !== undefined));
    return (key && key[0] === '#' ? GROUPS[key] || [] : [key]).map(k => ID[k]).filter(x => x !== undefined);
  },
  itemText(id, n) { const nm = DEFS[id] ? DEFS[id].name.toLowerCase() : 'something'; return n === 1 ? (/^[aeiou]/.test(nm) ? 'an ' : 'a ') + nm : n + ' ' + nm; },
  keyText(key, n) {
    if (key[0] === '#') return (n ? n + ' ' : 'any ') + ({ '#planks': 'planks', '#log': 'logs', '#cobble': 'cobblestone', '#wool': 'wool' }[key] || key.slice(1));
    if (n) return this.itemText(ID[key], n);
    const nm = DEFS[ID[key]] ? DEFS[ID[key]].name.toLowerCase() : key;
    return DEFS[ID[key]] && DEFS[ID[key]].stack === 1 ? (/^[aeiou]/.test(nm) ? 'an ' : 'a ') + nm : 'any ' + (/(s|sh|ch|x)$/.test(nm) || /debris|wool|glass|iron|gold|redstone|lapis|coal|dirt|sand|gravel|clay|snow|stone|wood|bread|beef|pork|mutton|netherrack/.test(nm) ? nm : nm + 's');
  },
  /* the names of things in what was said: [{ key, n }] ("2 sticks and a diamond pickaxe") */
  itemIndex() {
    if (this.idx) return this.idx;
    const a = [], seen = new Set(), add = (p, key) => { p = p.trim(); if (p && !seen.has(p)) { seen.add(p); a.push([p, key]); } };
    for (const d of DEFS) {
      if (!d || !d.name || d.hide || /^(air|light)$/.test(d.key)) continue;
      const n = d.name.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(), k = d.key.replace(/_/g, ' ');
      for (const p of [n, k]) { add(p, d.key); add(p + 's', d.key); if (/ pickaxe$/.test(p)) { add(p.replace(/ pickaxe$/, ' pick'), d.key); add(p.replace(/ pickaxe$/, ' picks'), d.key); } }
    }
    for (const [p, key] of [['netherite', 'netherite_ingot'], ['netherites', 'netherite_ingot'], ['iron', 'iron_ingot'], ['gold', 'gold_ingot'], ['diamonds', 'diamond'], ['wood', '#log'], ['logs', '#log'], ['log', '#log'],
      ['planks', '#planks'], ['plank', '#planks'], ['wooden planks', '#planks'], ['wood planks', '#planks'], ['cobble', 'cobblestone'], ['debris', 'ancient_debris'], ['scrap', 'netherite_scrap'], ['scraps', 'netherite_scrap'], ['emeralds', 'emerald'], ['coals', 'coal']]) add(p, key);
    // "your sword", "a pickaxe": whichever one it has
    for (const [p, key] of [['sword', '#sword'], ['swords', '#sword'], ['pickaxe', '#pickaxe'], ['pickaxes', '#pickaxe'], ['pick', '#pickaxe'], ['axe', '#axe'], ['axes', '#axe'], ['shovel', '#shovel'], ['shovels', '#shovel'], ['hoe', '#hoe'], ['hoes', '#hoe'],
      ['helmet', '#helmet'], ['chestplate', '#chestplate'], ['leggings', '#leggings'], ['boots', '#boots'], ['armor', '#armor']]) add(p, key);
    a.sort((x, y) => y[0].length - x[0].length);
    return (this.idx = a);
  },
  findItems(low) {
    let s = low; const out = [];
    const W = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, the: 0, some: 0, all: 0, my: 0, your: 0 };
    for (const [p, key] of this.itemIndex()) {
      let i = s.indexOf(' ' + p + ' ');
      while (i >= 0) {
        const before = s.slice(0, i + 1).match(/ (\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twenty|the|some|all|my|your) $/);
        const n = before ? (/^\d/.test(before[1]) ? Math.min(64 * 9, +before[1]) : W[before[1]]) : 0;
        out.push({ key, n, at: i });
        s = s.slice(0, i + 1) + '#'.repeat(p.length) + s.slice(i + 1 + p.length);
        i = s.indexOf(' ' + p + ' ');
      }
    }
    return out.sort((x, y) => x.at - y.at).map(({ key, n }) => ({ key, n }));
  },
  /* what is wanted from "craft a ...", "turn my diamond pickaxe into a netherite one", "smelt the debris" */
  craftTarget(low) {
    let items = this.findItems(low);
    const smelt = / (smelt|cook) /.test(low);
    if (smelt) {
      const inp = items.find(it => it.key[0] !== '#' && SMELT[ID[it.key]]);
      if (inp) return { key: DEFS[SMELT[ID[inp.key]][0]].key, n: inp.n, all: !inp.n };
    }
    const into = low.indexOf(' into ');
    if (into >= 0) { const after = this.findItems(low.slice(into)); if (after.length) items = after; }
    const cands = items.filter(it => it.key[0] !== '#' && this.recipesFor(it.key).length);
    let c = cands.filter(it => !['crafting_table', 'furnace', 'smithing_table'].includes(it.key));
    if (!c.length) c = cands;
    return c.length ? { key: c[0].key, n: c[0].n || 0 } : null;
  },
  smeltInput(key, b) { for (const r of RECIPES) if (r[0] === key && r[3] === 'furnace') for (const k in r[2]) for (const id of this.groupIds(k)) if (this.count(b, id)) return id; return null; },
  /* the ways to make something: recipes, plus the smithing table (diamond gear + a netherite ingot) */
  recipesFor(key) {
    const out = [];
    for (const r of RECIPES) if (r[0] === key) out.push({ out: key, n: r[1], ins: r[2], st: r[3] || null });
    const sm = /^netherite_(pickaxe|sword|axe|shovel|hoe|helmet|chestplate|leggings|boots)$/.exec(key);
    if (sm && ID['diamond_' + sm[1]] !== undefined) out.unshift({ out: key, n: 1, ins: { ['diamond_' + sm[1]]: 1, netherite_ingot: 1 }, st: 'smithing' });
    return out;
  },
  vbag(b) { const v = new Map(); for (const [id, n] of Object.entries(b.bag)) v.set(+id, n); for (const s of b.special || []) v.set(s.id, (v.get(s.id) || 0) + s.count); return v; },
  /* makes sure v (a pretend bag) has n of key, crafting what's missing; takes them out of v */
  need(v, key, n, stack, steps, miss) {
    const ids = this.groupIds(key);
    let have = ids.reduce((a, id) => a + (v.get(id) || 0), 0);
    const takeAll = k => { for (const id of ids) { const t = Math.min(k, v.get(id) || 0); if (t) { v.set(id, v.get(id) - t); k -= t; } } };
    if (have >= n) { takeAll(n); return true; }
    const short = n - have;
    const keys = key[0] === '#' ? GROUPS[key] || [] : [key];
    if (stack.size < 4) for (const k of keys) for (const r of this.recipesFor(k)) {
      if (stack.has(k)) continue;
      const times = Math.ceil(short / r.n), v2 = new Map(v), s2 = [];
      for (const id of ids) v2.set(id, 0); // what it has of this goes in too
      stack.add(k);
      let ok = true;
      for (const [ik, ic] of Object.entries(r.ins)) if (!this.need(v2, ik, ic * times, stack, s2, null)) { ok = false; break; }
      stack.delete(k);
      if (ok) {
        v.clear(); for (const [a, c] of v2) v.set(a, c);
        steps.push(...s2, { r, times });
        const extra = times * r.n - short; if (extra > 0) v.set(ID[k], (v.get(ID[k]) || 0) + extra);
        return true;
      }
    }
    if (miss) {
      // say what's missing for the first way of making it (just the things that go straight in)
      const r = keys.map(k => this.recipesFor(k)[0]).find(Boolean);
      if (!r || stack.size) miss[key] = (miss[key] || 0) + short;
      else { const times = Math.ceil(short / r.n); takeAll(have); for (const [ik, ic] of Object.entries(r.ins)) { const hv = this.groupIds(ik).reduce((a, id) => a + (v.get(id) || 0), 0); if (hv < ic * times) miss[ik] = (miss[ik] || 0) + ic * times - hv; } }
    }
    return false;
  },
  craftPlan(m, key, n) {
    const b = m.bb, v = this.vbag(b), steps = [], fresh = () => { const x = this.vbag(b); x.delete(ID[key]); return x; };
    v.delete(ID[key]);
    if (!this.need(v, key, n, new Set(), steps, null)) { const miss = {}; this.need(fresh(), key, n, new Set(), [], miss); return { miss }; }
    // tables and furnaces: one nearby, one in the bag, or make one first
    for (let round = 0; round < 3; round++) {
      let added = false;
      for (const st of new Set(steps.map(x => x.r.st).filter(x => BOT_STATION[x]))) {
        const sid = ID[BOT_STATION[st]];
        if ((v.get(sid) || 0) > 0 || this.findStation(m, st)) continue;
        const s2 = [];
        if (!this.need(v, BOT_STATION[st], 1, new Set(), s2, null)) return { miss: { [BOT_STATION[st]]: 1 } };
        v.set(sid, (v.get(sid) || 0) + 1);
        steps.unshift(...s2); added = true;
      }
      if (!added) break;
    }
    // fuel for the furnace
    const smelts = steps.filter(x => x.r.st === 'furnace').reduce((a, x) => a + x.times, 0);
    if (smelts) {
      let left = smelts;
      for (const [id, c] of v) { const f = FUEL[id]; if (!f || left <= 0 || !c) continue; const per = f / SMELT_TIME, use = Math.min(c, Math.ceil(left / per)); v.set(id, c - use); left -= use * per; }
      if (left > 0) return { miss: { coal: Math.ceil(left / 5) } };
    }
    return { steps };
  },
  /* a crafting table, furnace or smithing table near the bot */
  findStation(m, st) {
    const W = G.world, id = ID[BOT_STATION[st]], bx = Math.floor(m.pos.x), by = Math.floor(m.pos.y), bz = Math.floor(m.pos.z);
    let best = null, bd = Infinity;
    for (let dy = -4; dy <= 4; dy++) for (let dz = -20; dz <= 20; dz++) for (let dx = -20; dx <= 20; dx++) {
      if (W.getBlock(bx + dx, by + dy, bz + dz) !== id) continue;
      const d = Math.hypot(dx, dz) + Math.abs(dy) * 2; if (d < bd) { bd = d; best = { x: bx + dx, y: by + dy, z: bz + dz }; }
    }
    return best;
  },
  /* a spot next to the bot to put a block down */
  freeSpot(m, minR) {
    const W = G.world, fy = Math.floor(m.pos.y + 0.05);
    for (let r = minR || 1; r <= 3; r++) for (let k = 0; k < 8; k++) {
      const x = Math.floor(m.pos.x + Math.cos(k / 8 * 6.283 + m.yaw) * r), z = Math.floor(m.pos.z + Math.sin(k / 8 * 6.283 + m.yaw) * r);
      if (x === Math.floor(m.pos.x) && z === Math.floor(m.pos.z)) continue;
      for (const y of [fy, fy + 1, fy - 1]) {
        const here = DEFS[W.getBlock(x, y, z)], below = DEFS[W.getBlock(x, y - 1, z)];
        if (!(here && (!here.id || here.cross || here.replaceable) && !here.liquid) || !(below && below.solid) || this.protectedAt(x, y, z)) continue;
        if ([G.player, ...Net.proxies(), ...G.mobs].some(o => o && o.pos && !o.dead && Math.abs(o.pos.x - x - 0.5) < 0.9 && Math.abs(o.pos.z - z - 0.5) < 0.9 && Math.abs(o.pos.y - y) < 1.9)) continue;
        return { x, y, z };
      }
    }
    return null;
  },
  placeStation(m, st) {
    const p = this.freeSpot(m), sid = ID[BOT_STATION[st]];
    if (!p || !this.take(m.bb, sid, 1).length) return null;
    G.world.setBlock(p.x, p.y, p.z, sid);
    G.sound.play('place', new THREE.Vector3(p.x + 0.5, p.y + 0.5, p.z + 0.5), sid); m.swingT = 0.3;
    m.bb.craft.placed.push([p.x, p.y, p.z, sid]);
    return p;
  },
  /* one crafting step with the real bag: false if something is missing */
  doStep(m, x) {
    const b = m.bb, r = x.r, t = x.times;
    for (const [k, c] of Object.entries(r.ins)) if (this.groupIds(k).reduce((a, id) => a + this.count(b, id), 0) < c * t) return false;
    if (r.st === 'smithing') {
      // diamond gear turns into netherite (its enchantments and name stay)
      for (let i = 0; i < t; i++) {
        const dk = Object.keys(r.ins).find(k => k !== 'netherite_ingot'), did = ID[dk];
        this.take(b, ID.netherite_ingot, 1);
        const sp = (b.special || []).find(s => s.id === did);
        if (sp) sp.id = ID[r.out]; else { this.take(b, did, 1); this.addItem(m, ID[r.out], 1); }
      }
      b.gear = null; G.sound.play('levelup', m.pos);
      return true;
    }
    for (const [k, c] of Object.entries(r.ins)) { let left = c * t; for (const id of this.groupIds(k)) { if (left <= 0) break; left -= this.take(b, id, left).reduce((a, q) => a + q.count, 0); } }
    if (r.st === 'furnace') { let left = t; for (const id of Object.keys(b.bag).map(Number)) { const f = FUEL[id]; if (!f || left <= 0) continue; const per = f / SMELT_TIME, use = Math.min(b.bag[id], Math.ceil(left / per)); this.take(b, id, use); left -= use * per; } }
    this.addItem(m, ID[r.out], r.n * t);
    G.sound.play('craft', m.pos);
    return true;
  },
  /* done crafting: take back the tables it put down, and say what it made */
  craftEnd(m, made) {
    const b = m.bb, C = b.craft;
    if (C) for (const [x, y, z, id] of C.placed) if (G.world.getBlock(x, y, z) === id) { G.world.setBlock(x, y, z, 0); G.particles.blockBreak(x, y, z, id); this.addItem(m, id, 1); }
    b.craft = null;
    if (!made) { this.finish(m); return; }
    const id = ID[C.key], d = DEFS[id], what = this.itemText(id, C.n * (this.recipesFor(C.key)[0] || { n: 1 }).n);
    if (C.give) { this.say(m, 'I made ' + what + '! Here, it\'s for you.'); b.giveItems = [{ key: C.key, n: Math.max(1, this.count(b, id)) }]; b.mode = 'give'; return; }
    const gear = this.gear(m), using = [gear.pick, gear.axe, gear.shovel, gear.sword, ...gear.armor].includes(id);
    this.say(m, 'I made ' + what + '!' + (using ? ' I\'ll use it. Say "give me the ' + d.name.toLowerCase() + '" if you want it.' : ' Say "give me the ' + d.name.toLowerCase() + '" if you want it.'));
    this.finish(m);
  },

  /* ---------- tools and armor: the best it has (iron ones when it has none) ---------- */
  gear(m) {
    const b = m.bb;
    if (b.gear && b.gear.parts === m.parts) return b.gear;
    const g = { pick: ID.iron_pickaxe, axe: ID.iron_axe, shovel: ID.iron_shovel, sword: ID.iron_sword, armor: [0, 0, 0, 0], parts: m.parts };
    const score = id => { const d = DEFS[id]; return d.tool ? d.tool.tier * 100 + d.tool.speed : 0; };
    const own = new Set(Object.keys(b.bag).map(Number).concat((b.special || []).map(s => s.id)));
    for (const id of own) {
      const d = DEFS[id]; if (!d) continue;
      if (d.tool) { const k = d.tool.type; if ((k === 'pick' || k === 'axe' || k === 'shovel') && score(id) > score(g[k])) g[k] = id; }
      if (/_sword$/.test(d.key) && (d.damage || 0) > (DEFS[g.sword].damage || 0)) g.sword = id;
      if (d.armor) { const s = d.armor.slot, cur = g.armor[s]; if (!cur || d.armor.points > DEFS[cur].armor.points) g.armor[s] = id; }
    }
    m.botArmor = g.armor.reduce((a, id) => a + (id ? DEFS[id].armor.points : 0), 0);
    if (typeof dressModel === 'function' && m.parts) {
      if (!m.armorView || m.armorView.parts !== m.parts) m.armorView = { parts: m.parts, group: m.mesh };
      try { dressModel(m.armorView, g.armor, 0); } catch (e) { /* no armor pictures */ }
    }
    return (b.gear = g);
  },
  swordDmg(m) { return Math.max(5, DEFS[this.gear(m).sword].damage || 5); },
  toolForBlock(m, id) { const d = DEFS[id], g = this.gear(m); return d.tool === 'pick' ? g.pick : d.tool === 'axe' ? g.axe : d.tool === 'shovel' ? g.shovel : g.pick; },
  mineTime(m, id) {
    const d = DEFS[id], t = this.toolForBlock(m, id), td = DEFS[t] && DEFS[t].tool, sp = td && (td.type === d.tool || !d.tool) ? td.speed : 1.5;
    return Math.max(0.2, Math.min(4, (d.hardness || 0.5) * 1.5 / sp));
  },
  canMine(m, id) { const d = DEFS[id]; return !d.tier || d.tool !== 'pick' || DEFS[this.gear(m).pick].tool.tier >= d.tier; },
  canMineAny(m, res) { for (const id of res.ids) if (this.canMine(m, id)) return true; return false; },
  /* what a resource gives (diamond ore gives diamonds, ancient debris becomes netherite) */
  product(res) {
    if (res.label === 'netherite scrap') return ID.netherite_scrap;
    if (res.label === 'netherite') return ID.netherite_ingot;
    const id = [...res.ids][0], d = DEFS[id];
    try { const dr = getDrops(d, () => 0.5); return dr.length ? dr[0][0] : id; } catch (e) { return id; }
  },

  /* ---------- catching things thrown to it, and picking things up ---------- */
  pickup(m, dt) {
    const b = m.bb;
    b.pickT = (b.pickT || 0) - dt;
    if (b.pickT > 0) return;
    b.pickT = 0.15;
    const working = !['follow', 'guard', 'stay', 'dance', 'give'].includes(b.mode);
    let seek = null, sd = b.mode === 'stay' ? 3 : 7;
    for (const d of G.drops) {
      if (d.done || d.owner || d.noBot || d.age < 0.35 || !(d.count > 0)) continue;
      // thrown to someone else (the bot the player looked at)
      const fb = d.forBot, mineToCatch = fb === m;
      if (fb && !mineToCatch && !fb.dead && !fb.removed && fb.pos.distanceTo(d.pos) < 10) continue;
      const h = Math.hypot(d.pos.x - m.pos.x, d.pos.z - m.pos.z), dy = d.pos.y - m.pos.y;
      if (dy > 2.5 || dy < -1.5) continue;
      if (h < 1.4 && (d.thrown || working)) { this.grab(m, d); continue; }
      if (!d.thrown || h >= (mineToCatch ? 10 : sd) || d.age > 60 || b.mode === 'attack' || b.fighting) continue;
      // the bot nearest to it goes and gets it
      if (!mineToCatch && this.mine().some(o => o !== m && !o.dead && o.bb && o.bb.mode !== 'attack' && Math.hypot(d.pos.x - o.pos.x, d.pos.z - o.pos.z) < h - 0.05)) continue;
      sd = h; seek = d;
    }
    b.seek = seek;
    if (seek) seek.botWant = true;
  },
  /* the bot the player is looking at (to throw it something) */
  aimedAt(P) {
    if (!P || !P.lookDir) return null;
    const dir = P.lookDir(), o = P.eyePos ? P.eyePos() : P.pos;
    let best = null, bs = 0.4;
    for (const m of this.mine()) {
      if (m.dead) continue;
      const dx = m.pos.x - o.x, dy = m.pos.y + 1 - o.y, dz = m.pos.z - o.z, l = Math.hypot(dx, dy, dz);
      if (l > 12 || l < 0.3) continue;
      const a = Math.acos(Math.max(-1, Math.min(1, (dx * dir.x + dy * dir.y + dz * dir.z) / l))) - 0.4 / l; // a little wider close by
      if (a < bs) { bs = a; best = m; }
    }
    return best;
  },
  grab(m, d) {
    const b = m.bb;
    this.addItem(m, d.id, d.count, d.e || d.n || d.c ? { e: d.e, n: d.n, c: d.c } : null);
    Net.dropPicked(d.did); d.finish(); G.sound.play('pickup', m.pos); m.swingT = 0.2;
    if (b.seek === d) b.seek = null;
    if (d.thrown) { b.gotAt = Date.now(); (b.got = b.got || {})[d.id] = (b.got[d.id] || 0) + d.count; b.thankAt = Date.now() + 1300; }
  },
  thank(m) {
    const b = m.bb, got = b.got; b.got = null; b.thankAt = 0;
    if (!got) return;
    const g = this.gear(m), list = Object.entries(got).map(([id, n]) => this.itemText(+id, n));
    const use = Object.keys(got).map(Number).find(id => [g.pick, g.axe, g.shovel, g.sword, ...g.armor].includes(id));
    const line = (Math.random() < 0.5 ? 'Thanks! I got ' : 'Got it! ') + list.join(', ') + '.';
    this.say(m, use ? line + ' Ooh, ' + this.itemText(use, 1) + '! I\'ll use ' + (DEFS[use].armor ? 'it, I\'m wearing it now.' : 'it.') : line);
  },

  /* ---------- trips: digging down and along a tunnel, or walking around, until it finds them ---------- */
  /* nothing but air (or plants) all the way up: out under the sky */
  skyAbove(x, y, z) {
    const W = G.world;
    for (let yy = y; yy < Math.min(WH, y + 140); yy++) { const d = DEFS[W.getBlock(x, yy, z)]; if (d && (d.solid || d.liquid)) return false; }
    return true;
  },
  /* the blocks to clear for step k of a staircase going up (k-1 is where you jump from) */
  stairCells(S, k) {
    const cx = S.x + S.ax * k, cz = S.z + S.az * k, fy = S.y + k;
    return [[cx - S.ax, fy + 1, cz - S.az], [cx, fy, cz], [cx, fy + 1, cz], [cx, fy + 2, cz]];
  },
  /* the cheapest safe way up from a spot: tries the way you look first, then the other three */
  stairsPlan(x, y, z, yaw, skip) {
    const W = G.world, f = Math.round(Math.atan2(-Math.sin(yaw), -Math.cos(yaw)) / (Math.PI / 2));
    let best = null;
    for (let r = 0; r < 4; r++) {
      const a = (f + [0, 1, -1, 2][r]) * Math.PI / 2, S = { x, y, z, ax: Math.round(Math.sin(a)), az: Math.round(Math.cos(a)), k: 1 };
      if (skip && skip.has(S.ax + ',' + S.az)) continue;
      let cost = 0, ok = false, k = 1;
      for (; k <= 120 && y + k < WH - 3; k++) {
        const cx = x + S.ax * k, cz = z + S.az * k, fy = y + k;
        if (!W.isLoaded(cx, cz)) break;
        const fl = W.getBlock(cx, fy - 1, cz);
        if (fl === ID.lava || (DEFS[fl] && DEFS[fl].liquid && !DEFS[fl].solid && W.getBlock(cx, fy, cz) && DEFS[W.getBlock(cx, fy, cz)].liquid)) break;
        let bad = false;
        for (const [qx, qy, qz] of this.stairCells(S, k)) {
          const id = W.getBlock(qx, qy, qz), d = DEFS[id];
          if (!d || !d.solid) { if (d && d.liquid) bad = true; if (bad) break; continue; }
          if (!this.safeToDig(qx, qy, qz) || d.hardness >= 50 || d.hardness < 0) { bad = true; break; }
          cost++;
        }
        if (bad) break;
        if (this.skyAbove(cx, fy, cz)) { ok = true; break; }
      }
      if (!ok) continue;
      cost += k; if (r === 0) cost *= 0.8;
      if (!best || cost < best.cost) best = Object.assign(S, { cost, steps: k });
    }
    return best;
  },
  safeToDig(x, y, z) {
    const W = G.world;
    for (const [ox, oy, oz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]) { const id = W.getBlock(x + ox, y + oy, z + oz); if (id === ID.lava || (DEFS[id] && DEFS[id].liquid && oy === 1)) return false; }
    return !this.protectedAt(x, y, z);
  },
  crumb(m) {
    const b = m.bb; if (!b.crumbs) return;
    const c = b.crumbs[b.crumbs.length - 1];
    if (!c || Math.hypot(m.pos.x - c[0], m.pos.y - c[1], m.pos.z - c[2]) > 2) { b.crumbs.push([Math.round(m.pos.x * 10) / 10, Math.round(m.pos.y * 10) / 10, Math.round(m.pos.z * 10) / 10]); if (b.crumbs.length > 400) b.crumbs.splice(1, 1); }
  },
  /* nothing in sight: keep looking (it never wanders out of the loaded world, and turns now and then) */
  seek(m, dt) {
    const b = m.bb, T = b.trip, W = G.world, out = { x: 0, z: 0 };
    T.legT += dt;
    let ax = Math.round(Math.sin(T.dir)), az = Math.round(Math.cos(T.dir));
    const turn = () => { T.dir += (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2; T.legT = 0; T.stuckT = 0; };
    if (!W.isLoaded(m.pos.x + ax * 12, m.pos.z + az * 12) || Math.hypot(m.pos.x + ax * 4 - T.sx, m.pos.z + az * 4 - T.sz) > 64 || T.legT > 45) { turn(); return out; }
    if (T.level === null || T.walkT > 0) {
      // on the ground: walk and look around (or off someone's build before digging down)
      T.walkT = (T.walkT || 0) - dt;
      const w = this.walkTo(m, m.pos.x + ax * 6, m.pos.y, m.pos.z + az * 6, dt, 0.3);
      if (!w.x && !w.z) T.stuckT = (T.stuckT || 0) + dt * 3;
      const moved = Math.hypot(m.pos.x - (T.lx || 0), m.pos.z - (T.lz || 0));
      if (moved > 1) { T.lx = m.pos.x; T.lz = m.pos.z; T.stuckT = 0; } else if ((T.stuckT = (T.stuckT || 0) + dt) > 3) turn();
      return w;
    }
    // underground: a staircase down (or up) to the right depth, then a tunnel two blocks high
    const x0 = Math.floor(m.pos.x), z0 = Math.floor(m.pos.z), y = Math.floor(m.pos.y + 0.01), fx = x0 + ax, fz = z0 + az;
    const dy = T.level < y - 0.5 ? -1 : T.level > y + 0.5 ? 1 : 0;
    const cells = dy < 0 ? [[fx, y - 1, fz], [fx, y, fz], [fx, y + 1, fz], [fx, y + 2, fz]] : dy > 0 ? [[x0, y + 2, z0], [fx, y + 1, fz], [fx, y + 2, fz]] : [[fx, y, fz], [fx, y + 1, fz]];
    m.yaw = Math.atan2(ax, az);
    for (const [x, yy, z] of cells) {
      const id = W.getBlock(x, yy, z), d = DEFS[id];
      if (!d || !d.solid) continue;
      if (this.protectedAt(x, yy, z) && yy > 1) { T.walkT = 2.5; return out; } // someone built here: dig somewhere else
      if (!this.safeToDig(x, yy, z) || d.hardness >= 50 || d.hardness < 0) { turn(); return out; }
      b.digT = (b.digT || 0) + dt;
      if (Math.random() < dt * 6) { m.swingT = 0.3; G.particles.burst(x + 0.5, yy + 0.5, z + 0.5, [0x888888, 0x666666], 2, 1, 0.08); }
      if (b.digT >= this.mineTime(m, id) * 0.75) { b.digT = 0; this.breakFor(m, x, yy, z, b.res.ids.has(id) || /_ore$/.test(d.key)); }
      return out;
    }
    // the way is open: step along the middle of the tunnel
    if (!this.safeAhead(m, ax, az)) { turn(); return out; }
    const cx = x0 + 0.5 - m.pos.x, cz = z0 + 0.5 - m.pos.z;
    const res = { x: ax + (ax ? 0 : cx * 2), z: az + (az ? 0 : cz * 2), speed: 2.6 };
    if (dy > 0 && m.onGround && W.getBlock(fx, y, fz) && DEFS[W.getBlock(fx, y, fz)].solid) res.jump = true;
    const moved = Math.hypot(m.pos.x - (T.lx || 0), m.pos.z - (T.lz || 0));
    if (moved > 0.8) { T.lx = m.pos.x; T.lz = m.pos.z; T.stuckT = 0; } else if ((T.stuckT = (T.stuckT || 0) + dt) > 4) turn();
    return res;
  },
  /* a few blocks around the bot, for ores in the tunnel walls */
  findNear(m, ids, r) {
    const W = G.world, bx = Math.floor(m.pos.x), by = Math.floor(m.pos.y), bz = Math.floor(m.pos.z);
    let best = null, bd = Infinity;
    for (let dy = -r; dy <= r + 1; dy++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const x = bx + dx, y = by + dy, z = bz + dz;
      if (y < 1 || !ids.has(W.getBlock(x, y, z)) || this.protectedAt(x, y, z) || (m.bb.skip && m.bb.skip.has(x + ',' + y + ',' + z))) continue;
      const d = Math.abs(dx) + Math.abs(dy) + Math.abs(dz); if (d < bd) { bd = d; best = { x, y, z }; }
    }
    return best;
  },
  /* found them all (or ran out of time) */
  tripDone(m) {
    const b = m.bb, T = b.trip, res = b.res;
    if (res && (res.label === 'netherite' || res.label === 'netherite scrap') && this.count(b, ID.ancient_debris) && G.dim !== 'nether') {
      T.done = true;
      this.netheriteJob(m, res.label === 'netherite' ? 'netherite_ingot' : 'netherite_scrap', this.count(b, ID.ancient_debris), b.bring, b.from || { ent: G.player, peer: null, name: Net.nick });
      return;
    }
    this.smeltLoot(m, res);
    const prod = T.got, n = prod ? this.count(b, prod) : 0;
    T.done = true;
    if (!n) { this.say(m, 'I looked everywhere but couldn\'t find any ' + res.label + '. Sorry!' + (b.bring ? ' Coming back.' : ' Call me when you want me.')); }
    if (b.queue && b.queue.length) { this.finish(m); return; }
    if (b.bring) { if (n) this.say(m, 'Got ' + this.itemText(prod, n) + '! Bringing ' + (n > 1 ? 'them' : 'it') + ' to you.'); this.doCmd(m, { c: 'follow' }, b.from || { ent: G.player, peer: null, name: Net.nick }, true); return; }
    if (n) this.say(m, ['I got ' + this.itemText(prod, n) + '! Say "' + m.customName + ' come back" when you want ' + (n > 1 ? 'them' : 'it') + '.', 'Found ' + this.itemText(prod, n) + '! I\'ll wait here till you call me.'][Math.random() * 2 | 0]);
    b.mode = 'stay';
  },
  /* ancient debris turned into netherite for real: coal and stone from a cave, wood for a table if needed,
     a furnace made and put down, the debris smelted (scrap, then netherite - no gold needed), then handed over */
  netheriteJob(m, key, n, give, from) {
    const b = m.bb, sum = ids => ids.reduce((a, id) => a + (id !== undefined ? this.count(b, id) : 0), 0);
    const smelts = key === 'netherite_ingot' ? n * 2 : n;
    const coalNeed = Math.max(0, Math.ceil(smelts / 5) - sum([ID.coal, ID.charcoal]) - sum([ID.coal_block]) * 9);
    const hasFurnace = this.count(b, ID.furnace) > 0; // its own: a furnace it saw may be far away once it's back from the cave
    const cobbleNeed = hasFurnace ? 0 : Math.max(0, 8 - this.groupIds('#cobble').reduce((a, id) => a + this.count(b, id), 0));
    const hasTable = hasFurnace || this.count(b, ID.crafting_table) > 0 || this.groupIds('#planks').reduce((a, id) => a + this.count(b, id), 0) >= 4 || this.groupIds('#log').reduce((a, id) => a + this.count(b, id), 0) >= 1;
    const steps = [];
    const get = (word, k) => { const res = this.findResource(' ' + word + ' '); if (res && k > 0) steps.push({ c: 'mine', res, n: k }); };
    get('coal', coalNeed);
    get('stone', cobbleNeed);
    if (!hasTable) get('wood', 1);
    steps.push({ c: 'craft', key, n, give: !!give });
    const what = this.itemText(ID.ancient_debris, n), need = [coalNeed ? 'coal' : '', cobbleNeed ? 'stone' : '', !hasTable ? 'wood' : ''].filter(Boolean);
    this.say(m, 'I got ' + what + '! ' + (need.length ? 'Now I need ' + need.join(', ').replace(/, ([^,]*)$/, ' and $1') + (cobbleNeed ? ' to make a furnace and smelt ' : ' to smelt ') + (n > 1 ? 'them' : 'it') + '.' : 'Time to smelt ' + (n > 1 ? 'them' : 'it') + ' in a furnace!'));
    this.doPlan(m, steps, from, true);
  },
  /* ancient debris goes in the furnace: netherite scrap (and once more for an ingot) */
  smeltLoot(m, res) {
    const b = m.bb;
    if (!res || !res.nether || res.label === 'ancient debris') return;
    const n = this.count(b, ID.ancient_debris); if (!n) return;
    this.take(b, ID.ancient_debris, n);
    this.addItem(m, res.label === 'netherite' ? ID.netherite_ingot : ID.netherite_scrap, n);
    this.say(m, 'I smelted the ancient debris in my furnace!');
  },

  /* ---------- the Nether: walk to a portal and go through ---------- */
  findPortalBlock(pos, R) {
    const W = G.world, pid = ID.nether_portal, r = Math.ceil((R || 80) / 16), pcx = Math.floor(pos.x) >> 4, pcz = Math.floor(pos.z) >> 4;
    let best = null, bd = Infinity;
    for (let cz = pcz - r; cz <= pcz + r; cz++) for (let cx = pcx - r; cx <= pcx + r; cx++) {
      const c = W.chunks.get(W.key(cx, cz)); if (!c || !c.data) continue;
      let i = c.data.indexOf(pid);
      while (i >= 0) {
        const x = cx * 16 + (i & 15), z = cz * 16 + ((i >> 4) & 15), y = i >> 8;
        if (W.getBlock(x, y - 1, z) !== pid) { const d = Math.hypot(x + 0.5 - pos.x, z + 0.5 - pos.z) + Math.abs(y - pos.y); if (d < bd) { bd = d; best = { x, y, z }; } }
        i = c.data.indexOf(pid, i + 1);
      }
    }
    return best;
  },
  startNether(m, want, ok) {
    const b = m.bb;
    if (DEFS[this.gear(m).pick].tool.tier < 4) { this.say(m, 'I need a diamond pickaxe to mine ancient debris! Throw me one (press Q) and ask again.'); this.finish(m); return; }
    let p = this.findPortalBlock(m.pos, G.world.renderDist * 16);
    if (!p && this.count(b, ID.obsidian) >= 10 && this.count(b, ID.flint_and_steel) > 0) {
      const s = this.freeSpot(m, 2);
      if (s) { this.take(b, ID.obsidian, 10); G.world.buildPortal(s.x, s.y, s.z, true); G.sound.play('fireball', m.pos); p = { x: s.x, y: s.y, z: s.z }; this.say(m, 'I built a Nether portal!'); }
    }
    if (!p) { this.say(m, 'I can\'t find a Nether portal near here. Build one (or throw me 10 obsidian and a flint and steel) and I\'ll go!'); this.finish(m); return; }
    b.mode = 'portal'; b.portal = p; b.left = want; b.timer = 150; b.bestD = Infinity; b.lostT = 0;
    b.trip = { nether: true, got: this.product(b.res), level: 15, legT: 0 };
    ok('I\'m going to the Nether to find ' + (b.res.label === 'ancient debris' ? want + ' ancient debris' : this.itemText(this.product(b.res), want)) + '! Wish me luck!');
  },
  /* ---------- away: too far off to be in the loaded world (or in another dimension) ---------- */
  fake(name) { return { customName: name, dead: false, removed: false, fake: true }; },
  goAway(m, through) {
    const b = m.bb || {}, P = G.player, n = m.customName;
    const r = { dim: G.dim, x: m.pos.x, y: m.pos.y, z: m.pos.z, task: 'stay', t: 0 };
    if (through) Object.assign(r, { dim: through.dim, x: through.x, y: through.y, z: through.z, task: 'mine', res: b.res.label, left: b.left, bring: !!b.bring, portal: through.portal, walk: 20 });
    else if (b.mode === 'mine' && b.trip && !b.trip.done) Object.assign(r, { task: 'mine', res: b.res.label, left: b.left, bring: !!b.bring });
    else if (b.mode === 'foodtrip' && b.ft) Object.assign(r, { task: 'hunt', meat: b.ft.key, left: b.ft.n, bring: true });
    else if (b.mode === 'portal' && b.portal) Object.assign(r, { task: 'portal', res: b.res.label, left: b.left, bring: !!b.bring, eta: Math.hypot(b.portal.x - m.pos.x, b.portal.z - m.pos.z) / 4.3, portal: { dim: G.dim, x: b.portal.x, y: b.portal.y, z: b.portal.z } });
    else if (['follow', 'guard', 'return', 'give', 'goto', 'dance'].includes(b.mode)) Object.assign(r, { task: 'return', give: b.mode === 'give' || (b.giveItems && b.giveItems.length) ? b.giveItems || 'all' : null });
    if (r.task !== 'return' && b.crumbs && b.crumbs.length > 1 && r.dim === G.dim) r.crumbs = b.crumbs.slice(-300);
    if (b.mode === 'return' && b.path && b.path.length) r.path = b.path.slice(0, 300);
    if (b.trip && b.trip.portal) r.portal = b.trip.portal;
    if (b.trip && b.trip.done) r.done = true;
    this.saveBag(m);
    (this.away = this.away || {})[n] = r;
    this.dirty = true;
    m.removeSilently();
  },
  /* time passes for bots that are away: they keep working, or walk back */
  awayTick(dt) {
    const P = G.player, W = G.world, rd = W.renderDist * 16 - 12;
    for (const n of Object.keys(this.away)) {
      const r = this.away[n];
      if (!this.names().includes(n)) { delete this.away[n]; this.dirty = true; continue; }
      r.t = (r.t || 0) + dt;
      const near = r.dim === G.dim && W.isLoaded(r.x, r.z) && Math.hypot(r.x - P.pos.x, r.z - P.pos.z) < rd - 6;
      if (near && !P.dead) { this.arrive(n, r); continue; }
      if (r.task === 'mine') {
        if (r.walk > 0) { r.walk -= dt; continue; }
        const per = (BOT_FIND_SECS[r.res] || 6) * (r.res && /netherite|debris/.test(r.res) && this.bagHas(n, ID.netherite_pickaxe) ? 0.8 : 1);
        if (r.t >= per * (0.6 + Math.random() * 0.8)) {
          r.t = 0;
          const res = this.findResource(' ' + r.res + ' '); if (!res) { r.task = 'stay'; continue; }
          const prod = /netherite|debris/.test(r.res) ? ID.ancient_debris : this.product(res), got = /redstone|lapis/.test(r.res) ? 4 : 1;
          this.bagAdd(n, prod, got);
          r.left -= got;
          if (r.left > 0 && Date.now() - (r.toldAt || 0) > 25000) { r.toldAt = Date.now(); this.say(this.fake(n), ['Found ' + (prod === ID.ancient_debris ? 'some ancient debris' : this.itemText(prod, got)) + '! ' + r.left + ' more to go.', 'Yes! Another one! ' + r.left + ' more.', r.dim === 'nether' && Math.random() < 0.5 ? 'A ghast is shooting at me, but I found more debris!' : 'Still digging... found one more!'][Math.random() * 3 | 0]); }
          if (r.left <= 0) {
            const bag = this.bagOf(n);
            if ((r.res === 'netherite' || r.res === 'netherite scrap') && bag.bag[ID.ancient_debris]) {
              // the debris gets smelted for real once it's back: coal, stone, a furnace
              const k = bag.bag[ID.ancient_debris];
              r.smelt = { key: r.res === 'netherite' ? 'netherite_ingot' : 'netherite_scrap', n: k, give: !!r.bring };
              r.done = true; this.dirty = true;
              if (r.bring) { r.task = 'return'; r.give = null; r.t = 0; this.say(this.fake(n), 'Got ' + this.itemText(ID.ancient_debris, k) + '! Coming back to smelt ' + (k > 1 ? 'them' : 'it') + ' into ' + (r.res === 'netherite' ? 'netherite' : 'netherite scrap') + ' for you.'); }
              else { r.task = 'stay'; r.give = null; this.say(this.fake(n), 'I got ' + this.itemText(ID.ancient_debris, k) + '! Say "' + n + ' come back" and I\'ll smelt ' + (k > 1 ? 'them' : 'it') + '.'); }
              continue;
            }
            this.dirty = true;
            const res2 = this.findResource(' ' + r.res + ' '), pid = res2 ? this.product(res2) : prod, have = this.countOf(n, pid);
            r.done = true;
            if (r.bring) { r.task = 'return'; r.give = [{ key: DEFS[pid].key, n: have }]; r.t = 0; this.say(this.fake(n), 'Got ' + this.itemText(pid, have) + '! Coming back to give ' + (have > 1 ? 'them' : 'it') + ' to you.'); }
            else { r.task = 'stay'; r.give = null; this.say(this.fake(n), 'I got ' + this.itemText(pid, have) + '! Say "' + n + ' come back" when you want ' + (have > 1 ? 'them' : 'it') + '.'); }
          }
        }
      } else if (r.task === 'hunt') {
        if (r.t >= 9 * (0.6 + Math.random() * 0.8)) {
          r.t = 0;
          const id = ID[r.meat] !== undefined ? ID[r.meat] : ID.steak;
          this.bagAdd(n, id, 1); r.left--;
          if (r.left > 0 && Date.now() - (r.toldAt || 0) > 25000) { r.toldAt = Date.now(); this.say(this.fake(n), ['Got one! ' + r.left + ' more to go.', 'Hunting... found another one!', 'Yum, cooking it on my campfire!'][Math.random() * 3 | 0]); }
          if (r.left <= 0) {
            const have = this.countOf(n, id);
            r.task = 'return'; r.done = true; r.t = 0; r.give = [{ key: DEFS[id].key, n: have }]; this.dirty = true;
            this.say(this.fake(n), 'Got ' + this.itemText(id, have) + '! I cooked ' + (have > 1 ? 'them' : 'it') + ' on my campfire. Coming back to give ' + (have > 1 ? 'them' : 'it') + ' to you!');
          }
        }
      } else if (r.task === 'portal') {
        if (r.t >= (r.eta || 10)) { const p = r.portal; Object.assign(r, { dim: 'nether', x: p.x / 8, y: 15, z: p.z / 8, task: 'mine', walk: 20, t: 0 }); }
      } else if (r.task === 'return') {
        // walking back: through the portal first if it's in another dimension
        if (r.dim !== G.dim) {
          if (r.t < 18) continue;
          const here = r.portal && r.portal.dim === G.dim ? r.portal : this.findPortalBlock(P.pos, rd) || null;
          const sc = r.dim === 'nether' && G.dim === 'overworld' ? 8 : r.dim === 'overworld' && G.dim === 'nether' ? 1 / 8 : 1;
          Object.assign(r, here ? { x: here.x + 0.5, y: here.y, z: here.z + 0.5, viaPortal: true } : { x: r.x * sc, z: r.z * sc, y: P.pos.y });
          r.dim = G.dim; r.crumbs = null; r.path = null; this.dirty = true;
          continue;
        }
        const step = 4.3 * dt;
        if (r.path && r.path.length) {
          let left = step;
          while (left > 0 && r.path.length) { const c = r.path[0], d = Math.hypot(c[0] - r.x, c[1] - r.y, c[2] - r.z); if (d <= left) { left -= d; r.x = c[0]; r.y = c[1]; r.z = c[2]; r.path.shift(); } else { r.x += (c[0] - r.x) / d * left; r.y += (c[1] - r.y) / d * left; r.z += (c[2] - r.z) / d * left; left = 0; } }
        } else {
          const dx = P.pos.x - r.x, dz = P.pos.z - r.z, d = Math.hypot(dx, dz) || 1;
          r.x += dx / d * Math.min(step, d); r.z += dz / d * Math.min(step, d);
        }
      }
    }
  },
  /* a bot that was away is here again, at the place it got to */
  arrive(n, r) {
    const W = G.world, P = G.player;
    let spot = this.standAt(r.x, r.y, r.z, 3) || this.standAt(r.x, P.pos.y, r.z, 4);
    if (!spot) {
      // somewhere it can stand, a little closer
      const dx = r.x - P.pos.x, dz = r.z - P.pos.z, d = Math.hypot(dx, dz) || 1;
      for (let k = Math.min(d, 40); k > 6 && !spot; k -= 6) spot = this.standAt(P.pos.x + dx / d * k, P.pos.y, P.pos.z + dz / d * k, 8);
      if (!spot) spot = { x: P.pos.x + dx / d * 6, y: P.pos.y, z: P.pos.z + dz / d * 6 };
    }
    delete this.away[n]; this.dirty = true;
    const m = this.spawn(n, null, spot);
    const b = m.bb;
    if (r.viaPortal) { G.particles.burst(spot.x, spot.y + 1, spot.z, [0xaa44ff, 0x6a1ad8], 20, 2); G.sound.play('teleport', m.pos); }
    const lead = { ent: G.player, peer: null, name: Net.nick };
    if ((r.task === 'mine' && !r.done) || r.task === 'portal') {
      const res = this.findResource(' ' + r.res + ' ');
      if (res) { this.doCmd(m, { c: 'mine', res, n: Math.max(1, r.left), trip: true, bring: r.bring }, lead, false); b.trip && (b.trip.sx = m.pos.x, b.trip.sz = m.pos.z); if (r.crumbs) b.crumbs = r.crumbs.concat(b.crumbs || []); return; }
    }
    if (r.smelt && r.done && this.count(b, ID.ancient_debris)) { b.lead = lead; this.netheriteJob(m, r.smelt.key, this.count(b, ID.ancient_debris), r.smelt.give, lead); return; }
    if (r.task === 'return') {
      b.lead = lead;
      if (r.give) b.giveItems = r.give === 'all' ? null : r.give;
      if (r.path && r.path.length) { b.mode = 'return'; b.path = r.path; b.wantGive = !!r.give; }
      else b.mode = r.give ? 'give' : 'follow';
      return;
    }
    b.mode = 'stay'; b.lead = lead;
    if (r.done || r.task === 'mine') { b.trip = { done: true, got: null }; }
    if (r.crumbs) b.crumbs = r.crumbs;
  },
  /* a spot near (x, y, z) where a player could stand */
  standAt(x, y, z, r) {
    const W = G.world;
    for (let k = 0; k <= r; k++) for (let a = 0; a < (k ? 8 : 1); a++) {
      const fx = Math.floor(x + Math.cos(a / 8 * 6.283) * k), fz = Math.floor(z + Math.sin(a / 8 * 6.283) * k);
      if (!W.isLoaded(fx, fz)) continue;
      for (let dy = 0; dy <= 8; dy++) for (const s of dy ? [1, -1] : [1]) {
        const yy = Math.floor(y) + dy * s, below = W.getBlock(fx, yy - 1, fz), bd = DEFS[below];
        if (bd && bd.solid && below !== ID.lava && below !== ID.magma_block && !W.collides(fx + 0.5, yy, fz + 0.5, 0.6, 1.8) && !W.liquidAt(fx + 0.5, yy + 0.1, fz + 0.5)) return { x: fx + 0.5, y: yy, z: fz + 0.5 };
      }
    }
    return null;
  },
  /* orders for a bot that's away */
  awayOrder(n, steps, from, text, viaClaude) {
    const r = this.away[n]; if (!r) return;
    const f = this.fake(n), say = t => this.say(f, t), st = steps[0] || null, P = G.player;
    const where = () => r.dim !== G.dim ? 'in the ' + (r.dim === 'nether' ? 'Nether' : r.dim === 'end' ? 'End' : 'Overworld') : Math.round(Math.hypot(r.x - P.pos.x, r.z - P.pos.z)) + ' blocks away';
    if (!st) { if (viaClaude) this.chatter(text, from, null); else say(this.awayStatus(n) + ' Say "' + n + ' come back" to call me.'); return; }
    switch (st.c) {
      case 'follow': case 'give': case 'goto': case 'guard':
        if (r.task === 'return') { say('I\'m coming! I\'m ' + where() + '.'); return; }
        r.give = st.c === 'give' ? (st.items && st.items.length ? st.items : 'all') : (r.done && r.res ? (() => { const res = this.findResource(' ' + r.res + ' '), pid = res && this.product(res); return pid && this.countOf(n, pid) ? [{ key: DEFS[pid].key, n: this.countOf(n, pid) }] : null; })() : null);
        r.task = 'return'; r.t = 0; if (r.crumbs && r.dim === G.dim) r.path = r.crumbs.slice().reverse(); r.crumbs = null;
        say(r.dim !== G.dim ? 'Coming! I\'m ' + where() + ', I\'ll come back through the portal.' : 'Coming back! I\'m ' + where() + '.');
        return;
      case 'stay': if (r.task === 'return') r.task = 'stay'; say('Okay, I\'ll stay here.'); return;
      case 'bag': { const b = this.bagOf(n); say(this.bagCount(b) ? 'I have ' + this.bagText(b) + '.' : 'My pockets are empty.'); return; }
      case 'mine':
        if (!!st.res.nether !== (r.dim === 'nether')) { say('I\'m ' + where() + '. Call me back first, then ask me!'); return; }
        Object.assign(r, { task: 'mine', res: st.res.label, left: st.n || 3, bring: !!st.bring, done: false, t: 0 }); say('Okay, I\'ll look for ' + st.res.label + ' here!'); return;
    }
    say('I\'m ' + where() + ' right now! Say "' + n + ' come back" first.');
  },
  awayStatus(n) {
    const r = this.away[n]; if (!r) return '';
    const P = G.player, where = r.dim !== G.dim ? 'in the ' + (r.dim === 'nether' ? 'Nether' : r.dim === 'end' ? 'End' : 'Overworld') : Math.round(Math.hypot(r.x - P.pos.x, r.z - P.pos.z)) + ' blocks away';
    return r.task === 'hunt' ? 'I\'m ' + where + ', hunting (' + Math.max(0, r.left) + ' more to get).' : r.task === 'mine' ? 'I\'m ' + where + ', looking for ' + r.res + ' (' + Math.max(0, r.left) + ' more to find).' : r.task === 'return' ? 'I\'m on my way back, ' + where + '.' : r.task === 'portal' ? 'I\'m walking to the Nether portal.' : 'I\'m ' + where + ', waiting for you.';
  },
  /* the bags of all bots, kept in the browser so things given to a bot stay with it */
  dataKey(old) { return 'blockrealm-botdata-' + (G.seed !== undefined ? G.seed : 'x') + '-' + (old ? Net.nick || '' : this.who()); },
  loadData() {
    const key = this.dataKey(); if (this.dataFor === key) return;
    this.dataFor = key; this.bags = {}; this.away = {};
    let o = null; try { o = JSON.parse(localStorage.getItem(key) || localStorage.getItem(this.dataKey(true)) || 'null'); } catch (e) { o = null; }
    if (!o && this.saved) o = this.saved;
    if (!o || typeof o !== 'object') return;
    const toBag = x => { const bag = {}, special = []; if (x && x.bag) for (const [k, n] of Object.entries(x.bag)) if (ID[k] !== undefined && n > 0) bag[ID[k]] = Math.min(99999, n | 0); if (x && Array.isArray(x.sp)) for (const s of x.sp.slice(0, 64)) if (s && ID[s.k] !== undefined) special.push({ id: ID[s.k], count: Math.max(1, s.c | 0), e: s.e ? cleanEnch(s.e) : undefined, n: s.n ? cleanName(s.n) : undefined }); return { bag, special }; };
    if (o.bags) for (const [n, x] of Object.entries(o.bags)) this.bags[n] = toBag(x);
    if (o.away) for (const [n, r] of Object.entries(o.away)) if (r && typeof r === 'object' && Number.isFinite(r.x) && Number.isFinite(r.z) && ['overworld', 'nether', 'end'].includes(r.dim)) this.away[n] = r;
  },
  /* the bots' names, bags and trips, kept inside the world save as well (so they come back from your
     account even when this device forgets everything) */
  exportData() { this.saveData(); return { names: this.names(), bags: this.dataObj().bags, away: this.away || {}, first: !!(this.firstDone || this.names().length), who: this.who() }; },
  importData(o) {
    this.gaveFirst = false; this.firstDone = false;
    // only your own bots: a copy of someone else's world doesn't hand you their bots and their things
    const slug = n => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!o || typeof o !== 'object' || (o.who && slug(o.who) !== slug(this.who()) && slug(o.who) !== slug(Net.nick))) return;
    if (o.first) this.firstDone = true;
    let has = false;
    try { has = !!localStorage.getItem(this.storeKey()); } catch (e) { has = false; }
    if (!has && Array.isArray(o.names)) this.setNames(o.names.filter(n => typeof n === 'string').slice(0, BOT_MAX));
    let hasData = false;
    try { hasData = !!localStorage.getItem(this.dataKey()); } catch (e) { hasData = false; }
    if (!hasData && (o.bags || o.away)) { try { localStorage.setItem(this.dataKey(), JSON.stringify({ bags: o.bags || {}, away: o.away || {} })); } catch (e) { /* no storage */ } this.dataFor = null; this.saved = o; }
  },
  dataObj() {
    const bags = {};
    for (const [n, b] of Object.entries(this.bags || {})) {
      const bag = {}; for (const [id, c] of Object.entries(b.bag || {})) if (DEFS[id] && c > 0) bag[DEFS[id].key] = c;
      bags[n] = { bag, sp: (b.special || []).map(s => ({ k: DEFS[s.id].key, c: s.count, e: s.e, n: s.n })) };
    }
    return { bags, away: this.away };
  },
  saveData() {
    this.dirty = false;
    for (const m of this.mine()) if (!m.dead) this.saveBag(m);
    const bags = {};
    for (const [n, b] of Object.entries(this.bags || {})) {
      const bag = {}; for (const [id, c] of Object.entries(b.bag || {})) if (DEFS[id] && c > 0) bag[DEFS[id].key] = c;
      bags[n] = { bag, sp: (b.special || []).map(s => ({ k: DEFS[s.id].key, c: s.count, e: s.e, n: s.n })) };
    }
    try { localStorage.setItem(this.dataKey(), JSON.stringify({ bags, away: this.away })); } catch (e) { /* no storage */ }
  },
  saveBag(m) { if (m.bb) (this.bags = this.bags || {})[m.customName] = { bag: m.bb.bag, special: m.bb.special || [] }; },
  bagOf(n) { const m = this.mine().find(o => o.customName === n && !o.dead); return m ? m.bb : (this.bags[n] = this.bags[n] || { bag: {}, special: [] }); },
  bagAdd(n, id, c) { const b = this.bagOf(n); b.bag[id] = (b.bag[id] || 0) + c; this.dirty = true; },
  bagHas(n, id) { return this.count(this.bagOf(n), id) > 0; },
  countOf(n, id) { return this.count(this.bagOf(n), id); },
  /* a bot died: what it carried falls out, like a player's */
  died(m) {
    if (m.remoteCtl || !m.bb) return;
    const b = m.bb;
    for (const [id, n] of Object.entries(b.bag)) { let left = n; while (left > 0) { const k = Math.min(64, left); left -= k; const d = G.spawnDrop(+id, k, m.pos.x, m.pos.y + 0.6, m.pos.z); d.noBot = true; } }
    for (const s of b.special || []) { const d = G.spawnDrop(s.id, s.count, m.pos.x, m.pos.y + 0.6, m.pos.z, undefined, { e: s.e, n: s.n, c: s.c }); d.noBot = true; }
    const had = this.bagCount(b) > 0;
    b.bag = {}; b.special = []; b.gear = null;
    if (this.bags) this.bags[m.customName] = { bag: {}, special: [] };
    this.dirty = true;
    G.ui.message(m.customName + ' died!' + (had ? ' Their things dropped where they fell.' : ''), 'red');
  },
  /* the player goes through a portal: bots with them come too, the others stay where they are */
  leaveDim(to) {
    this.comeAlong = new Set();
    const P = G.player;
    for (const m of this.mine()) {
      if (m.dead) continue;
      const b = m.bb || {};
      const withMe = ['follow', 'guard', 'dance', 'give', 'return'].includes(b.mode) && !b.trip && !(b.lead && b.lead.peer) && m.pos.distanceTo(P.pos) < 24;
      if (withMe) { this.saveBag(m); this.comeAlong.add(m.customName); m.removeSilently(); }
      else this.goAway(m);
    }
    this.saveData();
  },
  /* what a bot holds in its hand for the job it's doing */
  toolFor(m) {
    const b = m.bb, g = this.gear(m);
    if (b.mode === 'attack' || b.mode === 'guard') return g.sword;
    if (b.mode === 'mine' && b.res) return b.res.label === 'wood' ? g.axe : /dirt|sand|gravel|clay|snow/.test(b.res.label) ? g.shovel : b.res.label === 'flowers' ? null : g.pick;
    if (b.mode === 'craft' && b.craft && b.craft.steps[b.craft.i]) return ID[b.craft.steps[b.craft.i].r.out] || null;
    if (b.mode === 'return' || b.mode === 'portal') return g.pick;
    if (b.mode === 'build' && b.plan && b.plan.cells.length) return b.plan.cells[0][3] === ID.water ? ID.water_bucket : b.plan.cells[0][3] || g.shovel;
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
        + 'ACTIONS a bot can do (a plan is a list of steps, done in order): follow (who; also "come back" for a bot that is away - it walks back, never teleports), stay, wander, guard (who), attack (target: a mob type, "monsters", or a player name - only when asked), hunt (target: beef, pork, chicken, wool or food; count), mine (target: wood, stone, dirt, sand, gravel, clay, coal, iron, gold, diamonds, redstone, lapis, emeralds, copper, flowers, pumpkins, melons, netherite scrap, netherite, ancient debris; count; trip: true to go off alone digging until found - rare ores always do; bring: true to come back and hand them over when done. Netherite things mean a trip through the nearest Nether portal and need a diamond pickaxe), craft (target: any item name, e.g. "diamond pickaxe", "netherite pickaxe", "sticks", "bread"; count; uses what the bot carries, walks to a crafting table, furnace or smithing table nearby or puts its own down; netherite gear = the diamond item + 1 netherite ingot at a smithing table), give (who; target: item names to hand over, or empty for everything), goto (target: ' + (this.places().map(p => p.label.replace(/^the |^your /, '')).join(', ') || 'none known') + '), build (target: house, tower, wall, bridge, farm, pool, torches), stairs (digs a staircase from where the player stands up to the surface - for when they are stuck in a cave), dance, jump. When several bots share a job with a count, the count is the total, shared between them.\n'
        + 'ITEMS: players give bots things by throwing them (press Q) near the bot; bots catch them, use the best tools and armor they have (iron ones when they have none) and keep them. A bot that is away (see BOTS AWAY) can only come back, stay, say what it has, or keep searching.\n'
        + 'Recent chat (oldest first):\n' + (Chat.log.slice(-20).map(l => '<' + l.who + '> ' + l.text).join('\n') || '(nothing yet)') + '\n\n'
        + from.name + ' just said: "' + text + '"' + (addressed ? ' (talking to ' + addressed.map(m => m.customName).join(', ') + ')' : '') + '\n\n'
        + 'Reply with JSON only: {"replies":[{"bot":"<bot name>","text":"<what it says>","plan":[{"action":"<action>","target":"<target or empty>","count":<number or 0>,"who":"<player name or empty>","trip":<true or false>,"bring":<true or false>}]}],"remember":"<a short new fact worth remembering about the game or what players like, or empty>"}\n'
        + 'Usually one bot replies (the one spoken to, or whoever fits best); at most three. If players ask for something to be done, the bots asked (or the best ones for the job) agree and put it in their plan - split big jobs between bots (one gets wood while another builds). For a plain chat, plan is []. Do not repeat what a bot already said.';
      const res = await sample.json(prompt, { modelTier: 'quick', cache: false });
      const list = res && Array.isArray(res.replies) ? res.replies.slice(0, 4) : [];
      if (res && typeof res.remember === 'string' && res.remember.trim()) this.remember(res.remember);
      if (!list.length) { fallback(); return; }
      let first = true, delay = 0;
      for (const r of list) {
        if (!r || typeof r.bot !== 'string') continue;
        const an = Object.keys(this.away || {}).find(n => n.toLowerCase() === r.bot.toLowerCase().trim());
        if (an) {
          const said = typeof r.text === 'string' ? r.text : '';
          if (said) { setTimeout(() => this.say(this.fake(an), said), delay); delay += 1100; }
          const st = (Array.isArray(r.plan) ? r.plan : []).slice(0, 3).map(x => this.stepFromClaude(x, from, text)).filter(Boolean);
          if (st.length) { const was = this.say; this.say = () => {}; try { this.awayOrder(an, st, from, text, false); } finally { this.say = was; } }
          first = false; continue;
        }
        const m = bots.find(o => o.customName.toLowerCase() === r.bot.toLowerCase().trim()) || (first ? (addressed && addressed[0]) || bots[0] : null);
        if (!m || m.dead) continue;
        const said = typeof r.text === 'string' ? r.text : '';
        if (said) { setTimeout(() => this.say(m, said), delay); delay += 1100; }
        // "Max, give me your sword": only Max does it, even if the others chat along
        if (addressed && addressed.length && !addressed.includes(m)) { first = false; continue; }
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
      case 'mine': { const r = this.findResource(tgt); return r ? { c: 'mine', res: r, n: n || this.findNumber(' ' + String(text).toLowerCase() + ' '), trip: st.trip === true, bring: st.bring === true } : null; }
      case 'craft': case 'smelt': case 'make': case 'smith': { const t = this.craftTarget(' make' + tgt); return t ? { c: 'craft', key: t.key, n: n || t.n || 1, all: t.all && !n, give: st.bring === true || / (for me|give) /.test(' ' + String(text).toLowerCase() + ' ') } : null; }
      case 'come': case 'come back': case 'return': return { c: 'follow', lead: who || this.findPlayer(tgt, from) };
      case 'hunt': { const f = this.findFood(tgt) || { label: 'food', types: ['cow', 'pig', 'chicken', 'sheep'] }; return { c: 'hunt', types: f.types, label: f.label, n }; }
      case 'attack': { const prey = this.findPrey(' attack' + tgt, from) || { hostile: true }; return prey.me ? null : { c: 'attack', prey }; }
      case 'stairs': return { c: 'stairs' };
      case 'build': return / (stairs|staircase|steps|way up|way out) /.test(tgt) ? { c: 'stairs' } : { c: 'build', what: this.buildWhat(tgt) || 'house' };
      case 'goto': { const pl = this.findPlace(tgt) || this.places().find(p => tgt.includes(p.label.replace(/^the |^your /, ''))); return pl ? { c: 'goto', place: pl } : who ? { c: 'follow', lead: who } : null; }
      case 'follow': return { c: 'follow', lead: who || this.findPlayer(tgt, from) };
      case 'guard': return { c: 'guard', lead: who };
      case 'give': return { c: 'give', lead: who || this.findPlayer(' ', from), items: this.findItems(tgt).map(it => ({ key: it.key, n: it.n || n })) };
      case 'stay': case 'dance': case 'wander': case 'jump': return { c: act };
    }
    return null;
  },
  /* things worth remembering between games (never anything personal) */
  memKey() { return 'blockrealm-botmem-' + G.seed + '-' + this.who(); },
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
    L.push('BOTS (you): ' + this.mine().filter(m => !m.dead).map(m => { const b = m.bb || {}; return m.customName + ' (doing: ' + (b.mode === 'mine' && b.res ? 'getting ' + b.res.label : b.mode === 'build' && b.plan ? 'building a ' + b.plan.what : b.mode === 'attack' && b.prey && b.prey.hunt ? 'hunting' : b.mode === 'goto' && b.dest ? 'going to ' + b.dest.label : b.mode || 'follow') + (b.lead && b.lead.name && b.mode === 'follow' ? ' ' + b.lead.name : '') + ', health ' + Math.round(m.hp) + '/20' + (b.mode === 'craft' && b.craft ? ', crafting ' + this.keyText(b.craft.key, 0) : '') + (b.trip ? (b.trip.done ? ', finished a trip and waiting there' : ', on a trip') : '') + ', using ' + DEFS[this.gear(m).pick].name.toLowerCase() + ' and ' + DEFS[this.gear(m).sword].name.toLowerCase() + (m.botArmor ? ', wearing armor' : '') + (this.bagCount(b) ? ', carrying ' + this.bagText(b) : ', carrying nothing') + (b.queue && b.queue.length ? ', then ' + b.queue.length + ' more jobs' : '') + ', ' + where(m.pos.x, m.pos.z) + ')'; }).join('; ') + '.');
    const aw = Object.keys(this.away || {}).filter(n => this.names().includes(n));
    if (aw.length) L.push('BOTS AWAY (not here, out of sight): ' + aw.map(n => n + ': "' + this.awayStatus(n) + '"' + (this.bagCount(this.bagOf(n)) ? ' carrying ' + this.bagText(this.bagOf(n)) : '')).join('; ') + '.');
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
