'use strict';
/* Online saves. When the game runs from its claude.ai link, every world is also saved to your own
   private corner of the game's database. Some devices (iPads especially) wipe what a game keeps on
   the device after a while, so the online copy is the one that counts:

   - Brothers and sisters often share one account, so online saves belong to a PLAYER (the name you
     play under), not to the account: each player has their own copy of each world.
   - On a device that has forgotten who you are, the game asks "Who's playing?" and lists the
     players saved online. Pick your name and your worlds come back.
   - Opening a world uses your own online copy if this device has none, or if yours online is newer.
     Another player's copy is never used unless you pick it yourself.
   On the plain website there is no account, so worlds are only kept on the device. */

const CLOUD_CHUNK = 80000; // characters per database document (each document holds at most 256 KB)
const slugOf = n => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'player';
const randomName = n => /^Player\d{3}$/.test(n || '');

const Cloud = {
  ready: false, col: null, dev: '', fixList: [], index: [], players: [], timers: {}, pushing: {}, lastPush: {}, status: '',

  /* what happened while starting (kept online so whoever looks after the game can see why something went wrong) */
  logs: [], logT: 0,
  log(m) {
    try {
      this.logs.push(Math.round(performance.now() / 100) / 10 + 's ' + String(m).slice(0, 160));
      if (this.logs.length > 80) this.logs.splice(0, this.logs.length - 80);
      if (!this.col || this.logT) return;
      this.logT = setTimeout(() => { this.logT = 0; try { this.col.doc('log_' + (this.dev || 'x')).set({ v: typeof VERSION_TAG !== 'undefined' ? VERSION_TAG : '', at: Date.now(), nick: (typeof Net !== 'undefined' && Net.nick) || '', acct: G.acct || '', lines: this.logs.slice() }).catch(() => {}); } catch (e) { /* offline */ } }, 3000);
    } catch (e) { /* never matters */ }
  },
  async init() {
    try { await this.init2(); } catch (e) { this.log('init error: ' + (e && e.message)); }
  },
  async init2() {
    this.log('start');
    let knowsMe = false;
    try { knowsMe = !!localStorage.getItem('blockrealm-nick'); } catch (e) { knowsMe = false; }
    const use = n => (window.claude && window.claude.use ? window.claude.use(n).catch(() => null) : Promise.resolve(null));
    const [db, user] = await Promise.all([use('db'), use('user')]);
    if (!db || !user || typeof user.id !== 'function') return;
    let uid = null;
    try { uid = await user.id(); } catch (e) { uid = null; }
    if (!uid) return;
    this.col = db.collection('data/users/' + uid);
    this.log('db ok');
    this.dev = deviceId();
    this.ready = true;
    await this.readPlayers();
    await this.readAccounts();
    // which player is this? The device remembers the account it was last signed in to (until it
    // forgets: then you type your name and you're back in your account)
    let id = null; try { id = localStorage.getItem('blockrealm-acct'); } catch (e) { id = null; }
    let oldNick = ''; try { oldNick = localStorage.getItem('blockrealm-nick') || ''; } catch (e) { oldNick = ''; }
    let acct = this.accounts.find(a => a.id === id) || null;
    if (!acct && oldNick && !randomName(oldNick)) acct = this.accounts.find(a => a.id === slugOf(oldNick)) || null;
    if (!acct && this.accounts.length === 1 && !oldNick) acct = this.accounts[0]; // the only player here
    if (!acct && oldNick && !randomName(oldNick) && !this.accounts.length) acct = await this.makeAccount(oldNick); // played before accounts
    this.log('accounts ' + this.accounts.map(a => a.id).join(',') + ' saved=' + id + ' nick=' + oldNick + ' found=' + (acct && acct.id));
    if (!acct) { const box = document.querySelector('.copy-pick'); if (box) box.remove(); this.log('ask name'); acct = await G.ui.signIn(); this.log('signed in ' + (acct && acct.id)); }
    if (acct) await this.useAccount(acct, oldNick);
    try { await this.pullList(); } catch (e) { this.log('list error ' + (e && e.message)); }
    this.log('ready, worlds: ' + G.worldList().map(w => w.id).join(','));
  },

  /* ---------- player accounts: every player here has their own name, worlds and bots ----------
     Names are unique on this account: typing your name takes you to your account; nobody else can
     make one with the same name, and you can change yours any time (you keep everything). */
  accounts: [],
  async readAccounts() {
    let list = null;
    try { const snap = await this.col.doc('accounts').get(); if (snap.exists && Array.isArray(snap.data().list)) list = snap.data().list; } catch (e) { list = null; }
    if (!list) {
      // first time: everyone who already saved a world here gets an account under that name
      list = [];
      for (const p of this.players) if (!list.find(a => a.id === slugOf(p.name))) list.push({ id: slugOf(p.name), name: p.name, last: p.last || 0 });
      try { const me = await this.col.doc('me').get(); if (me.exists && typeof me.data().name === 'string' && !randomName(me.data().name) && !list.find(a => a.id === slugOf(me.data().name))) list.push({ id: slugOf(me.data().name), name: me.data().name, last: me.data().last || 0 }); } catch (e) { /* none */ }
      if (list.length) await this.saveAccounts(list);
    }
    // copies: what the database hands back can't be changed (iPads stop with "readonly property")
    this.accounts = list.filter(a => a && typeof a.id === 'string' && typeof a.name === 'string' && a.name).map(a => Object.assign({}, a));
    return this.accounts;
  },
  async saveAccounts(list) { this.accounts = list || this.accounts; try { await this.col.doc('accounts').set({ list: this.accounts.slice(0, 40) }); } catch (e) { /* offline */ } },
  findAccount(name) { const sl = slugOf(name); return this.accounts.find(a => slugOf(a.name) === sl || a.id === sl) || null; },
  async makeAccount(name) {
    name = Net.clean(name);
    if (!name || this.findAccount(name)) return null;
    let id = slugOf(name); for (let i = 2; this.accounts.find(a => a.id === id); i++) id = slugOf(name) + i;
    const a = { id, name, made: Date.now(), last: Date.now() };
    await this.readAccounts(); if (this.findAccount(name)) return this.findAccount(name);
    await this.saveAccounts(this.accounts.concat([a]));
    return a;
  },
  async useAccount(a, oldNick) {
    a = this.accounts.find(x => x.id === a.id) || Object.assign({}, a);
    G.acct = a.id; this.acct = a;
    const step = (n, f) => { try { f(); } catch (e) { this.log(n + ' error: ' + (e && e.message)); } };
    step('button', () => { const sw = document.getElementById('switch-player'); if (sw) sw.hidden = false; });
    try { localStorage.setItem('blockrealm-acct', a.id); } catch (e) { /* no storage */ }
    step('nick', () => Net.setNick(a.name, true));
    step('face', () => { if (G.ui.renderNameFace) G.ui.renderNameFace(); });
    step('old worlds', () => { if (G.claimOldWorlds) G.claimOldWorlds(); });
    try { a.last = Date.now(); } catch (e) { /* keep going */ }
    this.saveAccounts();
    this.log('account ' + a.id);
    step('after', () => { if (G.afterAccount) G.afterAccount(); });
  },
  /* change your name: only to one nobody else here has */
  async rename(name) {
    name = Net.clean(name);
    if (!this.acct || !name) return 'empty';
    await this.readAccounts();
    const other = this.findAccount(name);
    if (other && other.id !== this.acct.id) return 'used';
    const a = this.accounts.find(x => x.id === this.acct.id) || this.acct;
    const i = this.accounts.indexOf(a), c = Object.assign({}, a, { name }); if (i >= 0) this.accounts[i] = c; this.acct = c; await this.saveAccounts();
    return 'ok';
  },
  /* someone else wants to play on this device */
  async switchPlayer() {
    if (!this.ready) return;
    await this.readAccounts();
    const a = await G.ui.signIn(true);
    if (a) { if (G.state !== 'title' && G.save) G.save({ now: true }); await this.useAccount(a); this.pullList(); }
  },
  async readPlayers() {
    try {
      const snap = await this.col.doc('players').get();
      const list = snap.exists && Array.isArray(snap.data().list) ? snap.data().list : [];
      this.players = list.filter(p => p && typeof p.name === 'string' && p.name && !randomName(p.name)).sort((a, b) => (b.last || 0) - (a.last || 0));
    } catch (e) { this.players = []; }
    return this.players;
  },

  /* every online copy: [{id, p (player) or dev (device, older backups), nick, name, seed, mode, last}] */
  async readIndex() {
    const out = [];
    try {
      const snap = await this.col.doc('backups').get();
      const list = snap.exists && Array.isArray(snap.data().list) ? snap.data().list : [];
      for (const b of list) if (b && typeof b.id === 'string' && (typeof b.p === 'string' || typeof b.dev === 'string')) out.push(b);
      const old = await this.col.doc('worlds').get();
      const ol = old.exists && Array.isArray(old.data().list) ? old.data().list : [];
      for (const w of ol) if (w && typeof w.id === 'string') out.push({ id: w.id, dev: 'old', nick: '', name: w.name, seed: w.seed, mode: w.mode, last: +w.last || 0 });
    } catch (e) { /* offline */ }
    this.index = out;
    return out;
  },

  me() { return G.acct || slugOf(typeof Net !== 'undefined' ? Net.nick : ''); },
  mine(id) { return this.index.find(b => b.id === id && b.p === this.me()) || null; },

  /* worlds saved online that this device doesn't have join the list (they're only fetched when opened).
     Your own worlds come first; worlds only other players have are listed too, so you can join them. */
  async pullList() {
    if (!this.ready) return;
    const idx = await this.readIndex(), me = this.me();
    const local = G.worldList();
    let changed = false;
    const ordered = idx.slice().sort((a, b) => (a.p === me ? 0 : 1) - (b.p === me ? 0 : 1) || (b.last || 0) - (a.last || 0));
    for (const b of ordered) {
      if (local.find(x => x.id === b.id)) continue;
      local.push({ id: b.id, name: String(b.name || 'My World').slice(0, 32), seed: b.seed, mode: b.mode === 'creative' ? 'creative' : 'survival', last: +b.last || 0, cloud: true });
      changed = true;
    }
    if (changed) { local.sort((a, b) => (b.last || 0) - (a.last || 0)); G.writeWorldList(local); }
    this.status = 'Your worlds are saved online too.';
    G.ui.renderWorldList();
    // this device had forgotten your worlds (iPads do that): go back to the one YOU played last
    if (G.afterCloudList) G.afterCloudList(idx.filter(b => b.p === me).sort((a, b) => (b.last || 0) - (a.last || 0))[0] || null);
  },

  copiesOf(id) {
    return this.index.filter(b => b.id === id).sort((a, b) => (b.last || 0) - (a.last || 0));
  },

  prefix(c) { return c.p ? 'p_' + c.p + '_' + c.id : c.dev === 'old' ? 'w_' + c.id : 'b_' + c.dev + '_' + c.id; },

  /* fetch one online copy of a world; returns the saved text, or null */
  async pull(c) {
    if (!this.ready || !c) return null;
    try {
      const pre = this.prefix(c);
      const meta = await this.col.doc(pre).get();
      if (!meta.exists) return null;
      const parts = +meta.data().parts || 0;
      let text = '';
      for (let i = 0; i < parts; i++) {
        const p = await this.col.doc(pre + '_' + i).get();
        if (!p.exists || typeof p.data().d !== 'string') return null;
        text += p.data().d;
      }
      JSON.parse(text); // only hand back a complete, readable save
      return text;
    } catch (e) { return null; }
  },

  /* a saved world put back for a player (by whoever looks after the game), used once */
  async restoreFor(id) {
    if (!this.ready) return null;
    // 'gift_' copies are only picked up by games that understand saves listing their block numbers
    for (const kind of ['gift_', 'restore_']) {
      const r = await this.restoreFrom(kind + this.me() + '_' + id);
      if (r) return r;
    }
    return null;
  },
  /* is there a lost world waiting for this player (without using it up)? */
  async hasRestore(id) {
    if (!this.ready) return false;
    for (const kind of ['gift_', 'restore_']) {
      try { const m = await this.col.doc(kind + this.me() + '_' + id).get(); if (m.exists && !m.data().done) return true; } catch (e) { /* offline */ }
    }
    return false;
  },
  async restoreFrom(pre) {
    try {
      const meta = await this.col.doc(pre).get();
      if (!meta.exists || meta.data().done) return null;
      const m = meta.data(), parts = +m.parts || 0;
      let text = '';
      for (let i = 0; i < parts; i++) {
        const p = await this.col.doc(pre + '_' + i).get();
        if (!p.exists || typeof p.data().d !== 'string') return null;
        text += p.data().d;
      }
      JSON.parse(text);
      await this.col.doc(pre).set(Object.assign({}, m, { done: true, usedAt: Date.now() }));
      return { text, from: typeof m.from === 'string' ? m.from.slice(0, 40) : '' };
    } catch (e) { return null; }
  },

  /* blocks known to be wrong in a world (left by whoever looks after the game): [dim, x, y, z, wrong id, right id] */
  async loadFixes(id) {
    this.fixList = [];
    if (!this.ready) return;
    try {
      const snap = await this.col.doc('fix_' + id).get();
      const l = snap.exists && Array.isArray(snap.data().list) ? snap.data().list : [];
      this.fixList = l.filter(e => Array.isArray(e) && e.length === 6 && e.every(Number.isInteger) && DEFS[e[5]] && DEFS[e[5]].isBlock);
    } catch (e) { this.fixList = []; }
  },

  /* upload soon (at most every 60 seconds per world), or right away when asked */
  queue(id, now) {
    if (!this.ready || !id) return;
    clearTimeout(this.timers[id]);
    const wait = now ? 0 : Math.max(0, 60000 - (Date.now() - (this.lastPush[id] || 0)));
    this.timers[id] = setTimeout(() => this.push(id), wait);
  },

  keptBig: {},
  async push(id) {
    if (!this.ready || this.pushing[id]) return;
    let text = null;
    text = G.readSave ? G.readSave(id) : null;
    if (!text && G.worldId === id && G.lastSaveText) text = G.lastSaveText; // storage refused it: still save online
    if (!text) return;
    this.pushing[id] = true;
    try {
      const nick = (typeof Net !== 'undefined' && Net.nick) || 'Player', p = this.me();
      const entry = G.findWorld(id) || {}, last = entry.last || Date.now();
      const c = { id, p }, pre = this.prefix(c), parts = Math.ceil(text.length / CLOUD_CHUNK);
      // a much bigger copy online is never lost: it's kept aside before a small (new) one goes over it
      if (!this.keptBig[pre]) {
        this.keptBig[pre] = true;
        try {
          const om = await this.col.doc(pre).get(), op = om.exists ? +om.data().parts || 0 : 0;
          if (op > parts) {
            let old = '';
            for (let i = 0; i < op; i++) { const d = await this.col.doc(pre + '_' + i).get(); old += d.exists ? d.data().d || '' : ''; }
            if (old.length > text.length * 1.3 + 20000) {
              const kp = 'keep_' + p + '_' + id, km = await this.col.doc(kp).get();
              if (!km.exists || (+km.data().size || 0) < old.length) {
                for (let i = 0; i < op; i++) await this.col.doc(kp + '_' + i).set({ d: old.slice(i * CLOUD_CHUNK, (i + 1) * CLOUD_CHUNK) });
                await this.col.doc(kp).set({ parts: op, size: old.length, kept: Date.now() });
              }
            }
          }
        } catch (e) { /* keep going */ }
      }
      for (let i = 0; i < parts; i++) await this.col.doc(pre + '_' + i).set({ d: text.slice(i * CLOUD_CHUNK, (i + 1) * CLOUD_CHUNK) });
      await this.col.doc(pre).set({ parts, last, nick });
      const snap = await this.col.doc('backups').get();
      let list = snap.exists && Array.isArray(snap.data().list) ? snap.data().list : [];
      list = list.filter(b => b && !(b.id === id && b.p === p));
      const row = { id, p, nick, name: entry.name || 'My World', seed: entry.seed, mode: entry.mode, last };
      list.unshift(row);
      await this.col.doc('backups').set({ list: list.slice(0, 150) });
      this.index = this.index.filter(b => !(b.id === id && b.p === p)); this.index.unshift(row);
      // remember this player, so a device that forgot can ask "Who's playing?"
      if (!randomName(nick)) {
        const ps = await this.col.doc('players').get();
        let pl = ps.exists && Array.isArray(ps.data().list) ? ps.data().list : [];
        const was = pl.find(x => x && slugOf(x.name) === p);
        if (!was || Date.now() - (was.last || 0) > 3600000 || was.name !== nick) {
          pl = pl.filter(x => x && slugOf(x.name) !== p);
          pl.unshift({ name: nick, last: Date.now() });
          await this.col.doc('players').set({ list: pl.slice(0, 20) });
        }
      }
      this.lastPush[id] = Date.now();
    } catch (e) { /* try again next time */ }
    this.pushing[id] = false;
  },

  /* deleting a world removes this player's online copy only */
  async remove(id) {
    if (!this.ready) return;
    const p = this.me();
    try {
      const snap = await this.col.doc('backups').get();
      const list = snap.exists && Array.isArray(snap.data().list) ? snap.data().list : [];
      await this.col.doc('backups').set({ list: list.filter(b => b && !(b.id === id && (b.p === p || b.dev === this.dev))) });
      await this.col.doc(this.prefix({ id, p })).delete();
      this.index = this.index.filter(b => !(b.id === id && (b.p === p || b.dev === this.dev)));
    } catch (e) { /* best effort */ }
  },
};
