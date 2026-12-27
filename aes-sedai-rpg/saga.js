// The Saga: you are the Aes Sedai who finds the Dragon Reborn, walking the road the books gave to
// Moiraine. Eleven chapters from Winternight to Tarmon Gai'don. Your Ajah, your years in the shawl,
// your Warder, and every choice and battle you win or lose are written into the Pattern ledger, and
// the ledger decides who lives and how the Last Battle ends.

import { clamp, dist } from './util.js';
import { T, TILE, TileMap } from './world.js';
import { AJAHS } from './player.js';
import { buildTown, buildCountry, buildRuins } from './assignments.js';

const at = (c, r) => ({ x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 });

// ---------------------------------------------------------------------------
// Characters, origins and years of service
// ---------------------------------------------------------------------------

export const CHARACTERS = {
  rand: { name: 'Rand al\'Thor', role: 'The Dragon Reborn', him: true, color: '#9e2a2a', accent: '#e0b040', hpMult: 2.4, ranged: { damage: 24, range: 360, cooldown: 0.9, color: '#ffe9a8' } },
  mat: { name: 'Mat Cauthon', role: 'Of the Two Rivers', him: true, color: '#6a4a2a', accent: '#d0d0d0', hpMult: 1.5, damageMult: 1.7 },
  perrin: { name: 'Perrin Aybara', role: 'Of the Two Rivers', him: true, color: '#5a4a32', accent: '#e0c060', hpMult: 2, damageMult: 2 },
  egwene: { name: 'Egwene al\'Vere', role: 'Of Emond\'s Field', color: '#f4f1ea', accent: '#2e9e4f', hpMult: 1, ranged: { damage: 14, range: 320, cooldown: 1.1, color: '#ff8a3a' } },
  nynaeve: { name: 'Nynaeve al\'Meara', role: 'The Wisdom', color: '#e1c12b', accent: '#2e5a2e', hpMult: 1.2, ranged: { damage: 16, range: 320, cooldown: 1.2, color: '#9effa0' } },
  elayne: { name: 'Elayne Trakand', role: 'Daughter-Heir of Andor', color: '#c84a4a', accent: '#e8d090', hpMult: 1, ranged: { damage: 15, range: 330, cooldown: 1.1, color: '#cfefff' } },
  siuan: { name: 'Siuan Sanche', role: 'The Amyrlin Seat', color: '#2f6fd6', accent: '#f0c060' },
  warder: { name: 'Your Warder', role: 'Bonded Warder', him: true, color: '#556655', accent: '#cfd6dc', hpMult: 1.8, damageMult: 1.8 },
};

export const FATE_LABELS = {
  alive: 'Alive',
  dead: 'Dead',
  stilled: 'Stilled',
  damane: 'Collared by the Seanchan',
  exiled: 'Exiled',
  none: 'Never bonded',
};

/** How long the player has worn the shawl. Applied once, at creation. */
export const SERVICE = {
  new: {
    label: 'Newly raised',
    years: 'Raised to the shawl a year ago',
    description: 'Little power yet and little name, but more room to grow. Older sisters treat you as a girl in a borrowed shawl.',
    level: 4, prestige: 40, statPoints: 6, potential: 2, favor: 45, conflict: 0,
  },
  seasoned: {
    label: 'Seasoned',
    years: 'Some twenty years in the shawl',
    description: 'Solid strength and a name the Hall knows. You may have been Accepted alongside Siuan Sanche.',
    level: 7, prestige: 120, statPoints: 12, potential: 3, favor: 55, conflict: 0,
  },
  veteran: {
    label: 'Veteran',
    years: 'Eighty years and more in the shawl',
    description: 'Great strength and a long reputation. You know the Hall\'s every corridor, and you have made enemies in most of them.',
    level: 10, prestige: 220, statPoints: 18, potential: 3, favor: 65, conflict: 25,
  },
};

/** Why you went looking for the Dragon Reborn. */
export const ORIGINS = {
  siuan: {
    label: 'Siuan sent me',
    description: 'You and Siuan Sanche share a secret older than her stole: the two of you heard the Foretelling of the Dragon\'s birth. She sent you, and only you.',
    needs: ['seasoned', 'veteran'],
  },
  prophecy: {
    label: 'The Prophecies sent me',
    description: 'You read the Karaethon Cycle until its verses came true around you, and went looking on your own. The Amyrlin merely allowed it.',
  },
  ajah: {
    label: 'My Ajah sent me',
    description: 'The head of your Ajah charged you to find the man who would be the Dragon. What she means you to do with him depends on your Ajah.',
  },
};

// ---------------------------------------------------------------------------
// Saga state
// ---------------------------------------------------------------------------

export function defaultSaga({ service = 'seasoned', origin = 'prophecy', warder = null } = {}) {
  return {
    version: 1,
    service,
    origin,
    warder,
    completed: {},
    fates: {
      rand: 'alive', mat: 'alive', perrin: 'alive', egwene: 'alive', nynaeve: 'alive', elayne: 'alive', siuan: 'alive',
      warder: warder ? 'alive' : 'none',
    },
    world: {
      randTrust: 50,
      siuanTrust: origin === 'siuan' ? 80 : 50,
      towerKnows: 0,
      allegiance: null,
      blackAjah: 'hidden',
      matDagger: 'none',
      tamHealed: false,
      egweneWithYou: true,
      followed: null,
      greenMan: 'alive',
      hornSafe: true,
      fainCaptured: false,
      callandor: false,
      lanfear: 'free',
      lost: false,
      taintCleansed: false,
    },
    lastWeek: 0,
    log: [],
    ending: null,
  };
}

export function normalizeSaga(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const base = defaultSaga({ service: raw.service, origin: raw.origin, warder: raw.warder });
  return {
    ...base,
    ...raw,
    completed: { ...(raw.completed ?? {}) },
    fates: { ...base.fates, ...(raw.fates ?? {}) },
    world: { ...base.world, ...(raw.world ?? {}) },
    log: Array.isArray(raw.log) ? raw.log.slice(-80) : [],
  };
}

// ---------------------------------------------------------------------------
// Map builders
// ---------------------------------------------------------------------------

function buildVillage(rng) {
  const m = new TileMap(50, 34, T.GRASS, rng.int(1, 1e6));
  m.outline(0, 0, 50, 34, T.HEDGE);
  m.rect(1, 16, 48, 2, T.PATH);
  m.rect(20, 1, 2, 32, T.PATH);
  m.rect(17, 12, 8, 10, T.GRASS);
  m.rect(19, 14, 3, 3, T.WATER);
  for (const [c, r, w, h] of [[6, 5, 6, 5], [26, 4, 6, 5], [8, 22, 6, 5], [27, 23, 6, 5], [34, 9, 5, 4]]) {
    m.rect(c, r, w, h, T.WOOD);
    m.outline(c, r, w, h, T.WALL);
    m.set(c + Math.floor(w / 2), r + h - 1, T.WOOD);
  }
  m.rect(41, 13, 7, 7, T.WOOD);
  m.outline(41, 13, 7, 7, T.WALL);
  m.set(41, 16, T.WOOD);
  for (let i = 0; i < 26; i++) {
    const c = rng.int(2, 47);
    const r = rng.int(2, 31);
    if (m.get(c, r) === T.GRASS && Math.abs(r - 16) > 2) m.set(c, r, rng.chance(0.6) ? T.HEDGE : T.PILLAR);
  }
  return { map: m, spawn: at(3, 16.5) };
}

function buildBlight(rng) {
  const m = new TileMap(52, 36, T.BLIGHT, rng.int(1, 1e6));
  m.outline(0, 0, 52, 36, T.WALL);
  for (let i = 0; i < 30; i++) m.rect(rng.int(4, 46), rng.int(3, 31), rng.int(1, 3), rng.int(1, 2), T.HEDGE);
  // The Eye: a living green hollow in the middle of the Blight.
  for (let r = 11; r <= 24; r++) for (let c = 18; c <= 34; c++) if ((c - 26) ** 2 / 64 + (r - 17.5) ** 2 / 42 <= 1) m.set(c, r, T.GRASS);
  m.rect(25, 16, 3, 3, T.WATER);
  m.rect(1, 16, 5, 4, T.DIRT);
  return { map: m, spawn: at(3, 17.5) };
}

function buildKeep(rng) {
  const m = new TileMap(46, 34, T.FLOOR, rng.int(1, 1e6));
  m.outline(0, 0, 46, 34, T.WALL);
  m.outline(8, 6, 30, 22, T.WALL);
  m.rect(9, 7, 28, 20, T.MARBLE);
  for (const c of [22, 23]) m.set(c, 27, T.MARBLE);
  m.set(8, 16, T.MARBLE);
  m.set(37, 16, T.MARBLE);
  m.rect(19, 9, 8, 4, T.CARPET);
  m.rect(1, 29, 44, 4, T.DIRT);
  for (const [c, r] of [[12, 10], [33, 10], [12, 23], [33, 23]]) m.rect(c, r, 2, 2, T.PILLAR);
  return { map: m, spawn: at(22.5, 14) };
}

function buildStone() {
  const m = new TileMap(56, 40, T.FLOOR, 1987);
  m.outline(0, 0, 56, 40, T.WALL);
  // The Heart of the Stone, behind its great doors.
  m.rect(19, 1, 18, 12, T.WALL);
  m.rect(20, 2, 16, 10, T.MARBLE);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    m.set(Math.round(28 + Math.cos(a) * 6), Math.round(7 + Math.sin(a) * 3.5), T.PILLAR);
  }
  m.set(27, 12, T.MARBLE);
  m.set(28, 12, T.MARBLE);
  // Wings of cells to the west and east.
  m.rect(18, 13, 1, 26, T.WALL);
  m.rect(37, 13, 1, 26, T.WALL);
  for (const r of [20, 21, 31, 32]) {
    m.set(18, r, T.FLOOR);
    m.set(37, r, T.FLOOR);
  }
  for (const [x0, door] of [[2, 13], [41, 41]]) {
    for (const r0 of [14, 20, 26, 32]) {
      m.outline(x0, r0, 12, 5, T.WALL);
      m.rect(x0 + 1, r0 + 1, 10, 3, T.WOOD);
      m.set(door, r0 + 2, T.FLOOR);
    }
  }
  m.rect(20, 14, 16, 24, T.MARBLE);
  m.rect(26, 35, 4, 4, T.CARPET);
  return { map: m, spawn: at(28, 37) };
}

function buildWaste(rng) {
  const m = new TileMap(52, 36, T.DIRT, rng.int(1, 1e6));
  m.outline(0, 0, 52, 36, T.WALL);
  for (let i = 0; i < 24; i++) m.rect(rng.int(4, 46), rng.int(3, 31), rng.int(1, 3), rng.int(1, 2), T.WALL);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    m.set(Math.round(26 + Math.cos(a) * 5), Math.round(18 + Math.sin(a) * 4), T.PILLAR);
  }
  m.rect(24, 17, 4, 3, T.MARBLE);
  m.rect(1, 16, 5, 4, T.DIRT);
  return { map: m, spawn: at(3, 17.5) };
}

function buildDocks(rng) {
  const built = buildTown(rng);
  const m = built.map;
  m.rect(1, 29, 50, 6, T.WATER);
  for (const c of [8, 22, 36]) m.rect(c, 29, 3, 5, T.WOOD);
  return built;
}

function tint(run, color) {
  run.addRenderer((ctx) => {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, run.map.width, run.map.height);
    ctx.restore();
  }, { under: true });
}

/** Drifting silver fog that eats anything it touches (Mashadar). */
function mashadar(run, count) {
  const blobs = [];
  for (let i = 0; i < count; i++) {
    const p = run.randomOpen({ minFromPlayer: 260 });
    blobs.push({ x: p.x, y: p.y, r: 46 + run.rng.range(0, 20), a: run.rng.range(0, Math.PI * 2) });
  }
  run.addRenderer((ctx, time) => {
    for (const b of blobs) {
      ctx.fillStyle = `rgba(200, 210, 230, ${0.25 + Math.sin(time * 2 + b.a) * 0.08})`;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }, { under: true });
  run.on('update', (dt) => {
    const p = run.player;
    for (const b of blobs) {
      b.a += (run.rng.next() - 0.5) * dt;
      const nx = b.x + Math.cos(b.a) * 30 * dt;
      const ny = b.y + Math.sin(b.a) * 30 * dt;
      if (!run.map.isSolidAt(nx, ny)) {
        b.x = nx;
        b.y = ny;
      } else b.a += Math.PI / 2;
      if (dist(p.x, p.y, b.x, b.y) < b.r && !p.downed) {
        run.game.harmPlayer(10 * dt, null);
        run.game.weaver.channel.add(3 * dt);
        if (!run.flags.mashadarWarned) {
          run.flags.mashadarWarned = true;
          run.toast('Mashadar! The silver fog burns where it touches. Keep clear of it.', 'danger');
        }
      }
      for (const w of run.allies.warders) {
        if (!w.downed && !w.dead && dist(w.x, w.y, b.x, b.y) < b.r) w.takeDamage(8 * dt);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Shared mission helpers
// ---------------------------------------------------------------------------

const S = (run) => run.game.saga;
const W = (run) => run.game.saga.state.world;
const ajahIs = (run, ...ids) => ids.includes(run.player.ajah);

function prep(run) {
  run.typeLabel = 'The Saga';
  run.on('playerDowned', () => run.fail('fallen'));
}

/** Spawns the characters of the story who are alive and with you. */
function companions(run, keys, near) {
  const out = {};
  keys.forEach((key, i) => {
    const a = S(run).spawnAlly(run, key, near.x - 40 + (i % 4) * 26, near.y + 40 + Math.floor(i / 4) * 26);
    if (a) out[key] = a;
  });
  S(run).spawnWarder(run);
  return out;
}

/** A line of narration your Ajah adds to a scene. */
function ajahLine(run, lines) {
  const line = lines[run.player.ajah];
  return line ? [{ speaker: `The ${AJAHS[run.player.ajah].name} in you`, tone: 'narration', text: line }] : [];
}

const STORY_FAILURE = (text) => ({ prestige: -10, strike: false, text });

// ---------------------------------------------------------------------------
// The chapters
// ---------------------------------------------------------------------------

export const CHAPTERS = [
  { id: 'saga_winternight', book: 'The Eye of the World', title: 'Winternight' },
  { id: 'saga_logoth', book: 'The Eye of the World', title: 'Shadar Logoth' },
  { id: 'saga_eye', book: 'The Eye of the World', title: 'The Eye of the World' },
  { id: 'saga_faldara', book: 'The Great Hunt', title: 'Fal Dara' },
  { id: 'saga_falme', book: 'The Great Hunt', title: 'Falme' },
  { id: 'saga_tear', book: 'The Dragon Reborn', title: 'The Stone of Tear' },
  { id: 'saga_rhuidean', book: 'The Shadow Rising', title: 'Rhuidean and the Broken Tower' },
  { id: 'saga_docks', book: 'The Fires of Heaven', title: 'The Docks of Cairhien' },
  { id: 'saga_dumai', book: 'Lord of Chaos', title: 'Dumai\'s Wells' },
  { id: 'saga_cleansing', book: 'Winter\'s Heart', title: 'The Cleansing of Saidin' },
  { id: 'saga_last', book: 'A Memory of Light', title: 'Tarmon Gai\'don' },
];

const story = (def) => ({
  type: 'combat',
  chapter: 'The Wheel of Time',
  story: true,
  free: true,
  retryable: false,
  repeatable: false,
  ...def,
  requires: { minRank: 'aes_sedai', custom: (game) => game.saga.gate(def.id) },
});

export const SAGA_MISSIONS = [
  // ── I. Winternight ─────────────────────────────────────────────────────
  story({
    id: 'saga_winternight',
    title: 'Winternight',
    summary: 'Emond\'s Field, in the Two Rivers. Three young men there are ta\'veren, and one of them is the Dragon Reborn. The Shadow knows it too.',
    rewards: { xp: 160, prestige: 15 },
    failure: STORY_FAILURE(() => 'The Myrddraal escaped into the night, and half of Emond\'s Field burned behind it. Tam al\'Thor did not live to see the dawn. Rand will not forget that you were there.'),
    async briefing(ctx) {
      const s = ctx.game.saga.state;
      const p = ctx.player;
      await ctx.say([
        { speaker: 'Narrator', tone: 'narration', text: `The Two Rivers, at the end of a winter that would not end. You came to Emond's Field as the Lady ${p.name}, a noblewoman with coin to spend and questions about old stories. ${s.warder ? `${s.warder.name} came with you, saying little and seeing everything.` : 'You came alone.'}` },
        { speaker: 'Narrator', tone: 'narration', text: s.origin === 'siuan' ? 'Twenty years ago you and Siuan Sanche heard a Foretelling: the Dragon was Reborn on the slopes of Dragonmount. You have searched ever since. Here, at last, are three young men the Pattern bends around.' : s.origin === 'ajah' ? `The head of the ${p.ajahDef.name} Ajah sent you to find the man the Prophecies speak of. Here, at last, are three young men the Pattern bends around.` : 'Verse by verse the Karaethon Cycle led you here. Three young men the Pattern bends around: Rand al\'Thor, Mat Cauthon, Perrin Aybara.' },
        ...ajahLine({ player: p }, {
          red: 'You are Red. If one of these boys can channel, your Ajah has always known what must be done with him. You have not yet decided whether you agree.',
          blue: 'You are Blue, and a cause has found you at last. Whatever these boys are, the world will turn on them.',
          green: 'You are Green. The Last Battle is coming, and you have been waiting for it all your life.',
          yellow: 'You are Yellow. Before anything else, you notice who is sick in this village, and who will be.',
          brown: 'You are Brown. Somewhere in a thousand books lies an answer to what these boys are; you mean to find it.',
          gray: 'You are Gray. A village wary of strangers is a negotiation like any other.',
          white: 'You are White. The Prophecies are a proof waiting for its final step, and the step is here.',
        }),
      ]);
      const honesty = await ctx.ask({
        speaker: 'Nynaeve al\'Meara, the Wisdom',
        text: 'You ask a great many questions about our young people, my lady. I would like to know why.',
        choices: [
          { label: 'Keep your guise. "Old stories interest me, Wisdom."', value: 'guise', detail: 'As the stories go' },
          { label: 'Tell her the truth: you are Aes Sedai.', value: 'truth', detail: 'Nynaeve distrusts Aes Sedai, but she respects honesty' },
        ],
      });
      if (honesty === 'truth') {
        s.world.nynaeveRespect = true;
        await ctx.say([{ speaker: 'Nynaeve al\'Meara', text: 'Aes Sedai. In Emond\'s Field. Light help us. Well, at least you had the decency to say so.' }]);
      }
      await ctx.say([{ speaker: 'Narrator', tone: 'danger', text: 'That night, Winternight, the horns come out of the dark. Trollocs pour into the village, and a pale, eyeless shape glides behind them.' }]);
      return true;
    },
    setup(run) {
      prep(run);
      run.useMap(buildVillage(run.rng));
      tint(run, '#8a90b8');
      companions(run, [], run.player);
      const inn = run.allies.addStructure({ id: 'inn', name: 'The Winespring Inn', ...at(21, 11), radius: 30, hp: 260, color: '#c9a46b' });
      const farm = run.allies.addStructure({ id: 'farm', name: 'The al\'Thor farm', ...at(44.5, 16.5), radius: 34, hp: 200, color: '#c9a46b' });
      run.flags.farm = farm;
      run.objective({ id: 'trollocs', label: 'Drive the Trollocs out of Emond\'s Field', target: 10 });
      run.objective({ id: 'fade', label: 'Kill the Myrddraal', hidden: true });
      run.objective({ id: 'farm', label: 'Bonus: keep the al\'Thor farm standing', optional: true, reward: { prestige: 10 } });
      for (const [c, r, goal] of [[10, 2, inn], [30, 2, inn], [47, 4, farm], [47, 30, farm], [12, 31, inn]]) run.group('trolloc', 2, at(c, r).x, at(c, r).y, 30, { goal });
      run.on('enemyKilled', (e) => {
        if (e.type === 'trolloc' && !run.flags.fadeOut) {
          run.progress('trollocs');
          if (run.obj('trollocs').done) {
            run.flags.fadeOut = true;
            run.reveal('fade');
            const pos = at(46, 3);
            run.flags.fade = run.spawn('myrddraal', pos.x, pos.y, { scale: run.scale * 0.85 }).id;
            run.group('trolloc', 3, pos.x, pos.y, 40, { linkedTo: run.flags.fade });
            run.toast('The Myrddraal comes for the al\'Thor farm itself.', 'danger');
          }
        }
        if (e.id === run.flags.fade) {
          if (!farm.destroyed && farm.hp > farm.maxHp * 0.5) run.complete('farm');
          run.after(1, (r) => r.succeed());
        }
      });
      run.on('structureDestroyed', (st) => {
        run.failObjective('farm');
        if (st.id === 'inn') run.fail('village');
      });
      run.on('structureDamaged', (st) => {
        if (st.id === 'farm' && st.hp < st.maxHp * 0.5) run.failObjective('farm');
      });
    },
    async debrief(run, ctx) {
      const saga = ctx.game.saga;
      const s = saga.state;
      const farmLost = run.flags.farm.destroyed;
      await ctx.say([{ speaker: 'Narrator', tone: 'narration', text: `Dawn comes grey over Emond's Field. ${farmLost ? 'The al\'Thor farm is ash.' : 'The al\'Thor farm still stands.'} Tam al'Thor lies feverish from a Trolloc blade, and his son Rand will not leave his side.` }]);
      const heal = await ctx.ask({
        speaker: 'Rand al\'Thor',
        text: 'The Wisdom says the wound has gone bad. She says there is nothing more she can do. Can you... can you do anything?',
        choices: [
          { label: 'Heal Tam yourself, here and now.', value: 'heal', detail: ajahIs(run, 'yellow') ? 'Yellow Ajah: a true Healing · Rand\'s trust +20' : 'Costs you dearly: health -40% · Rand\'s trust +15' },
          { label: 'Let the Wisdom tend him. You must leave tonight.', value: 'leave', detail: 'Rand\'s trust -5' },
        ],
      });
      if (heal === 'heal') {
        s.world.tamHealed = true;
        saga.trust(ajahIs(run, 'yellow') ? 20 : 15);
        if (!ajahIs(run, 'yellow')) ctx.player.addChronicle('Healed Tam al\'Thor at great cost to yourself.', 'growth');
      } else saga.trust(-5);
      const egwene = await ctx.ask({
        speaker: 'Egwene al\'Vere',
        text: 'If they are going, I am going. I want to see the world. And you are Aes Sedai; you could teach me. Don\'t tell me no.',
        choices: [
          { label: 'Let Egwene come.', value: 'yes', detail: 'She will learn from you, and be in danger beside you' },
          { label: 'Send her home.', value: 'no', detail: 'She will find her own way to the Tower, without you' },
        ],
      });
      s.world.egweneWithYou = egwene === 'yes';
      await ctx.say([{ speaker: 'Narrator', tone: 'narration', text: `You ride out of the Two Rivers that night with Rand, Mat and Perrin${s.world.egweneWithYou ? ', and Egwene' : ''}. Behind you, the Wisdom Nynaeve al'Meara is already saddling a horse to follow.` }]);
      saga.resolve('saga_winternight', 'success');
    },
    onFailure(run, game) {
      const saga = game.saga;
      saga.trust(-20);
      saga.state.world.tamDead = true;
      saga.state.world.egweneWithYou = true;
      saga.resolve('saga_winternight', 'failure');
    },
  }),

  // ── II. Shadar Logoth ──────────────────────────────────────────────────
  story({
    id: 'saga_logoth',
    title: 'Shadar Logoth',
    summary: 'Hunted across the land, you shelter in the dead city of Aridhol. Something worse than Trollocs lives there.',
    rewards: { xp: 180, prestige: 15 },
    failure: STORY_FAILURE(() => 'The ruins swallowed your party in the dark. When the sun rose you were alone, and the young people you swore to protect were scattered across the land.'),
    async briefing(ctx) {
      const brown = ctx.player.ajah === 'brown';
      await ctx.say([
        { speaker: 'Narrator', tone: 'narration', text: 'Trollocs and a Myrddraal ride you down day after day. At last, with the horns closing in, Mat points at broken towers through the trees. A ruined city. Even Trollocs will not go there.' },
        ...(brown ? [{ speaker: 'The Brown in you', tone: 'narration', text: 'You know what this place was: Aridhol, which became Shadar Logoth when its people fought the Shadow with their own hatred. Touch nothing. Take nothing. Above all, keep away from the silver fog.' }] : []),
        { speaker: 'Narrator', tone: 'danger', text: 'You shelter in the dead city. At dusk, the Trollocs come anyway.' },
      ]);
      return true;
    },
    setup(run) {
      prep(run);
      const w = W(run);
      run.useMap(buildRuins(run.rng));
      tint(run, '#8890b0');
      mashadar(run, 4);
      const keys = ['rand', 'mat', 'perrin', 'nynaeve'];
      if (w.egweneWithYou) keys.push('egwene');
      companions(run, keys, run.player);
      run.objective({ id: 'hold', label: 'Hold the ruins until the Trollocs break (seconds)', target: 75 });
      run.objective({ id: 'together', label: 'Bonus: let none of your companions fall', optional: true, reward: { prestige: 10 } });
      run.every(9, (r) => {
        if (r.obj('hold').done) return;
        const pos = r.randomOpen({ minFromPlayer: 360 });
        r.group(r.rng.chance(0.75) ? 'trolloc' : 'darkhound', 3, pos.x, pos.y, 36);
      });
      run.after(20, (r) => {
        const pos = r.randomOpen({ minFromPlayer: 400 });
        r.spawn('myrddraal', pos.x, pos.y);
      });
      run.on('warderDowned', (a) => {
        if (a.record?.fateKey && a.record.fateKey !== 'warder') run.failObjective('together');
      });
      run.after(30, async (r) => {
        const perceptive = ajahIs(r, 'brown', 'blue', 'white');
        const choice = await r.ask({
          speaker: 'Narrator',
          tone: 'danger',
          text: 'In a collapsed treasury, Mat Cauthon picks up a dagger with a ruby in the hilt and slips it into his coat when he thinks no one is looking.',
          choices: perceptive
            ? [{ label: 'Take it from him, now.', value: 'take', detail: `${AJAHS[r.player.ajah].name} Ajah: you saw it, and you know what Shadar Logoth leaves on things` }, { label: 'Say nothing.', value: 'leave' }]
            : [{ label: 'You do not notice.', value: 'leave', detail: 'Only a Brown, Blue or White sister would see it in time' }],
        });
        W(r).matDagger = choice === 'take' ? 'none' : 'carried';
        if (choice === 'take') r.toast('You throw the dagger into the dark. Mat sulks; he does not know what you saved him from.', 'good');
      });
      run.on('update', () => {
        const held = Math.floor(run.time);
        run.setProgress('hold', Math.min(75, held));
        if (held >= 75 && !run.flags.done) {
          run.flags.done = true;
          run.complete('hold');
          if (!run.obj('together').failed) run.complete('together');
          run.after(0.5, (r) => r.succeed());
        }
      });
    },
    async debrief(run, ctx) {
      const saga = ctx.game.saga;
      const w = saga.state.world;
      await ctx.say([{ speaker: 'Narrator', tone: 'danger', text: 'Mashadar flows out of the ruins like silver water. In the chaos your party splits apart in the dark. By the time you reach the river, half of them are gone.' }]);
      const follow = await ctx.ask({
        speaker: 'Your choice',
        tone: 'danger',
        text: 'Your Warder finds two trails. Rand and Mat went downriver. Perrin and Egwene went east, toward the Whitecloaks\' lands. You can follow only one.',
        choices: [
          { label: 'Follow Rand and Mat.', value: 'rand', detail: 'Rand\'s trust +10 · Perrin and Egwene must face the Whitecloaks alone' },
          { label: 'Follow Perrin and Egwene.', value: 'perrin', detail: 'Rand\'s trust -10 · Rand and Mat travel alone, hunted' },
        ],
      });
      w.followed = follow;
      if (follow === 'rand') {
        saga.trust(10);
        if (w.matDagger === 'carried' && ajahIs(run, 'yellow')) {
          w.matDagger = 'healed';
          await ctx.say([{ speaker: 'The Yellow in you', tone: 'success', text: 'You recognize the sickness growing in Mat at once: the taint of Shadar Logoth, riding in on that dagger. You cannot cure it, but you can hold it back.' }]);
        }
        saga.note('Perrin and Egwene were taken by the Children of the Light. Perrin killed two of them escaping, and will be hunted for it.');
      } else {
        saga.trust(-10);
        saga.note('Rand and Mat crossed half the land alone, with a Gray Man at their heels.');
        if (w.matDagger === 'carried') w.matSick = true;
      }
      saga.resolve('saga_logoth', 'success');
    },
    onFailure(run, game) {
      const w = game.saga.state.world;
      if (w.matDagger === 'none' && !run?.flags?.daggerSeen) w.matDagger = 'carried';
      game.saga.trust(-15);
      game.saga.resolve('saga_logoth', 'failure');
    },
  }),

  // ── III. The Eye of the World ───────────────────────────────────────────
  story({
    id: 'saga_eye',
    title: 'The Eye of the World',
    summary: 'From Caemlyn, through the Ways, into the Blight: the Green Man\'s hollow, and two Forsaken waiting there.',
    rewards: { xp: 240, prestige: 25 },
    failure: STORY_FAILURE(() => 'The Forsaken broke your line at the Eye. Rand saved you all in the end, wielding more of the Power than any man should hold, but the Green Man is dead, and Rand saw how close you came to losing.'),
    async briefing(ctx) {
      const saga = ctx.game.saga;
      const w = saga.state.world;
      const p = ctx.player;
      await ctx.say([{ speaker: 'Narrator', tone: 'narration', text: 'Caemlyn. You gather what remains of your party at the Queen\'s Blessing. At the palace, Queen Morgase\'s advisor is a Red sister, Elaida a\'Roihan, and she has Foretold that Rand al\'Thor will bring pain to the world.' }]);
      const choices = [{ label: 'Leave Caemlyn at once, through the Ways.', value: 'leave', detail: 'The Tower learns little' }];
      if (p.ajah === 'red') choices.push({ label: 'Elaida is of your Ajah. Confide in her.', value: 'confide', detail: 'Red favor +15 · the Tower learns much: +40' });
      if (p.ajah === 'gray') choices.push({ label: 'Speak with Elaida, sister to sister, and talk her off his trail.', value: 'parley', detail: 'Gray Ajah: she lets it lie, for now' });
      if (p.ajah === 'white') choices.push({ label: 'Read her Foretelling closely against the Cycle.', value: 'reason', detail: 'White Ajah: you learn where the Shadow will strike (the Forsaken fight weakened)' });
      const choice = await ctx.ask({ speaker: 'Elaida a\'Roihan', tone: 'danger', text: `${p.name}. I did not expect to find you in Caemlyn. You have country boys with you. One of them stinks of the Pattern.`, choices });
      if (choice === 'confide') {
        ctx.game.politics.standing(15);
        saga.towerKnows(40);
        w.elaidaHunts = true;
      } else if (choice === 'leave') saga.towerKnows(10);
      else if (choice === 'reason') w.whiteInsight = true;
      await ctx.say([
        { speaker: 'Narrator', tone: 'narration', text: 'The Ways, black and cold, with Machin Shin howling in the dark. Fal Dara. Then the Blight, where the trees grow wrong and everything wants to kill you. And in its heart, impossibly, a green hollow tended by a giant made of living wood.' },
        ...(p.ajah === 'brown' ? [{ speaker: 'The Brown in you', tone: 'narration', text: 'You know him from a hundred texts: the Green Man, Someshta, last of the Nym. He has guarded the Eye of the World since the Breaking.' }] : []),
        { speaker: 'Narrator', tone: 'danger', text: 'And then two figures step out of the twisted trees: one withered to bone, one hidden behind a mask. Aginor and Balthamel. The Forsaken are loose.' },
      ]);
      return true;
    },
    setup(run) {
      prep(run);
      const w = W(run);
      run.useMap(buildBlight(run.rng));
      const keys = ['rand', 'mat', 'perrin', 'nynaeve'];
      if (w.egweneWithYou || w.followed === 'perrin') keys.push('egwene');
      companions(run, keys, run.player);
      const green = run.allies.addStructure({ id: 'greenman', name: 'The Green Man', ...at(26, 17.5), radius: 34, hp: 320, color: '#5fd36a' });
      run.flags.green = green;
      run.objective({ id: 'forsaken', label: 'Defeat Aginor and Balthamel', target: 2 });
      run.objective({ id: 'greenman', label: 'Bonus: the Green Man lives', optional: true, reward: { prestige: 12 } });
      const scale = run.scale * (w.whiteInsight ? 0.32 : 0.42);
      run.after(2, (r) => r.group('trolloc', 4, at(40, 6).x, at(40, 6).y, 40, { goal: green }));
      run.every(12, (r) => {
        if (r.obj('forsaken').done) return;
        const pos = r.randomOpen({ minFromPlayer: 380 });
        r.group(r.rng.chance(0.7) ? 'trolloc' : 'darkhound', 3, pos.x, pos.y, 36, { goal: r.rng.chance(0.5) ? green : null });
      });
      run.after(14, (r) => {
        for (const [name, c, row] of [['Aginor', 46, 5], ['Balthamel', 46, 30]]) {
          r.spawn('forsaken', at(c, row).x, at(c, row).y, { name, label: `${name} (Forsaken)`, boss: true, scale, tag: 'forsaken' });
        }
        r.toast('Aginor and Balthamel. The Forsaken are free of the Bore.', 'danger');
      });
      run.on('structureDestroyed', (st) => {
        if (st.id === 'greenman') {
          w.greenMan = 'dead';
          run.failObjective('greenman');
          run.toast('The Green Man falls, and the hollow begins to die with him.', 'danger');
        }
      });
      run.on('enemyKilled', async (e) => {
        if (e.tag !== 'forsaken') return;
        run.progress('forsaken');
        if (!run.obj('forsaken').done) return;
        if (!green.destroyed) run.complete('greenman');
        const red = ajahIs(run, 'red');
        const choice = await run.ask({
          speaker: 'The Eye of the World',
          tone: 'danger',
          text: 'Rand stands at the edge of the Eye, a pool of pure saidin, and reaches into it. Light pours out of him. Darkness boils out of the Blight toward him, and he burns it away like mist. He is channeling, more than any man alive should be able to hold.',
          choices: [
            { label: 'Let him channel.', value: 'let' },
            ...(red ? [{ label: 'Shield him. Now, before he becomes what your Ajah fears.', value: 'shield', detail: 'Red Ajah. This would gentle the Dragon Reborn.' }] : []),
          ],
        });
        if (!run.active) return;
        if (choice === 'shield') {
          const sure = await run.ask({ speaker: 'The Pattern', tone: 'danger', text: 'If you sever him, there will be no one to face the Dark One at the Last Battle. Are you certain?', choices: [{ label: 'No. Let him channel.', value: 'no' }, { label: 'Sever him from the Source.', value: 'yes' }] });
          if (sure === 'yes') {
            run.game.saga.state.fates.rand = 'stilled';
            run.game.pendingEnding = 'dragon_gentled';
            run.fail('gentled');
            return;
          }
        }
        run.after(0.8, (r) => r.succeed());
      });
    },
    async debrief(run, ctx) {
      const saga = ctx.game.saga;
      const w = saga.state.world;
      saga.trust(10);
      await ctx.say([{ speaker: 'Narrator', tone: 'ceremony', text: `When it is over, Aginor is ash and Balthamel is a husk. ${w.greenMan === 'alive' ? 'The Green Man, wounded but standing, gives you the treasures the Eye kept: the Horn of Valere, a broken seal of the Dark One\'s prison, and the Dragon banner.' : 'In the ruin of the hollow you find the treasures the Eye kept: the Horn of Valere, a broken seal of the Dark One\'s prison, and the Dragon banner.'}` }, { speaker: 'Narrator', tone: 'narration', text: 'Rand looks at his hands for a long time. He knows now. And he knows you knew.' }]);
      saga.resolve('saga_eye', 'success');
    },
    onFailure(run, game) {
      if (game.pendingEnding) return;
      game.saga.state.world.greenMan = 'dead';
      game.saga.trust(-10);
      game.saga.resolve('saga_eye', 'failure');
    },
  }),

  // ── IV. Fal Dara ───────────────────────────────────────────────────────
  story({
    id: 'saga_faldara',
    title: 'Fal Dara',
    summary: 'The Amyrlin Seat comes to the Borderlands. So does a Red sister who is not what she seems. And at night, the Shadow comes for the Horn.',
    rewards: { xp: 260, prestige: 25 },
    failure: STORY_FAILURE(() => 'Fal Dara\'s walls held, barely, but the Horn of Valere and the dagger went north into the Blight with Padan Fain, and the Black Ajah has a name for every face in your party.'),
    async briefing(ctx) {
      const saga = ctx.game.saga;
      const w = saga.state.world;
      const p = ctx.player;
      const friend = saga.state.origin === 'siuan';
      await ctx.say([{ speaker: 'Siuan Sanche, the Amyrlin Seat', tone: 'ceremony', text: friend ? `Burn me, ${p.name}, you look worn to the bone. Sit. Twenty years we've kept this secret between us. Tell me: is it him?` : `${p.name}. The Hall thinks I came to the Borderlands to inspect the garrisons. I came for you. Tell me what you have found.` }]);
      const tell = await ctx.ask({
        speaker: 'Siuan Sanche',
        text: 'Well? Is the Dragon Reborn sitting in this keep?',
        choices: [
          { label: 'Tell her everything about Rand.', value: 'all', detail: 'Siuan\'s trust +15 · the Tower learns more: +10' },
          { label: 'Keep your own counsel, even from her.', value: 'secret', detail: 'Siuan\'s trust -10' },
        ],
      });
      if (tell === 'all') {
        saga.siuanTrust(15);
        saga.towerKnows(10);
      } else saga.siuanTrust(-10);
      const red = p.ajah === 'red';
      const liandrin = await ctx.ask({
        speaker: 'Liandrin, of the Red Ajah',
        tone: 'danger',
        text: red ? 'Sister. We are both Red; we understand each other. Which of those country boys is the one that channels? Tell me which room he sleeps in, and our Ajah will deal with him.' : `So you are the sister who has been dragging farm boys across the world. How very interesting. Which one is so important to you, I wonder?`,
        choices: red
          ? [{ label: 'Refuse her.', value: 'refuse', detail: 'Red favor -10' }, { label: 'Tell her where Rand sleeps.', value: 'tell', detail: 'Red favor +10. Something about her is wrong.' }]
          : [{ label: 'Tell her nothing.', value: 'refuse' }, ...(ajahIs({ player: p }, 'blue', 'white') ? [{ label: 'Watch her, closely.', value: 'watch', detail: `${p.ajahDef.name} Ajah: you see the lie in her` }] : [])],
      });
      if (liandrin === 'tell') {
        ctx.game.politics.standing(10);
        w.blackAjah = 'strong';
        w.liandrinKnows = true;
      } else if (liandrin === 'refuse' && red) ctx.game.politics.standing(-10);
      else if (liandrin === 'watch') {
        w.blackAjah = 'suspected';
        saga.note('You saw through Liandrin: she is Black Ajah.');
      }
      await ctx.say([{ speaker: 'Narrator', tone: 'danger', text: 'That night the Trollocs come over Fal Dara\'s walls, and someone opens the dungeons from inside.' }]);
      return true;
    },
    setup(run) {
      prep(run);
      const w = W(run);
      run.useMap(buildKeep(run.rng));
      const keys = ['rand', 'mat', 'perrin', 'egwene', 'nynaeve'];
      companions(run, keys, run.player);
      const horn = run.allies.addStructure({ id: 'horn', name: 'The Horn of Valere', ...at(22.5, 11), radius: 26, hp: 240, color: '#e0c060' });
      run.objective({ id: 'defend', label: 'Defend Fal Dara (seconds)', target: 70 });
      run.objective({ id: 'fain', label: 'Stop Padan Fain from escaping with the dagger' });
      run.objective({ id: 'horn', label: 'Keep the Horn of Valere safe' });
      const gate = at(22.5, 32);
      const fain = run.spawn('darkfriend', at(10, 9).x, at(10, 9).y, { name: 'Padan Fain', label: 'Padan Fain (with the dagger)', goal: { x: gate.x, y: gate.y, radius: 30 }, scale: run.scale * 1.4 });
      run.flags.fain = fain.id;
      if (w.liandrinKnows) run.group('black_sister', 1, at(30, 9).x, at(30, 9).y, 10, { name: 'Liandrin', label: 'Liandrin (Black Ajah)' });
      run.every(8, (r) => {
        if (r.obj('defend').done) return;
        const pos = at(22.5 + r.rng.range(-10, 10), 31);
        r.group(r.rng.chance(0.8) ? 'trolloc' : 'darkhound', 3, pos.x, pos.y, 40, { goal: r.rng.chance(0.4) ? horn : null });
      });
      run.after(25, (r) => r.spawn('myrddraal', gate.x, gate.y));
      run.on('enemyReachedGoal', (e) => {
        if (e.id === run.flags.fain) {
          run.failObjective('fain');
          run.toast('Padan Fain slips out through the gate and is gone.', 'danger');
        }
      });
      run.on('enemyKilled', (e, info) => {
        if (e.id === run.flags.fain) {
          w.fainCaptured = !!info?.captured;
          run.complete('fain');
          run.toast(info?.captured ? 'Padan Fain, bound and raving. The dagger is in your hands.' : 'Padan Fain is dead. Whatever he was, it is over.', 'good');
        }
      });
      run.on('structureDestroyed', (st) => {
        if (st.id === 'horn') {
          w.hornSafe = false;
          run.failObjective('horn');
          run.toast('The Horn of Valere is stolen!', 'danger');
        }
      });
      run.on('update', () => {
        run.setProgress('defend', Math.min(70, Math.floor(run.time)));
        if (run.time >= 70 && !run.flags.done) {
          run.flags.done = true;
          run.complete('defend');
          if (!horn.destroyed) run.complete('horn');
          run.after(0.5, (r) => r.succeed());
        }
      });
    },
    async debrief(run, ctx) {
      const w = ctx.game.saga.state.world;
      if (run.obj('fain').failed) w.matDagger = w.matDagger === 'none' ? 'none' : 'stolen';
      if (w.fainCaptured && w.matDagger !== 'none') {
        w.matDagger = 'healed';
        await ctx.say([{ speaker: 'Siuan Sanche', text: 'With the dagger in our hands, the Tower can break its hold on the Cauthon boy. I will see to it myself.' }]);
      }
      await ctx.say([{ speaker: 'Narrator', tone: 'narration', text: w.hornSafe ? 'The Horn of Valere stays in Fal Dara, under the Amyrlin\'s own guard.' : 'The Horn of Valere is gone into the Blight. You know where it will surface: Toman Head, where an army out of legend has landed.' }]);
      ctx.game.saga.resolve('saga_faldara', 'success');
    },
    onFailure(run, game) {
      const w = game.saga.state.world;
      w.hornSafe = false;
      w.blackAjah = w.blackAjah === 'hidden' ? 'strong' : w.blackAjah;
      game.saga.resolve('saga_faldara', 'failure');
    },
  }),

  // ── V. Falme ───────────────────────────────────────────────────────────
  story({
    id: 'saga_falme',
    title: 'Falme',
    summary: 'The Seanchan hold Toman Head. Egwene wears a collar. Over the city, Rand fights the Dark One\'s champion in the sky.',
    rewards: { xp: 280, prestige: 30 },
    failure: STORY_FAILURE(() => 'You were driven out of Falme. The Seanchan ships sailed with their damane, and Egwene\'s collar sailed with them.'),
    async briefing(ctx) {
      const w = ctx.game.saga.state.world;
      await ctx.say([{ speaker: 'Narrator', tone: 'narration', text: `Falme, on Toman Head. The Seanchan came across the Aryth Ocean with soldiers and leashed women who channel at their masters' command. ${ctx.game.saga.alive('egwene') ? 'Egwene was taken on the road and collared with an a\'dam. To free her, her sul\'dam must fall.' : 'Egwene is dead, but other women wear Seanchan collars here.'}` }, ...(w.hornSafe ? [] : [{ speaker: 'Narrator', tone: 'narration', text: 'The Horn of Valere is somewhere in this city.' }])]);
      return true;
    },
    setup(run) {
      prep(run);
      const saga = S(run);
      run.useMap(buildTown(run.rng));
      companions(run, ['mat', 'perrin', 'nynaeve', 'elayne'], run.player);
      for (const [c, r] of [[28, 12], [38, 22], [44, 6]]) {
        const sd = run.spawn('suldam', at(c, r).x, at(c, r).y);
        run.spawn('damane', at(c + 1, r + 1).x, at(c + 1, r + 1).y, { linkedTo: sd.id });
      }
      for (let i = 0; i < 4; i++) {
        const pos = run.randomOpen({ minFromPlayer: 360 });
        run.spawn('seanchan', pos.x, pos.y, { alerted: false });
      }
      const captive = saga.alive('egwene');
      run.objective({ id: 'egwene', label: captive ? 'Free Egwene: bring down her sul\'dam' : 'Break the Seanchan hold on the square', hidden: false });
      run.objective({ id: 'square', label: 'Hold the square while the Heroes of the Horn ride (seconds)', target: 45, hidden: true });
      run.objective({ id: 'freed', label: 'Bonus: free damane from their collars', target: 3, optional: true, reward: { prestige: 10 } });
      const startSquare = () => {
        if (run.flags.square) return;
        run.flags.square = true;
        run.flags.squareStart = run.time;
        run.complete('egwene');
        run.reveal('square');
        run.every(5, (r) => {
          if (r.obj('square').done) return;
          const pos = r.randomOpen({ minFromPlayer: 340 });
          r.group('seanchan', 2, pos.x, pos.y, 30);
        });
        run.after(14, async (r) => {
          const choice = await r.ask({
            speaker: 'The sky over Falme',
            tone: 'danger',
            text: 'Above the city two figures fight with swords of fire in the clouds: Rand, and the one who calls himself Ba\'alzamon. Rand is losing.',
            choices: [
              { label: 'Send Rand your strength.', value: 'aid', detail: 'Danger +40 · Rand\'s trust +15' },
              { label: 'Keep your flows for the square.', value: 'hold' },
            ],
          });
          if (choice === 'aid') {
            r.game.weaver.channel.add(40);
            r.game.weaver.resolveDanger();
            S(r).trust(15);
          }
        });
      };
      if (captive) {
        const ptsd = at(46, 26);
        const keeper = run.spawn('suldam', ptsd.x, ptsd.y, { name: 'Renna', label: 'Renna (Egwene\'s sul\'dam)' });
        run.flags.keeper = keeper.id;
        run.on('enemyKilled', (e) => {
          if (e.id === run.flags.keeper) {
            saga.spawnAlly(run, 'egwene', e.x, e.y);
            run.toast('The a\'dam falls from Egwene\'s neck. She is shaking, and furious.', 'good');
            startSquare();
          }
        });
      } else run.after(8, startSquare);
      run.on('damaneFreed', () => run.progress('freed'));
      run.on('update', () => {
        if (!run.flags.square) return;
        const held = Math.floor(run.time - run.flags.squareStart);
        run.setProgress('square', Math.min(45, held));
        if (held >= 45 && !run.flags.done) {
          run.flags.done = true;
          run.complete('square');
          run.after(0.5, (r) => r.succeed());
        }
      });
    },
    async debrief(run, ctx) {
      const saga = ctx.game.saga;
      saga.state.world.seanchanBroken = true;
      await ctx.say([{ speaker: 'Narrator', tone: 'ceremony', text: `${saga.alive('mat') ? 'Mat Cauthon blows the Horn of Valere, and dead heroes ride out of the mist: Artur Hawkwing at their head.' : 'Someone sounds the Horn of Valere, and dead heroes ride out of the mist.'} The Seanchan break. In the sky, Rand drives Ba'alzamon down, and the whole world sees the Dragon Reborn proclaimed.` }]);
      saga.towerKnows(20);
      saga.resolve('saga_falme', 'success');
    },
    onFailure(run, game) {
      const saga = game.saga;
      if (saga.alive('egwene') && !run?.flags?.square) saga.setFate('egwene', 'damane', 'was carried off across the sea as damane');
      saga.resolve('saga_falme', 'failure');
    },
  }),

  // ── VI. The Stone of Tear ──────────────────────────────────────────────
  story({
    id: 'saga_tear',
    title: 'The Stone of Tear',
    summary: 'The Black Ajah holds three of your friends in the Stone\'s cells. In the Heart of the Stone, Callandor waits for the Dragon, and so does a Forsaken.',
    rewards: { xp: 320, prestige: 35 },
    failure: STORY_FAILURE(() => 'You were carried out of the Stone half-dead. Rand took Callandor without you, and the Black Ajah had its way with the cells before you could reach them.'),
    async briefing(ctx) {
      const saga = ctx.game.saga;
      const caps = saga.tearCaptives();
      await ctx.say([
        { speaker: 'Narrator', tone: 'narration', text: 'Tear. The Stone has never fallen in three thousand years. Tonight the Dragon Reborn walks into it, and Callandor, the Sword That Is Not a Sword, waits in its Heart.' },
        ...(caps.length ? [{ speaker: 'Narrator', tone: 'danger', text: `${caps.map((k) => CHARACTERS[k].name).join(', ')} came ahead to hunt the Black Ajah, and the Black Ajah caught them. They are in the cells, in different wings. When the alarm goes up, the Black sisters will kill them. ${saga.alive('mat') ? 'Mat is somewhere in the dungeons too, tearing his way through. He may buy you time.' : ''}` }] : []),
      ]);
      return true;
    },
    setup(run) {
      prep(run);
      const saga = S(run);
      run.useMap(buildStone());
      companions(run, ['perrin'], run.player);
      if (saga.alive('mat')) saga.spawnAlly(run, 'mat', at(30, 34).x, at(30, 34).y);
      const caps = saga.tearCaptives();
      const cells = [at(7.5, 22), at(46.5, 28), at(7.5, 34)];
      const time = 55 + (saga.alive('mat') ? 25 : 0);
      run.flags.captives = caps.map((key, i) => ({ key, pos: cells[i], time, freed: false, killed: false }));
      run.flags.captives.forEach((c, i) => {
        const guard = run.spawn('black_sister', c.pos.x + (i === 1 ? -50 : 50), c.pos.y, { name: 'Black sister', label: 'Black Ajah', tag: `guard_${c.key}` });
        c.guard = guard.id;
        run.objective({ id: `free_${c.key}`, label: `Free ${CHARACTERS[c.key].name}`, target: time, counter: true });
        run.zone({
          id: `cell_${c.key}`,
          ...c.pos,
          radius: 30,
          color: '#e0c060',
          label: `${CHARACTERS[c.key].name}'s cell`,
          once: false,
          onEnter: (r, z) => {
            if (c.freed || c.killed) {
              z.active = false;
              return;
            }
            const g = r.enemies.get(c.guard);
            if (g && !g.dead) {
              if (!r.flags[`warn_${c.key}`]) {
                r.flags[`warn_${c.key}`] = true;
                r.toast('Her Black Ajah guard still stands. Bring her down first.', 'warn');
              }
              return;
            }
            c.freed = true;
            z.active = false;
            r.complete(`free_${c.key}`);
            saga.spawnAlly(r, c.key, c.pos.x, c.pos.y);
            r.toast(`${CHARACTERS[c.key].name} is free.`, 'good');
          },
        });
      });
      run.on('update', (dt) => {
        for (const c of run.flags.captives) {
          if (c.freed || c.killed) continue;
          c.time -= dt;
          run.setProgress(`free_${c.key}`, Math.max(0, Math.ceil(c.time)));
          if (c.time <= 0) {
            c.killed = true;
            run.failObjective(`free_${c.key}`);
            saga.setFate(c.key, 'dead', 'was killed in the cells of the Stone by the Black Ajah');
            run.toast(`Too late. ${CHARACTERS[c.key].name} is dead.`, 'danger');
          }
        }
      });
      run.objective({ id: 'heart', label: 'Reach the Heart of the Stone' });
      run.objective({ id: 'callandor', label: 'Hold until Rand draws Callandor (seconds)', target: 30, hidden: true });
      for (let i = 0; i < 6; i++) {
        const pos = run.randomOpen({ minFromPlayer: 300 });
        run.spawn(i % 3 === 2 ? 'myrddraal' : 'trolloc', pos.x, pos.y, { alerted: false });
      }
      run.zone({
        id: 'heartdoor',
        ...at(27.5, 9),
        radius: 50,
        color: '#e0c060',
        label: 'The Heart of the Stone',
        once: false,
        onEnter: async (r, z) => {
          if (r.flags.heartAsking || r.flags.heartStart !== undefined) return;
          const waiting = r.flags.captives.filter((c) => !c.freed && !c.killed);
          if (waiting.length) {
            r.flags.heartAsking = true;
            const go = await r.ask({
              speaker: 'The Heart of the Stone',
              tone: 'danger',
              text: `${waiting.map((c) => CHARACTERS[c.key].name).join(' and ')} ${waiting.length > 1 ? 'are' : 'is'} still in the cells. If you go to the Heart now, the Black Ajah will have time to kill ${waiting.length > 1 ? 'them' : 'her'}.`,
              choices: [{ label: 'Go back for them.', value: false }, { label: 'Go to the Heart. Rand needs you more.', value: true }],
            });
            r.flags.heartAsking = false;
            if (!go || !r.active) {
              r.player.y += 90;
              return;
            }
          }
          z.active = false;
          r.complete('heart');
          r.reveal('callandor');
          r.flags.heartStart = r.time;
          saga.spawnAlly(r, 'rand', at(28, 5).x, at(28, 5).y);
          r.flags.belal = r.spawn('forsaken', at(34, 4).x, at(34, 4).y, { name: 'Be\'lal', label: 'Be\'lal (Forsaken)', boss: true, scale: r.scale * 0.5 }).id;
          r.group('trolloc', 3, at(22, 4).x, at(22, 4).y, 30);
          r.toast('Be\'lal, the Netweaver, stands between Rand and Callandor.', 'danger');
        },
      });
      run.on('update', () => {
        if (run.flags.heartStart === undefined || run.flags.done) return;
        const held = Math.floor(run.time - run.flags.heartStart);
        run.setProgress('callandor', Math.min(30, held));
        if (held >= 30 && !run.flags.balefireAsked) {
          run.flags.balefireAsked = true;
          run.complete('callandor');
          (async () => {
            const belal = run.enemies.get(run.flags.belal);
            if (belal && !belal.dead) {
              const choice = await run.ask({
                speaker: 'The Heart of the Stone',
                tone: 'danger',
                text: 'Rand\'s hand closes on Callandor, and light fills the Heart. Be\'lal turns his weaves on you instead. There is one weave that would end him beyond any return: balefire, forbidden since the War of Power.',
                choices: [
                  { label: 'Weave balefire. Burn him from the Pattern.', value: 'bale', detail: '-10 prestige · the Tower will hear of it' },
                  { label: 'Fight him with what is permitted.', value: 'fight', detail: 'Defeat Be\'lal yourself' },
                ],
              });
              if (!run.active) return;
              if (choice === 'bale') {
                run.player.prestige -= 10;
                saga.towerKnows(10);
                W(run).balefire = true;
                run.game.effects.beam(run.player.x, run.player.y, belal.x, belal.y, '#ffffff', 16, 0.6);
                belal.die({ erased: true });
              } else {
                run.objective({ id: 'belal', label: 'Defeat Be\'lal' });
                return;
              }
            }
            run.flags.done = true;
            run.after(0.8, (r) => r.succeed());
          })();
        }
      });
      run.on('enemyKilled', (e) => {
        if (e.id === run.flags.belal && run.flags.balefireAsked && !run.flags.done) {
          run.complete('belal');
          run.flags.done = true;
          run.after(0.8, (r) => r.succeed());
        }
      });
    },
    async debrief(run, ctx) {
      const saga = ctx.game.saga;
      saga.state.world.callandor = true;
      saga.trust(10);
      for (const c of run.flags.captives ?? []) {
        if (!c.freed && !c.killed) saga.setFate(c.key, 'dead', 'was killed in the cells of the Stone before anyone reached her');
      }
      await ctx.say([{ speaker: 'Narrator', tone: 'ceremony', text: 'The Stone has fallen. Rand al\'Thor holds Callandor over his head, and the Defenders of the Stone kneel. "The Dragon Reborn," they shout. "The Stone has fallen. The Dragon Reborn."' }]);
      saga.resolve('saga_tear', 'success');
    },
    onFailure(run, game) {
      const saga = game.saga;
      for (const c of run?.flags?.captives ?? []) {
        if (!c.freed && !c.killed) saga.setFate(c.key, 'dead', 'was killed in the cells of the Stone');
      }
      saga.state.world.callandor = true;
      saga.trust(-10);
      saga.resolve('saga_tear', 'failure');
    },
  }),

  // ── VII. Rhuidean and the Broken Tower ───────────────────────────────────
  story({
    id: 'saga_rhuidean',
    title: 'Rhuidean and the Broken Tower',
    summary: 'In the Aiel Waste, Rand walks into Rhuidean. News comes from Tar Valon: the Tower has deposed its Amyrlin. You must choose where you stand.',
    rewards: { xp: 300, prestige: 30 },
    failure: STORY_FAILURE(() => 'The Shaido and the Shadowspawn broke into the camp. The clans will remember that the Car\'a\'carn\'s Aes Sedai could not hold her ground.'),
    async briefing(ctx) {
      const saga = ctx.game.saga;
      const p = ctx.player;
      await ctx.say([
        { speaker: 'Narrator', tone: 'narration', text: 'The Aiel Waste. Rand goes into Rhuidean, the city no man may enter and live unless he is chosen. You pass through the twisted rings of a ter\'angreal there yourself, and see every road your life might take, and how each one ends.' },
        { speaker: 'Narrator', tone: 'danger', text: 'Then a rider comes from Tar Valon. Elaida a\'Roihan has deposed Siuan Sanche. Siuan was stilled and put out. The Tower is broken in two: Elaida in Tar Valon, and the rebels gathering in Salidar.' },
        ...ajahLine({ player: p }, {
          red: 'Elaida is Red, as you are. Your Ajah will expect you in Tar Valon.',
          blue: 'Siuan is Blue, as you are. The Blue Ajah has fled to Salidar almost to a woman.',
          green: 'The Battle Ajah splits like every other. Your sisters will fight on both sides.',
          gray: 'Grays are already riding between the two Halls, trying to mend what cannot be mended.',
          white: 'The logic of it is simple: a Tower divided cannot stand at Tarmon Gai\'don. The question is which half can be brought home.',
        }),
      ]);
      const friend = saga.state.origin === 'siuan';
      const choice = await ctx.ask({
        speaker: 'Your choice',
        tone: 'danger',
        text: `Where do you stand?${friend ? ' Siuan is your oldest friend.' : ''}`,
        choices: [
          { label: 'With Siuan and the rebels in Salidar.', value: 'salidar', detail: `${p.ajah === 'blue' ? 'Blue: your Ajah is there · ' : ''}Elaida will name you traitor` },
          { label: 'With Elaida and the Tower in Tar Valon.', value: 'elaida', detail: `${p.ajah === 'red' ? 'Red favor +15 · ' : ''}Rand\'s trust -15` },
          { label: 'With Rand, and neither Hall.', value: 'rand', detail: 'Rand\'s trust +15 · both Halls distrust you' },
        ],
      });
      saga.state.world.allegiance = choice;
      saga.setFate('siuan', 'stilled', 'was deposed and stilled by Elaida\'s Hall');
      if (choice === 'elaida') {
        saga.trust(-15);
        if (p.ajah === 'red') ctx.game.politics.standing(15);
      } else if (choice === 'rand') saga.trust(15);
      else saga.siuanTrust(15);
      saga.applyTowerSplit();
      await ctx.say([{ speaker: 'Narrator', tone: 'danger', text: 'That night, the Shaido Aiel betray the clan chiefs, and Trollocs come out of the dark with them.' }]);
      return true;
    },
    setup(run) {
      prep(run);
      run.useMap(buildWaste(run.rng));
      tint(run, '#8a7060');
      companions(run, ['rand', 'mat', 'egwene', 'elayne'], run.player);
      const tents = run.allies.addStructure({ id: 'camp', name: 'The clan chiefs\' tents', ...at(26, 18), radius: 40, hp: 360, color: '#c9a46b' });
      run.objective({ id: 'hold', label: 'Hold the camp until the treachery is broken (seconds)', target: 70 });
      run.every(8, (r) => {
        if (r.obj('hold').done) return;
        const pos = r.randomOpen({ minFromPlayer: 360 });
        r.group(r.rng.chance(0.5) ? 'aiel' : 'trolloc', 3, pos.x, pos.y, 36, { goal: r.rng.chance(0.4) ? tents : null });
      });
      run.after(30, (r) => {
        const pos = r.randomOpen({ minFromPlayer: 400 });
        r.spawn('grayman', pos.x, pos.y);
        r.spawn('myrddraal', pos.x + 40, pos.y);
      });
      run.on('structureDestroyed', (st) => {
        if (st.id === 'camp') run.fail('camp');
      });
      run.on('update', () => {
        run.setProgress('hold', Math.min(70, Math.floor(run.time)));
        if (run.time >= 70 && !run.flags.done) {
          run.flags.done = true;
          run.complete('hold');
          run.after(0.5, (r) => r.succeed());
        }
      });
    },
    async debrief(run, ctx) {
      const saga = ctx.game.saga;
      saga.trust(5);
      await ctx.say([{ speaker: 'Narrator', tone: 'narration', text: 'The Shaido scatter. Rand comes out of Rhuidean with the marks of the Dragon on his arms, and the clans begin, one by one, to follow him.' }]);
      saga.resolve('saga_rhuidean', 'success');
    },
    onFailure(run, game) {
      game.saga.trust(-10);
      game.saga.resolve('saga_rhuidean', 'failure');
    },
  }),

  // ── VIII. The Docks of Cairhien ──────────────────────────────────────────
  story({
    id: 'saga_docks',
    title: 'The Docks of Cairhien',
    summary: 'Lanfear comes for Rand on the docks, beside a ter\'angreal shaped like a doorframe. In the stories, an Aes Sedai gave everything here.',
    rewards: { xp: 340, prestige: 40 },
    failure: STORY_FAILURE(() => 'Lanfear broke you on the docks. She left with a laugh, and your Warder did not get up.'),
    async briefing(ctx) {
      const saga = ctx.game.saga;
      const p = ctx.player;
      await ctx.say([
        { speaker: 'Narrator', tone: 'danger', text: 'Cairhien. A wagon on the docks holds an old ter\'angreal shaped like a twisted doorframe. Lanfear, the Daughter of the Night, steps out of the crowd, and she has come to take Rand for herself, or kill everyone he loves.' },
        { speaker: 'Narrator', tone: 'narration', text: 'You saw this moment in the rings of Rhuidean: you, and Lanfear, and the doorframe. In every road you were shown, someone went through it.' },
      ]);
      const choices = [
        { label: 'Seize Lanfear and pull her through the doorframe with you.', value: 'sacrifice', detail: 'You will be lost beyond the Pattern, and miss what follows. Perhaps you will return.' },
        { label: 'Fight her, here, beside Rand.', value: 'fight', detail: 'A battle against one of the strongest of the Forsaken' },
      ];
      if (p.ajah === 'brown') choices.splice(1, 0, { label: 'Twist the ter\'angreal so it takes her alone.', value: 'twist', detail: 'Brown Ajah: you know this doorframe from the old texts' });
      const choice = await ctx.ask({ speaker: 'Lanfear', tone: 'danger', text: `Little sister. You have kept him from me long enough. Step aside, ${p.name}.`, choices });
      if (choice === 'fight') return true;
      const w = saga.state.world;
      w.lanfear = 'gone';
      if (choice === 'twist') {
        await ctx.say([{ speaker: 'Narrator', tone: 'success', text: 'You reach into the doorframe with a weave no one has used in three thousand years. Lanfear sees too late what you have done. The light takes her, and only her.' }]);
        ctx.player.prestige += 30;
        saga.resolve('saga_docks', 'success');
      } else {
        w.lost = true;
        await ctx.say([
          { speaker: 'Narrator', tone: 'danger', text: 'You throw yourself at Lanfear and drag her into the doorframe. The world flashes white. The wagon burns. You and the Daughter of the Night are gone.' },
          { speaker: 'Narrator', tone: 'narration', text: `${saga.state.warder ? `${saga.state.warder.name} feels the bond go silent, and does not believe you are dead.` : ''} The world goes on without you.` },
        ]);
        saga.resolve('saga_docks', 'success');
        await saga.timeWithoutYou();
      }
      ctx.game.save();
      return false;
    },
    setup(run) {
      prep(run);
      run.useMap(buildDocks(run.rng));
      companions(run, ['rand', 'egwene', 'elayne', 'nynaeve'], run.player);
      run.flags.lanfear = run.spawn('forsaken', at(30, 26).x, at(30, 26).y, { name: 'Lanfear', label: 'Lanfear (Forsaken)', boss: true, scale: run.scale * 0.65 }).id;
      run.group('darkfriend', 3, at(36, 24).x, at(36, 24).y, 40);
      run.objective({ id: 'lanfear', label: 'Drive Lanfear off: defeat or seize her' });
      run.every(14, (r) => {
        const pos = r.randomOpen({ minFromPlayer: 360 });
        r.group('grayman', 1, pos.x, pos.y, 10);
      });
      run.on('enemyKilled', (e, info) => {
        if (e.id !== run.flags.lanfear) return;
        W(run).lanfear = info?.captured ? 'captured' : 'gone';
        run.complete('lanfear');
        run.after(1, (r) => r.succeed());
      });
    },
    async debrief(run, ctx) {
      const w = ctx.game.saga.state.world;
      await ctx.say([{ speaker: 'Narrator', tone: 'ceremony', text: w.lanfear === 'captured' ? 'Lanfear, shielded and bound, screams at Rand until her voice gives out. One of the Forsaken, a prisoner. The world has never seen such a thing.' : 'Lanfear breaks and flees through a gateway. She will not trouble Rand again soon.' }]);
      ctx.game.saga.trust(10);
      ctx.game.saga.resolve('saga_docks', 'success');
    },
    onFailure(run, game) {
      const saga = game.saga;
      if (saga.state.warder && saga.alive('warder')) saga.setFate('warder', 'dead', 'died on the docks of Cairhien fighting Lanfear');
      saga.state.world.lanfear = 'free';
      saga.resolve('saga_docks', 'failure');
    },
  }),

  // ── IX. Dumai's Wells ──────────────────────────────────────────────────
  story({
    id: 'saga_dumai',
    title: 'Dumai\'s Wells',
    summary: 'Elaida\'s sisters have taken the Dragon Reborn and shut him in a box. At Dumai\'s Wells, everyone comes for him at once.',
    rewards: { xp: 360, prestige: 35 },
    failure: STORY_FAILURE(() => 'You fell at Dumai\'s Wells. Rand came out of his box without your help, and he has decided no Aes Sedai will ever touch him again.'),
    async briefing(ctx) {
      const saga = ctx.game.saga;
      const w = saga.state.world;
      await ctx.say([{ speaker: 'Narrator', tone: 'danger', text: 'Elaida\'s embassy came to Cairhien with smiles, and left with the Dragon Reborn shielded and folded into a wooden chest, beaten every night on the road to Tar Valon.' }]);
      if (w.allegiance === 'elaida') {
        const choice = await ctx.ask({
          speaker: 'Your choice',
          tone: 'danger',
          text: 'You rode with Elaida\'s embassy. Rand is in that box, and every night you hear him. At Dumai\'s Wells, Aiel and men in black coats are closing in to take him back.',
          choices: [
            { label: 'Betray the embassy. Free him yourself.', value: 'free', detail: 'Elaida will never forgive it · Rand\'s trust +30' },
            { label: 'Hold the box for the Amyrlin.', value: 'hold', detail: 'Rand\'s trust falls to nothing · Red favor +10' },
          ],
        });
        w.dumai = choice;
        if (choice === 'free') w.allegiance = 'rand';
      } else w.dumai = 'free';
      return true;
    },
    setup(run) {
      prep(run);
      const w = W(run);
      run.useMap(buildCountry(run.rng));
      tint(run, '#a09070');
      const box = at(50, 17);
      run.flags.mode = w.dumai;
      if (w.dumai === 'hold') {
        const st = run.allies.addStructure({ id: 'box', name: 'The box', ...box, radius: 26, hp: 360, color: '#8a6a3a' });
        companions(run, [], at(47, 17));
        run.player.x = at(46, 17).x;
        run.player.y = at(46, 17).y;
        run.objective({ id: 'hold', label: 'Hold the box (seconds)', target: 60 });
        run.every(7, (r) => {
          const pos = r.randomOpen({ minFromPlayer: 320 });
          r.group(r.rng.chance(0.4) ? 'ashaman' : 'aiel', 2, pos.x, pos.y, 30, { goal: r.rng.chance(0.5) ? st : null });
        });
        run.on('update', () => {
          run.setProgress('hold', Math.min(60, Math.floor(run.time)));
          if (run.time >= 60 && !run.flags.done) {
            run.flags.done = true;
            run.complete('hold');
            run.after(0.5, (r) => r.succeed());
          }
        });
        return;
      }
      companions(run, ['perrin', 'mat'], run.player);
      run.objective({ id: 'sisters', label: 'Subdue the sisters holding the box', target: 4 });
      run.objective({ id: 'box', label: 'Reach Rand\'s box', hidden: true });
      run.objective({ id: 'clear', label: 'Fight clear of the Shaido (seconds)', target: 35, hidden: true });
      for (let i = 0; i < 4; i++) run.spawn('rebel_sister', box.x - 60 + (i % 2) * 120, box.y - 60 + Math.floor(i / 2) * 120, { tag: 'captor', label: 'Elaida\'s sister' });
      run.group('tower_guard', 3, box.x - 100, box.y, 40);
      run.every(10, (r) => {
        const pos = r.randomOpen({ minFromPlayer: 360 });
        r.group('aiel', 3, pos.x, pos.y, 36);
      });
      run.on('enemyKilled', (e) => {
        if (e.tag !== 'captor') return;
        run.progress('sisters');
        if (run.obj('sisters').done && !run.flags.boxOpen) {
          run.flags.boxOpen = true;
          run.reveal('box');
          run.zone({
            id: 'box',
            ...box,
            radius: 34,
            color: '#e0c060',
            label: 'The box',
            onEnter: (r) => {
              r.complete('box');
              S(r).spawnAlly(r, 'rand', box.x, box.y);
              r.reveal('clear');
              r.flags.clearStart = r.time;
              r.toast('The lid splinters. Rand climbs out, and the air goes cold with saidin.', 'good');
            },
          });
        }
      });
      run.on('update', () => {
        if (run.flags.clearStart === undefined || run.flags.done) return;
        const held = Math.floor(run.time - run.flags.clearStart);
        run.setProgress('clear', Math.min(35, held));
        if (held >= 35) {
          run.flags.done = true;
          run.complete('clear');
          run.after(0.5, (r) => r.succeed());
        }
      });
    },
    async debrief(run, ctx) {
      const saga = ctx.game.saga;
      const w = saga.state.world;
      if (w.dumai === 'hold') {
        saga.trustSet(0);
        ctx.game.politics.standing(10);
        await ctx.say([{ speaker: 'Narrator', tone: 'danger', text: 'You held the box until the Asha\'man tore it open anyway. Rand looked straight at you as they lifted him out. He has not forgotten who stood guard over his nights in the dark.' }]);
      } else {
        saga.trust(30);
        await ctx.say([{ speaker: 'Narrator', tone: 'ceremony', text: 'At Dumai\'s Wells the Asha\'man arrive, and the Aiel, and the sisters who held Rand are made to kneel. But it was you who opened the box. Rand will not forget that either.' }]);
      }
      saga.resolve('saga_dumai', 'success');
    },
    onFailure(run, game) {
      const saga = game.saga;
      saga.trustSet(Math.min(saga.state.world.randTrust, 15));
      saga.resolve('saga_dumai', 'failure');
    },
  }),

  // ── X. The Cleansing of Saidin ───────────────────────────────────────────
  story({
    id: 'saga_cleansing',
    title: 'The Cleansing of Saidin',
    summary: 'At Shadar Logoth, Rand and Nynaeve will use the greatest sa\'angreal ever made to scour the Dark One\'s taint from saidin. The Forsaken will try to stop them.',
    rewards: { xp: 400, prestige: 40 },
    failure: STORY_FAILURE(() => 'The Forsaken broke through. The cleansing failed, and the taint remains on saidin. Every man who channels is still going mad.'),
    async briefing(ctx) {
      const saga = ctx.game.saga;
      const trust = saga.state.world.randTrust;
      await ctx.say([
        { speaker: 'Narrator', tone: 'narration', text: `${saga.alive('nynaeve') ? 'Rand and Nynaeve' : 'Rand, alone,'} will link through the Choedan Kal at Shadar Logoth and pour the taint into the dead city\'s own corruption, so that each destroys the other.` },
        { speaker: 'Narrator', tone: 'narration', text: trust >= 40 ? 'Rand asks you to guard them himself.' : saga.alive('nynaeve') ? 'Rand would not have asked you. Nynaeve did.' : 'No one asked you. You came anyway.' },
      ]);
      return true;
    },
    setup(run) {
      prep(run);
      const saga = S(run);
      run.useMap(buildRuins(run.rng));
      tint(run, '#8890b0');
      const nyn = saga.alive('nynaeve');
      const rand = run.allies.addStructure({ id: 'rand', name: 'Rand, linked to the Choedan Kal', ...at(18, 17), radius: 30, hp: nyn ? 420 : 320, color: '#e0b040' });
      rand.fateKey = 'rand';
      if (nyn) {
        const ny = run.allies.addStructure({ id: 'nynaeve', name: 'Nynaeve, linked to the Choedan Kal', ...at(30, 17), radius: 30, hp: 300, color: '#9effa0' });
        ny.fateKey = 'nynaeve';
      }
      companions(run, ['egwene', 'elayne'], run.player);
      const length = nyn ? 100 : 120;
      run.objective({ id: 'hold', label: 'Hold until saidin runs clean (seconds)', target: length });
      const targets = run.allies.structures;
      run.every(8, (r) => {
        if (r.obj('hold').done) return;
        const pos = r.randomOpen({ minFromPlayer: 340 });
        r.group(r.rng.pick(['trolloc', 'trolloc', 'darkhound', 'channeler']), 3, pos.x, pos.y, 36, { goal: r.rng.chance(0.5) ? r.rng.pick(targets) : null });
      });
      for (const [t, name] of [[30, 'Graendal'], [70, 'Aran\'gar']]) {
        run.after(t, (r) => {
          const pos = r.randomOpen({ minFromPlayer: 400 });
          r.spawn('forsaken', pos.x, pos.y, { name, label: `${name} (Forsaken)`, boss: true, scale: r.scale * 0.42, goal: r.rng.pick(targets) });
          r.toast(`${name} has come to stop the cleansing.`, 'danger');
        });
      }
      run.on('update', () => {
        run.setProgress('hold', Math.min(length, Math.floor(run.time)));
        if (run.time >= length && !run.flags.done) {
          run.flags.done = true;
          run.complete('hold');
          run.after(0.5, (r) => r.succeed());
        }
      });
    },
    async debrief(run, ctx) {
      const saga = ctx.game.saga;
      saga.state.world.taintCleansed = true;
      await ctx.say([{ speaker: 'Narrator', tone: 'ceremony', text: 'Shadar Logoth vanishes in a sphere of black, and the world rings like a struck bell. Rand opens his eyes. "It\'s clean," he whispers. "Saidin is clean."' }]);
      saga.resolve('saga_cleansing', 'success');
    },
    onFailure(run, game) {
      if (game.pendingEnding) return;
      game.saga.resolve('saga_cleansing', 'failure');
    },
  }),

  // ── XI. Tarmon Gai'don ─────────────────────────────────────────────────
  story({
    id: 'saga_last',
    title: 'Tarmon Gai\'don',
    summary: 'The Last Battle. Everything you have done stands with you, or against you.',
    rewards: { xp: 800, prestige: 100 },
    failure: STORY_FAILURE(() => 'The line broke at Thakan\'dar.'),
    async briefing(ctx) {
      const saga = ctx.game.saga;
      const s = saga.state;
      const present = Object.keys(CHARACTERS).filter((k) => k !== 'siuan' && saga.alive(k)).map((k) => (k === 'warder' ? s.warder.name : CHARACTERS[k].name));
      await ctx.say([
        ...(s.world.lost ? [{ speaker: 'Narrator', tone: 'ceremony', text: `${saga.alive('mat') ? 'Mat Cauthon walked into the Tower of Ghenjei with a bargain and a broken heart, and walked out with you.' : 'You walked out of the Tower of Ghenjei on your own, after a year that felt like a hundred.'} You are back, in time for the end of the world.` }] : []),
        { speaker: 'Narrator', tone: 'ceremony', text: `The Field of Merrilor. Every army in the world, and every Aes Sedai who still breathes, against the Shadow. With you: ${present.length ? present.join(', ') : 'no one you began with'}.` },
        { speaker: 'Narrator', tone: 'narration', text: saga.ledgerSummary() },
      ]);
      return true;
    },
    setup(run) {
      prep(run);
      const w = W(run);
      run.flags.stage = 1;
      run.useMap(buildCountry(run.rng));
      tint(run, '#7a6a6a');
      companions(run, ['egwene', 'nynaeve', 'mat', 'perrin', 'elayne'], run.player);
      run.objective({ id: 'commanders', label: 'Break the Shadow\'s commanders', target: 3 });
      run.objective({ id: 'demandred', label: 'Defeat Demandred' });
      run.objective({ id: 'pit', label: 'Hold the Pit of Doom while Rand faces the Dark One (seconds)', target: 90, hidden: true });
      const extra = (w.taintCleansed ? 0 : 1) + (w.blackAjah === 'strong' ? 1 : 0) + (w.allegiance === 'elaida' && w.randTrust < 30 ? 1 : 0);
      for (let i = 0; i < 3; i++) {
        const pos = run.randomOpen({ minFromPlayer: 420 });
        run.spawn('myrddraal', pos.x, pos.y, { boss: true, name: 'Myrddraal general', tag: 'commander' });
      }
      run.flags.demandred = run.spawn('forsaken', at(52, 17).x, at(52, 17).y, { name: 'Demandred', label: 'Demandred (Forsaken)', boss: true, scale: run.scale * 0.7 }).id;
      run.every(9, (r) => {
        if (r.flags.stage !== 1) return;
        const pos = r.randomOpen({ minFromPlayer: 360 });
        r.group('trolloc', 3 + extra, pos.x, pos.y, 40);
        if (!w.taintCleansed && r.rng.chance(0.5)) r.spawn('ashaman', pos.x, pos.y, { name: 'Maddened channeler' });
        if (w.blackAjah === 'strong' && r.rng.chance(0.3)) r.spawn('black_sister', pos.x, pos.y);
      });
      const toPit = () => {
        run.flags.stage = 2;
        const built = buildRuins(run.rng);
        built.map.background = '#0a0608';
        run.useMap(built, { keepVitals: true });
        tint(run, '#a07888');
        const hp = 360 + (w.randTrust >= 60 ? 200 : w.randTrust >= 30 ? 80 : 0) + (w.callandor ? 150 : 0);
        const rand = run.allies.addStructure({ id: 'rand', name: 'Rand, facing the Dark One', ...at(26, 17), radius: 34, hp, color: '#e0b040' });
        rand.fateKey = 'rand';
        companions(run, ['egwene', 'nynaeve', 'mat', 'perrin', 'elayne'], run.player);
        run.reveal('pit');
        run.flags.pitStart = run.time;
        run.every(7, (r) => {
          if (r.flags.stage !== 2 || r.obj('pit').done) return;
          const pos = r.randomOpen({ minFromPlayer: 320 });
          r.group(r.rng.pick(['trolloc', 'trolloc', 'darkhound', 'myrddraal']), 3 + extra, pos.x, pos.y, 40, { goal: r.rng.chance(0.5) ? rand : null });
        });
        if (w.lanfear === 'free') {
          run.after(25, (r) => {
            const pos = r.randomOpen({ minFromPlayer: 400 });
            r.spawn('forsaken', pos.x, pos.y, { name: 'Lanfear', label: 'Lanfear (Forsaken)', boss: true, scale: r.scale * 0.6, goal: rand });
            r.toast('Lanfear. You let her live, and now she has come to the end of the world.', 'danger');
          });
        }
        run.toast('Thakan\'dar. Hold the Pit of Doom.', 'danger');
      };
      run.on('enemyKilled', (e) => {
        if (run.flags.stage !== 1) return;
        if (e.tag === 'commander') run.progress('commanders');
        if (e.id === run.flags.demandred) run.complete('demandred');
        if (run.obj('commanders').done && run.obj('demandred').done && !run.flags.toPit) {
          run.flags.toPit = true;
          run.zone({ id: 'gateway', ...at(57, 17), radius: 40, color: '#e7d2ff', label: 'Gateway to Shayol Ghul', onEnter: toPit });
          run.toast('The Field holds. Through the gateway, to Shayol Ghul.', 'good');
        }
      });
      run.on('update', () => {
        if (run.flags.stage !== 2 || run.flags.done) return;
        const held = Math.floor(run.time - run.flags.pitStart);
        run.setProgress('pit', Math.min(90, held));
        if (held >= 90) {
          run.flags.done = true;
          run.complete('pit');
          run.after(0.5, (r) => r.succeed());
        }
      });
    },
    async debrief(run, ctx) {
      await ctx.game.saga.finale(true, ctx);
    },
    onFailure(run, game) {
      if (game.pendingEnding) return;
      game.saga.state.ending = 'dark_one';
      game.pendingEnding = 'dark_one';
    },
  }),
];

export const SAGA_IDS = SAGA_MISSIONS.map((m) => m.id);

// ---------------------------------------------------------------------------
// The Saga engine
// ---------------------------------------------------------------------------

export class Saga {
  constructor(game) {
    this.game = game;
    game.events.on('warderDied', (w) => this.onAllyDeath(w));
    game.events.on('structureDestroyed', (st) => this.onStructureLost(st));
  }

  get state() {
    return this.game.player?.saga ?? null;
  }

  get active() {
    return !!this.state;
  }

  get pol() {
    return this.game.politics.pol;
  }

  /** Sets up a new Saga character: an Aes Sedai already raised, with her years, Ajah and Warder. */
  begin(player, { ajah, service, origin, warder }) {
    const svc = SERVICE[service] ?? SERVICE.seasoned;
    player.rankIndex = 2;
    player.chooseAjah(ajah);
    player.swearOaths();
    // Your chosen Warder rides with you as a story companion; Greens keep extra bonded Warders.
    player.warders = ajah === 'green' ? player.warders.slice(0, warder ? 2 : 3) : [];
    for (const id of ['fireball', 'air_shield', 'healing_flow', 'earth_eruption', 'bonds_of_air', 'ice_lances', 'sky_lightning', 'earthquake', 'delving', 'gateway']) player.learn(id);
    player.level = svc.level;
    player.xp = 0;
    player.statPoints += svc.statPoints;
    player.potential += svc.potential;
    player.prestige = svc.prestige;
    player.stats.strength = Math.min(player.potential, player.stats.strength + Math.floor(svc.level / 3));
    player.saga = defaultSaga({ service, origin: ORIGINS[origin]?.needs && !ORIGINS[origin].needs.includes(service) ? 'prophecy' : origin, warder });
    player.addChronicle(`${svc.years}, of the ${AJAHS[ajah].name} Ajah. Set out to find the Dragon Reborn.`, 'ceremony');
  }

  /** After politics are normalized: the canon Tower and your years in it. */
  applyStartingPolitics() {
    const pol = this.pol;
    const svc = SERVICE[this.state.service] ?? SERVICE.seasoned;
    pol.standing = svc.favor;
    pol.conflict = svc.conflict;
    const amyrlin = pol.sisters.find((s) => s.id === pol.amyrlinId);
    if (amyrlin) {
      amyrlin.name = 'Siuan Sanche';
      amyrlin.ajah = 'blue';
    }
    if (!pol.sisters.some((s) => s.id === 'elaida')) {
      pol.sisters.push({ id: 'elaida', name: 'Elaida a\'Roihan', ajah: 'red', strength: 14, role: 'sister', disposition: 35, status: 'active' });
    }
    const highestRed = pol.sisters.find((s) => s.id === 'head_red');
    if (highestRed) highestRed.name = 'Galina Casban';
  }

  /** The Hall breaks: Elaida takes the stole. */
  applyTowerSplit() {
    const pol = this.pol;
    const siuan = pol.sisters.find((s) => s.id === pol.amyrlinId);
    if (siuan) siuan.status = 'deposed';
    const elaida = pol.sisters.find((s) => s.id === 'elaida');
    if (elaida) {
      elaida.role = 'amyrlin';
      pol.amyrlinId = 'elaida';
    }
    this.state.world.towerSplit = true;
  }

  // -- gating ------------------------------------------------------------------

  nextChapter() {
    const s = this.state;
    return s ? CHAPTERS.find((c) => !s.completed[c.id]) ?? null : null;
  }

  gate(id) {
    const s = this.state;
    if (!s) return 'Only in a Saga game';
    if (s.completed[id]) return 'Done';
    if (this.nextChapter()?.id !== id) return 'Later in the story';
    if (s.lastWeek && this.pol.week <= s.lastWeek) return 'The Wheel turns slowly: end the week to go on';
    return null;
  }

  isVisible(id) {
    const s = this.state;
    return !!s && (!!s.completed[id] || this.nextChapter()?.id === id);
  }

  // -- the ledger ----------------------------------------------------------------

  alive(key) {
    return this.state?.fates[key] === 'alive';
  }

  setFate(key, fate, how) {
    const s = this.state;
    if (!s || s.fates[key] === fate) return;
    s.fates[key] = fate;
    const name = key === 'warder' ? s.warder?.name ?? 'Your Warder' : CHARACTERS[key].name;
    this.note(`${name} ${how}.`, fate === 'alive' ? 'growth' : 'wound');
    this.game.player.addChronicle(`${name} ${how}.`, fate === 'alive' ? 'growth' : 'wound');
  }

  note(text, tone = 'politics') {
    const s = this.state;
    if (!s) return;
    s.log.push({ week: this.pol.week, text, tone });
    if (s.log.length > 80) s.log.shift();
  }

  trust(delta) {
    this.state.world.randTrust = clamp(this.state.world.randTrust + delta, 0, 100);
  }

  trustSet(value) {
    this.state.world.randTrust = clamp(value, 0, 100);
  }

  siuanTrust(delta) {
    this.state.world.siuanTrust = clamp(this.state.world.siuanTrust + delta, 0, 100);
  }

  towerKnows(delta) {
    this.state.world.towerKnows = clamp(this.state.world.towerKnows + delta, 0, 100);
  }

  resolve(id, outcome) {
    const s = this.state;
    if (!s || s.completed[id]) return;
    s.completed[id] = outcome;
    s.lastWeek = this.pol.week;
    const ch = CHAPTERS.find((c) => c.id === id);
    this.note(`${ch.book}: "${ch.title}" ${outcome === 'success' ? 'is written into the Pattern' : 'went badly, and the Pattern bends around it'}.`, outcome === 'success' ? 'success' : 'failure');
    this.game.player.outcomes[id] = outcome === 'success' ? 'success' : 'failed';
  }

  /** Whoever was taken by the Black Ajah ahead of the Stone. */
  tearCaptives() {
    return ['egwene', 'nynaeve', 'elayne'].filter((k) => this.alive(k));
  }

  ledgerSummary() {
    const w = this.state.world;
    const parts = [];
    parts.push(w.taintCleansed ? 'Saidin is clean.' : 'Saidin is still tainted: maddened men will fight for the Shadow.');
    parts.push(w.randTrust >= 60 ? 'Rand trusts you.' : w.randTrust >= 30 ? 'Rand half trusts you.' : 'Rand does not trust you, or any Aes Sedai.');
    if (w.callandor) parts.push('Callandor is in his hand.');
    if (w.blackAjah === 'strong') parts.push('The Black Ajah is strong, and fights openly.');
    if (w.lanfear === 'free') parts.push('Lanfear is free.');
    return parts.join(' ');
  }

  // -- allies and their deaths ---------------------------------------------------------

  spawnAlly(run, key, x, y) {
    if (!this.alive(key)) return null;
    if (run.allies.warders.some((a) => a.record?.fateKey === key && !a.dead)) return null;
    const c = CHARACTERS[key];
    const record = { name: key === 'warder' ? this.state.warder?.name ?? c.name : c.name, alive: true, fateKey: key };
    return run.allies.addStoryAlly(record, { color: c.color, accent: c.accent, ranged: c.ranged ?? null, hpMult: c.hpMult ?? 1, damageMult: c.damageMult ?? 1 }, x, y);
  }

  /** Your Warder, at your side in every mission. */
  spawnWarder(run) {
    if (!this.state?.warder || !this.alive('warder')) return null;
    return this.spawnAlly(run, 'warder', run.player.x - 30, run.player.y + 30);
  }

  onAllyDeath(ally) {
    const key = ally.record?.fateKey;
    if (!key || !this.active) return;
    if (key === 'rand') {
      this.randFalls(() => {
        ally.dead = false;
        ally.downed = false;
        ally.hp = ally.maxHp * 0.5;
        ally.record.alive = true;
      });
      return;
    }
    if (key === 'warder') {
      this.game.player.applyScar('bond_severed');
      this.game.weaver.channel.add(35);
    }
    const run = this.game.missions.run;
    this.setFate(key, 'dead', `fell${run ? ` during "${run.title}"` : ''}`);
    this.game.ui.toast(`${ally.name} is dead.`, 'danger');
  }

  onStructureLost(st) {
    const key = st.fateKey;
    if (!key || !this.active) return;
    if (key === 'rand') {
      this.randFalls(() => {
        st.destroyed = false;
        st.hp = st.maxHp * 0.5;
      });
      return;
    }
    const run = this.game.missions.run;
    this.setFate(key, 'dead', `died${run ? ` during "${run.title}"` : ''}`);
  }

  /** If Rand dies, Nynaeve can bring him back by burning herself out. Otherwise, the Dragon has fallen. */
  randFalls(revive) {
    const run = this.game.missions.run;
    if (this.alive('nynaeve')) {
      revive();
      this.setFate('nynaeve', 'stilled', 'burned herself out forcing Rand\'s stopped heart to beat again');
      for (const a of run?.allies.warders ?? []) if (a.record?.fateKey === 'nynaeve') a.dead = true;
      for (const st of run?.allies.structures ?? []) if (st.fateKey === 'nynaeve') st.destroyed = true;
      run?.say([{ speaker: 'Nynaeve al\'Meara', tone: 'danger', text: 'Rand falls, and does not get up. Nynaeve is on her knees beside him before anyone else moves, pouring everything she has into him, more than she has, until something inside her breaks. Rand breathes. Nynaeve will never touch the Source again.' }]);
      return;
    }
    this.setFate('rand', 'dead', 'fell, and there was no one left who could bring him back');
    this.game.pendingEnding = 'dragon_fallen';
    run?.fail('dragon');
  }

  /** The docks sacrifice: the chapters that follow happen without you. */
  async timeWithoutYou() {
    const s = this.state;
    const w = s.world;
    const lines = [];
    w.randTrust = clamp(w.randTrust - 15, 0, 100);
    lines.push('Dumai\'s Wells: Elaida\'s sisters box Rand. The Asha\'man free him, and he swears no Aes Sedai will touch him again.');
    s.completed.saga_dumai = 'success';
    if (this.alive('nynaeve')) {
      w.taintCleansed = true;
      s.completed.saga_cleansing = 'success';
      lines.push('Shadar Logoth: Rand and Nynaeve cleanse saidin of the taint.');
    } else {
      s.completed.saga_cleansing = 'failure';
      lines.push('Shadar Logoth: Rand tries to cleanse saidin alone, and fails. The taint remains.');
    }
    s.lastWeek = this.pol.week;
    await this.game.dialogue([{ speaker: 'Years without you', tone: 'narration', text: lines.join('\n\n') }]);
  }

  // -- the end -----------------------------------------------------------------------

  score() {
    const s = this.state;
    const w = s.world;
    let score = 0;
    for (const k of ['egwene', 'nynaeve', 'mat', 'perrin']) if (this.alive(k)) score += 2;
    if (this.alive('elayne')) score += 1;
    if (s.warder && this.alive('warder')) score += 1;
    score += w.randTrust >= 60 ? 2 : w.randTrust >= 30 ? 1 : 0;
    if (w.callandor) score += 1;
    if (w.taintCleansed) score += 2;
    if (w.allegiance === 'salidar' || w.allegiance === 'rand') score += 1;
    if (w.fainCaptured) score += 1;
    if (w.hornSafe) score += 1;
    if (w.lanfear !== 'free') score += 1;
    if (w.lost) score += 2;
    if (w.matDagger !== 'carried' && w.matDagger !== 'stolen') score += 1;
    if (w.greenMan === 'alive') score += 1;
    return score;
  }

  async finale(won, ctx) {
    const s = this.state;
    const score = this.score();
    const tier = score >= 16 ? 'light' : score >= 10 ? 'cost' : 'pyrrhic';
    s.ending = tier;
    s.completed.saga_last = 'success';
    const fates = Object.keys(CHARACTERS).filter((k) => k !== 'warder' || s.warder).map((k) => {
      const name = k === 'warder' ? s.warder.name : CHARACTERS[k].name;
      return `${name}: ${FATE_LABELS[s.fates[k]] ?? s.fates[k]}`;
    });
    const text = {
      light: 'The Dark One is sealed away, cleaner and stronger than the Bore ever was. Rand al\'Thor walks away from Shayol Ghul, though the world believes him dead. The Tower stands whole. This is what the Prophecies called a Memory of Light, and you are in every verse of it.',
      cost: 'The Dark One is sealed, and the world will live. But the price was paid in names you will carry for the rest of your long life. When the bards sing of Tarmon Gai\'don, they will sing your name between the dead.',
      pyrrhic: 'The Dark One is sealed, barely. Half the world is ash, the Tower is a ruin of grief, and the friends who began this road with you are mostly gone. The Wheel turns on. It is not the Age anyone hoped for.',
    }[tier];
    ctx.player.addChronicle(`Tarmon Gai'don. ${tier === 'light' ? 'A Memory of Light.' : tier === 'cost' ? 'Victory, at a cost.' : 'A victory that felt like defeat.'}`, 'ceremony');
    await ctx.say([
      { speaker: 'Tarmon Gai\'don', tone: 'ceremony', text },
      { speaker: 'The Pattern ledger', tone: 'narration', text: `${fates.join('\n')}\n\nThe Pattern's measure of your road: ${score}.` },
      { speaker: 'The Wheel of Time turns', tone: 'narration', text: 'Your saga is complete. You may go on: the Tower still needs its sisters, and the nations their Aes Sedai.' },
    ]);
  }
}
