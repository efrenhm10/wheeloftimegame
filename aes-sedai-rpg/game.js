// Main state machine, fixed-step loop, input, camera, rendering, persistence and failure handling.

import { clamp, EventBus, RNG, storage } from './util.js';
import { Effects, TileMap, T } from './world.js';
import { Player } from './player.js';
import { ELEMENTS, ELEMENT_COLORS, Weaver } from './magic.js';
import { EnemyManager } from './enemies.js';
import { AllyManager } from './allies.js';
import { MissionEngine, MISSION_BY_ID } from './missions.js';
import { UI } from './ui.js';
import { SisterManager, TowerPolitics, normalizePolitics } from './towerPolitics.js';
import { Assignments } from './assignments.js';
import { Ascension } from './ascension.js';
import { Saga, normalizeSaga } from './saga.js';

const SAVE_KEY = 'wot-aes-sedai:save:v1';
const SAVE_VERSION = 1;
const STEP = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;

const DEVICE_KEY = 'wot-aes-sedai:device';
const LEGACY_TOUCH_KEY = 'wot-aes-sedai:touch';
const DEVICES = ['computer', 'phone'];

class Input {
  constructor() {
    this.keys = new Set();
    this.queued = new Set();
    this.axis = { x: 0, y: 0 };
    this.mouse = { x: 0, y: 0, worldX: 0, worldY: 0, inside: false };
  }

  isDown(code) {
    return this.keys.has(code);
  }

  queue(action) {
    this.queued.add(action);
  }

  consume(action) {
    const had = this.queued.has(action);
    this.queued.delete(action);
    return had;
  }

  reset() {
    this.keys.clear();
    this.queued.clear();
    this.axis = { x: 0, y: 0 };
  }
}

class Game {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.events = new EventBus();
    this.effects = new Effects();
    this.rng = new RNG();
    this.input = new Input();
    this.map = new TileMap(4, 4, T.FLOOR);
    this.player = null;
    this.enemies = new EnemyManager(this);
    this.enemies.elementColors = ELEMENT_COLORS;
    this.allies = new AllyManager(this);
    this.weaver = new Weaver(this);
    this.missions = new MissionEngine(this);
    this.politics = new TowerPolitics(this);
    this.assignments = new Assignments(this);
    this.ascension = new Ascension(this);
    this.saga = new Saga(this);
    this.npcs = new SisterManager(this);
    this.ui = new UI(this);
    this.weekBusy = false;
    this.events.on('enemyKilled', (enemy, info) => this.awardKill(enemy, info));
    this.state = 'title';
    this.time = 0;
    this.camera = { x: 0, y: 0, zoom: 1, viewW: 0, viewH: 0 };
    this.dpr = 1;
    this.pendingEnding = null;
    this.activeMissionId = null;
    this.burnoutActive = false;
    this.exploreTimer = 0;
    this.lastFrame = performance.now();
    this.accumulator = 0;
    this.errorCount = 0;
    this.motes = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), s: 0.2 + Math.random() * 0.8 }));
  }

  init() {
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindInput();
    this.bindTouch();
    this.applyTouchMode();
    window.addEventListener('error', (e) => this.ui.reportError(`Unexpected error: ${e.message ?? 'unknown'}`));
    window.addEventListener('unhandledrejection', (e) => {
      console.error('[game] unhandled rejection', e.reason);
      this.ui.reportError('A background task failed; the game continues.');
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'mission') this.pause();
    });
    this.returnToTitle();
    requestAnimationFrame((t) => this.frame(t));
  }

  // -- input --------------------------------------------------------------------

  // -- touch controls ---------------------------------------------------------------

  /** 'phone' or 'computer': chosen on the title or pause screen, guessed from the device until then. */
  get device() {
    const saved = storage.read(DEVICE_KEY);
    if (DEVICES.includes(saved)) return saved;
    const legacy = storage.read(LEGACY_TOUCH_KEY);
    if (legacy === 'on') return 'phone';
    if (legacy === 'off') return 'computer';
    const coarse = window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window;
    return coarse ? 'phone' : 'computer';
  }

  get touchEnabled() {
    return this.device === 'phone';
  }

  setDevice(device) {
    if (!DEVICES.includes(device)) return;
    storage.write(DEVICE_KEY, device);
    this.applyTouchMode();
  }

  applyTouchMode() {
    const on = this.touchEnabled;
    document.body.classList.toggle('touch', on);
    document.body.classList.toggle('desktop', !on);
    this.ui.setTouchControls(on, this.device);
  }

  /** The pattern a phone Cast releases: the gathered weave, else the last one, else a raw flow of your affinity. */
  touchPattern() {
    const w = this.weaver;
    if (w.threads.length) return w.threads;
    if (w.lastPattern) return w.lastPattern;
    return [this.player.affinity ?? 'fire'];
  }

  /**
   * Cast on a phone. A tap while the weave is still settling is remembered and fires the moment
   * it is ready (no message); holding Cast keeps repeating it.
   */
  touchCast(target = null) {
    const aim = target ?? this.autoAim();
    const result = this.weaver.castPattern(this.touchPattern().slice(), aim.x, aim.y, { quiet: true });
    if (result === 'cooldown') this.touchQueue = { target, until: performance.now() + 1500 };
    else this.touchQueue = null;
    return result;
  }

  updateTouchCasting() {
    if (!this.touchEnabled) return;
    const queued = this.touchQueue && performance.now() < this.touchQueue.until;
    if (!this.touchCastHeld && !queued) {
      this.touchQueue = null;
      return;
    }
    if (this.weaver.patternCooldown(this.touchPattern()) > 0) return;
    if (this.touchCastHeld && !queued) {
      // Holding never overdraws by itself: it waits for the Power to return.
      const weave = this.weaver.identify(this.touchPattern());
      const cost = weave ? this.weaver.assess(weave).cost ?? 0 : 0;
      if (this.player.power < cost) return;
    }
    this.touchCast(this.touchCastHeld ? null : this.touchQueue?.target ?? null);
    if (!this.touchCastHeld) this.touchQueue = null;
  }

  /** The nearest visible foe, or a point ahead of you: where a touch "Cast" aims. */
  autoAim() {
    const p = this.player;
    const foe = this.enemies.nearest(p.x, p.y, 480, (e) => e.countsAsHostile && e.isVisibleTo(p) && this.map.lineOfSight(p.x, p.y, e.x, e.y));
    if (foe) return { x: foe.x, y: foe.y };
    return { x: p.x + Math.cos(p.facing) * 160, y: p.y + Math.sin(p.facing) * 160 };
  }

  bindTouch() {
    const stick = document.getElementById('joystick');
    const knob = document.getElementById('joystick-knob');
    let pointer = null;
    const move = (e) => {
      const rect = stick.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const max = rect.width / 2;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const len = Math.hypot(dx, dy);
      if (len > max) {
        dx = (dx / len) * max;
        dy = (dy / len) * max;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.input.axis = { x: dx / max, y: dy / max };
    };
    const end = () => {
      pointer = null;
      knob.style.transform = '';
      this.input.axis = { x: 0, y: 0 };
    };
    stick.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      pointer = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      move(e);
    });
    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId === pointer) move(e);
    });
    stick.addEventListener('pointerup', end);
    stick.addEventListener('pointercancel', end);
    for (const btn of document.querySelectorAll('[data-touch]')) {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const action = btn.dataset.touch;
        if (action === 'pause') {
          if (this.state === 'mission') this.pause();
          else if (this.state === 'paused') this.resume();
          return;
        }
        if (this.state !== 'mission' || this.ui.dialogueOpen || !this.player) return;
        this.safely('touch', () => {
          const aim = this.autoAim();
          if (action === 'dash') this.input.queue('dash');
          else if (action === 'cast') {
            this.touchCastHeld = true;
            this.touchCast();
          }
          else if (action === 'repeat') this.weaver.recastLast(aim.x, aim.y, { quiet: true });
          else if (action === 'clear') this.weaver.clearThreads();
          else if (action === 'ability') this.weaver.useAjahAbility();
          else if (action === 'artifact') this.weaver.useArtifact();
        });
      });
    }
    const castBtn = document.getElementById('touch-cast');
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture']) castBtn.addEventListener(type, () => {
      this.touchCastHeld = false;
    });
    for (const btn of document.querySelectorAll('[data-device]')) btn.addEventListener('click', () => this.setDevice(btn.dataset.device));
    window.matchMedia?.('(pointer: coarse)').addEventListener?.('change', () => this.applyTouchMode());
  }

  bindInput() {
    const typing = (e) => e.target instanceof HTMLElement && e.target.matches('input, textarea, select');
    window.addEventListener('keydown', (e) => {
      if (typing(e)) return;
      if (this.ui.handleKey(e)) return;
      if (this.state === 'paused' && (e.code === 'Escape' || e.code === 'KeyP')) {
        e.preventDefault();
        this.resume();
        return;
      }
      if (this.state !== 'mission') return;
      this.input.keys.add(e.code);
      const digit = /^Digit([1-5])$/.exec(e.code) ?? /^Numpad([1-5])$/.exec(e.code);
      if (digit) {
        e.preventDefault();
        if (!e.repeat) this.weaver.addThread(ELEMENTS[Number(digit[1]) - 1].id);
        return;
      }
      switch (e.code) {
        case 'Backspace':
          e.preventDefault();
          this.weaver.removeThread();
          break;
        case 'KeyQ':
          this.weaver.clearThreads();
          break;
        case 'Space':
          e.preventDefault();
          if (!e.repeat) this.input.queue('dash');
          break;
        case 'KeyF':
          if (!e.repeat) this.safely('ability', () => this.weaver.useAjahAbility());
          break;
        case 'KeyR':
          if (!e.repeat) this.safely('artifact', () => this.weaver.useArtifact());
          break;
        case 'Escape':
        case 'KeyP':
          e.preventDefault();
          this.pause();
          break;
        case 'KeyH':
          this.pause();
          this.ui.returnScreen = 'pause';
          this.ui.showScreen('help');
          break;
        default:
          if (e.code.startsWith('Arrow')) e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => this.input.keys.delete(e.code));
    window.addEventListener('blur', () => this.input.reset());
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointermove', (e) => this.updatePointer(e));
    this.canvas.addEventListener('pointerleave', () => {
      this.input.mouse.inside = false;
    });
    this.canvas.addEventListener('pointerdown', (e) => {
      this.updatePointer(e);
      if (this.state !== 'mission' || this.ui.dialogueOpen || !this.player) return;
      e.preventDefault();
      const { worldX, worldY } = this.input.mouse;
      this.safely('weave', () => {
        if (e.button === 2) this.weaver.recastLast(worldX, worldY);
        else if (e.button === 0 && e.pointerType === 'touch') this.touchCast({ x: worldX, y: worldY });
        else if (e.button === 0) this.weaver.release(worldX, worldY);
      });
    });
  }

  updatePointer(e) {
    const rect = this.canvas.getBoundingClientRect();
    const m = this.input.mouse;
    m.x = e.clientX - rect.left;
    m.y = e.clientY - rect.top;
    m.inside = true;
    this.updateMouseWorld();
  }

  updateMouseWorld() {
    const m = this.input.mouse;
    const cam = this.camera;
    m.worldX = cam.x - cam.viewW / 2 + m.x / cam.zoom;
    m.worldY = cam.y - cam.viewH / 2 + m.y / cam.zoom;
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || window.innerWidth;
    const hgt = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(hgt * this.dpr);
    this.updateCameraZoom();
  }

  updateCameraZoom() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const hgt = this.canvas.clientHeight || window.innerHeight;
    const vision = this.player?.mod('cameraZoom', 1) ?? 1;
    this.camera.zoom = clamp(Math.min(w / 1000, hgt / 680), 0.65, 1.6) * vision;
    this.camera.viewW = w / this.camera.zoom;
    this.camera.viewH = hgt / this.camera.zoom;
  }

  // -- flow -----------------------------------------------------------------------

  returnToTitle() {
    this.state = 'title';
    this.ui.setHUDVisible(false);
    this.ui.showTitle(!!storage.read(SAVE_KEY));
  }

  beginCreation() {
    this.state = 'create';
    this.ui.showCreate();
  }

  /** sagaOptions: { ajah, service, origin, warder } starts a Saga game; omit it for the Free Tower. */
  startNewGame(name, affinity, sagaOptions = null) {
    try {
      this.player = new Player({ name, affinity });
      if (sagaOptions) this.saga.begin(this.player, sagaOptions);
    } catch (err) {
      this.ui.reportError(err.message);
      return;
    }
    if (!sagaOptions) this.player.addChronicle('Arrived at the White Tower as a Novice.', 'ceremony');
    this.player.politics = normalizePolitics(null);
    this.ascension.ensureState();
    if (sagaOptions) this.saga.applyStartingPolitics();
    this.politics.generateWeek();
    this.pendingEnding = null;
    this.save();
    this.updateCameraZoom();
    if (sagaOptions) {
      this.ui.hubTab = 'missions';
      this.startMission('saga_winternight');
    } else this.startMission('garden_breach');
  }

  async continueGame() {
    const data = storage.read(SAVE_KEY);
    if (!data || data.version !== SAVE_VERSION) {
      this.ui.reportError('No readable save was found.');
      this.returnToTitle();
      return;
    }
    try {
      this.player = Player.deserialize(data.player);
    } catch (err) {
      console.error('[game] save load failed', err);
      this.ui.reportError('Your save could not be read. Begin a new life.');
      this.returnToTitle();
      return;
    }
    this.player.politics = normalizePolitics(this.player.politics);
    this.player.saga = normalizeSaga(this.player.saga);
    this.ascension.ensureState();
    if (!this.player.politics.pending.length && this.player.politics.week === 1) this.politics.generateWeek();
    this.pendingEnding = null;
    this.updateCameraZoom();
    const abandoned = data.inMission && MISSION_BY_ID[data.inMission];
    if (abandoned && !abandoned.safe) {
      this.ui.hideScreens();
      this.state = 'briefing';
      await this.missions.applyFailure(abandoned, 'abandoned', true);
      this.save();
      if (this.pendingEnding) {
        this.gameOver(this.pendingEnding);
        return;
      }
    }
    if (this.maybeStartCoup()) return;
    this.enterHub();
  }

  enterHub() {
    this.state = 'hub';
    this.activeMissionId = null;
    this.ui.setHUDVisible(false);
    if (this.player) this.player.resetRuntime(0, 0);
    this.ui.renderHub();
    this.ui.showScreen('hub');
  }

  async startMission(id) {
    this.ui.hideScreens();
    this.ui.clearToasts();
    this.state = 'briefing';
    try {
      await this.missions.start(id);
    } catch (err) {
      console.error('[game] mission start failed', err);
      this.ui.reportError('The mission could not begin.');
      this.enterHub();
    }
  }

  markMissionStarted(id) {
    this.activeMissionId = id;
    this.save();
  }

  enterMission() {
    this.state = 'mission';
    this.input.reset();
    this.ui.hideScreens();
    this.ui.setHUDVisible(true);
    if (this.touchEnabled && window.innerHeight > window.innerWidth && !this.sidewaysHinted) {
      this.sidewaysHinted = true;
      this.ui.toast('Tip: turn your phone sideways for a wider view.', 'info', 4);
    }
  }

  freezeMission() {
    this.state = 'resolving';
    this.weaver.clearThreads();
  }

  finishMission() {
    this.activeMissionId = null;
    if (this.pendingEnding) {
      this.gameOver(this.pendingEnding);
      return;
    }
    this.save();
    if (this.maybeStartCoup()) return;
    this.enterHub();
  }

  /** When Tower Stability has collapsed, the coup begins at once. */
  maybeStartCoup() {
    if (!this.player || this.player.rankIndex < 2 || !this.player.politics?.coup?.pending) return false;
    this.startMission('tower_coup');
    return true;
  }

  async endWeek() {
    if (this.state !== 'hub' || this.weekBusy || !this.player) return;
    this.weekBusy = true;
    this.ui.hideScreens();
    this.state = 'briefing';
    try {
      const ending = this.player.politics.week;
      const { lines, leftover } = this.politics.advanceWeek();
      this.ascension.weekly(lines);
      await this.dialogue([{ speaker: `Week ${ending} ends`, tone: 'narration', text: lines.join('\n') }]);
      for (const entry of leftover) await this.politics.runEvent(entry, 'letter');
      this.save();
      if (this.maybeStartCoup()) return;
    } catch (err) {
      console.error('[game] week advance failed', err);
      this.ui.reportError('The week could not be closed cleanly; your progress was kept.');
    } finally {
      this.weekBusy = false;
    }
    this.enterHub();
  }

  startAssignment(key) {
    if (this.state !== 'hub') return;
    this.assignments.start(key);
  }

  /** Runs a dialogue-driven political action from the hub, then returns to it. */
  async hubAction(fn) {
    if (this.state !== 'hub') return;
    this.ui.hideScreens();
    this.state = 'briefing';
    try {
      await fn();
    } catch (err) {
      console.error('[game] political action failed', err);
      this.ui.reportError('That plan fell apart unexpectedly; your progress was kept.');
    } finally {
      this.save();
      this.enterHub();
    }
  }

  async presentEvidence() {
    if (this.state !== 'hub') return;
    this.ui.hideScreens();
    this.state = 'briefing';
    try {
      await this.politics.presentEvidence();
    } finally {
      this.enterHub();
    }
  }

  awardKill(enemy, info) {
    const p = this.player;
    if (!p || this.state !== 'mission' || !enemy.xp || info?.severed) return;
    const { gained, levels } = p.gainXP(enemy.xp);
    if (gained) this.effects.text(enemy.x, enemy.y - 32, `+${gained} XP`, '#b7a8ff', 11);
    if (levels) this.ui.toast(`Level ${p.level}! Spend your stat points in the Tower.`, 'good');
  }

  pause() {
    if (this.state !== 'mission') return;
    this.state = 'paused';
    this.input.reset();
    this.ui.setAbandonLabel(!!this.missions.run?.def.safe);
    this.ui.showScreen('pause');
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'mission';
    this.ui.hideScreens();
  }

  async abandonMission() {
    if (this.state !== 'paused' || !this.missions.active) return;
    this.ui.hideScreens();
    if (this.missions.run.def.safe) {
      this.state = 'mission';
      this.missions.resolve(false, 'left');
      return;
    }
    const [confirm] = await this.dialogue([
      {
        speaker: 'Abandon the mission?',
        tone: 'danger',
        text: 'Walking away counts as failure, with every consequence that carries.',
        choices: [{ label: 'Stay and fight.', value: false }, { label: 'Abandon it.', value: true }],
      },
    ]);
    if (!confirm) {
      this.state = 'mission';
      return;
    }
    this.state = 'mission';
    this.missions.resolve(false, 'abandoned');
  }

  gameOver(kind) {
    this.missions.abort();
    this.state = 'gameover';
    this.activeMissionId = null;
    storage.remove(SAVE_KEY);
    this.ui.setHUDVisible(false);
    this.ui.showGameOver(kind, this.player);
  }

  save() {
    if (!this.player) return;
    const ok = storage.write(SAVE_KEY, {
      version: SAVE_VERSION,
      savedAt: new Date().toISOString(),
      inMission: this.activeMissionId,
      player: this.player.serialize(),
    });
    if (!ok) this.ui.reportError('Progress could not be saved in this browser.');
  }

  dialogue(nodes) {
    return this.ui.dialogue(nodes);
  }

  // -- arena ------------------------------------------------------------------------

  loadArena(built, { keepVitals = false } = {}) {
    if (!built?.map || !built.spawn) throw new Error('Arena is missing a map or spawn point.');
    this.map = built.map;
    this.enemies.clear();
    this.allies.clear();
    this.npcs.clear();
    this.effects.clear();
    const p = this.player;
    if (keepVitals) {
      const { health, power } = p;
      const danger = this.weaver.channel.danger;
      this.weaver.reset();
      this.weaver.channel.danger = danger;
      p.x = built.spawn.x;
      p.y = built.spawn.y;
      p.health = health;
      p.power = power;
      p.stun = 0;
      p.root = 0;
    } else {
      this.weaver.reset();
      p.resetRuntime(built.spawn.x, built.spawn.y);
    }
    this.camera.x = p.x;
    this.camera.y = p.y;
    this.updateCameraZoom();
    this.map.explore(p.x, p.y, p.visionRadius);
    if (p.mod('revealMap', false)) {
      const found = this.revealHidden();
      if (found) this.ui.toast(`Eyes and Ears: ${found} secret route${found > 1 ? 's' : ''} revealed.`, 'good');
    }
  }

  /** Reveals the whole map, every secret passage and every trap (Blue Ajah, Seeing-Lens). */
  revealHidden() {
    this.map.exploreAll();
    const found = this.map.revealAllSecrets();
    for (const trap of this.missions.run?.traps ?? []) trap.revealed = true;
    for (const e of this.enemies.list) e.revealed = true;
    return found;
  }

  // -- player harm and burnout ----------------------------------------------------------

  damagePlayer(amount, source, opts = {}) {
    const p = this.player;
    if (!p || p.downed || this.state !== 'mission') return;
    if (opts.stun) p.stun = Math.max(p.stun, opts.stun);
    if (opts.root) p.root = Math.max(p.root, opts.root);
    if (p.invuln > 0) return;
    let dmg = amount * p.damageTakenMult;
    const shield = p.buffs.shield;
    if (shield.amount > 0) {
      const absorbed = Math.min(shield.amount, dmg);
      shield.amount -= absorbed;
      dmg -= absorbed;
      this.effects.ring(p.x, p.y, 26, '#bfe6ff', 0.3, 2);
      if (dmg <= 0) {
        this.effects.text(p.x, p.y - 26, 'Absorbed', '#bfe6ff', 11);
        return;
      }
    }
    p.health -= dmg;
    p.invuln = 0.35;
    p.flash = 0.15;
    this.effects.text(p.x, p.y - 22, `-${Math.round(dmg)}`, '#ff6b6b', 14);
    this.effects.shake(Math.min(8, 2 + dmg * 0.2), 0.18);
    if (this.weaver.threads.length && this.rng.chance(0.35)) this.weaver.disrupt();
    if (p.health <= 0) this.downPlayer(source?.name ?? 'the Shadow');
  }

  /** Self-inflicted harm (overdraw, backlash, traps, burnout). Ignores shields and invulnerability. */
  harmPlayer(amount, message) {
    const p = this.player;
    if (!p || p.downed || this.state !== 'mission') return;
    p.health -= amount;
    p.flash = 0.2;
    this.effects.text(p.x, p.y - 22, `-${Math.round(amount)}`, '#ff9a5a', 14);
    if (message) this.ui.toast(message, 'danger');
    if (p.health <= 0) this.downPlayer('your own channeling');
  }

  downPlayer(cause) {
    const p = this.player;
    p.health = 0;
    p.downed = true;
    this.weaver.clearThreads();
    this.effects.shake(10, 0.5);
    this.ui.toast(`You fall, struck down by ${cause}.`, 'danger');
    this.events.emit('playerDowned', cause);
  }

  async handleBurnout(cause) {
    const p = this.player;
    if (this.burnoutActive || !p || this.state !== 'mission') return;
    this.burnoutActive = true;
    try {
      p.burnouts += 1;
      this.weaver.clearThreads();
      this.weaver.channel.danger = p.dangerProfile.max * 0.45;
      p.channelLock = 10;
      p.applyScar('saidar_burn');
      this.effects.burst(p.x, p.y, '#ffffff', 60, 320, 1, 5);
      this.effects.ring(p.x, p.y, 200, '#ffffff', 0.8, 8);
      this.effects.shake(18, 0.9);
      this.save();
      if (p.stilled) {
        p.addChronicle('Burned out a third time, and was stilled.', 'shadow');
        await this.dialogue([
          { speaker: 'Burnout', tone: 'danger', text: cause === 'surge' ? 'The flows surge without warning, and this time there is no end to it. Saidar pours through you, and then it is gone.' : 'You reach for more than you can hold, one time too many. The One Power fills you to bursting, and then it is gone.' },
        ]);
        this.gameOver('stilled');
        return;
      }
      const remaining = Player.MAX_BURNOUTS - p.burnouts;
      await this.dialogue([
        {
          speaker: 'Burnout',
          tone: 'danger',
          text: `${cause === 'surge' ? 'Without warning the flows surge past your control.' : 'You draw past the limit of what you can bear.'} Saidar roars through you like a river through a broken dam, and something inside you scorches. When it passes, the Source is a distant glow you cannot reach.`,
        },
        {
          speaker: 'Consequences',
          tone: 'danger',
          text: `Permanent: Saidar Burn (-1 Strength, -1 Reserve). You cannot channel for 10 seconds.\n${remaining === 1 ? 'One more burnout and you will be stilled, cut off from the Source forever.' : `${remaining} more burnouts and you will be stilled.`}`,
        },
      ]);
      this.events.emit('burnout', cause);
      this.harmPlayer(p.maxHealth * 0.25, null);
      this.save();
    } finally {
      this.burnoutActive = false;
    }
  }

  onForbiddenWeave(weave) {
    const p = this.player;
    p.prestige -= 6;
    if (!p.flags.wovebalefire) {
      p.flags.wovebalefire = true;
      p.addChronicle(`Wove ${weave.name}, forbidden by the Tower.`, 'shadow');
    }
    this.ui.toast(`You have woven ${weave.name}. If the Hall learns of it... (-6 prestige)`, 'danger');
  }

  // -- loop ----------------------------------------------------------------------------

  frame(now) {
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= STEP && steps < MAX_STEPS_PER_FRAME) {
      this.safely('update', () => this.update(STEP));
      this.accumulator -= STEP;
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;
    this.safely('render', () => this.render());
    requestAnimationFrame((t) => this.frame(t));
  }

  /** Runs a subsystem step; a thrown error is reported once and never stops the loop. */
  safely(label, fn) {
    try {
      fn();
    } catch (err) {
      this.errorCount++;
      console.error(`[game] ${label} failed`, err);
      this.ui.reportError(`A ${label} error was contained: ${err.message}`);
    }
  }

  update(dt) {
    this.time += dt;
    if (this.state === 'mission' && !this.ui.dialogueOpen && this.player) {
      const p = this.player;
      this.updateMouseWorld();
      p.update(dt, this.input, this.map);
      this.weaver.update(dt);
      this.enemies.update(dt);
      this.allies.update(dt);
      this.npcs.update(dt);
      this.missions.update(dt);
      this.exploreTimer -= dt;
      if (this.exploreTimer <= 0) {
        this.exploreTimer = 0.2;
        this.map.explore(p.x, p.y, p.visionRadius);
      }
      this.safely('touch', () => this.updateTouchCasting());
      this.updateCamera(dt);
    }
    if (this.state !== 'paused' && !this.ui.dialogueOpen) this.effects.update(dt);
    if (!this.ui.el.hud.hidden) this.ui.updateHUD(dt);
  }

  updateCamera(dt) {
    const p = this.player;
    const cam = this.camera;
    const t = 1 - Math.exp(-8 * dt);
    // On an upright phone the weave bar fills the lower middle: frame the player higher up.
    const lift = this.touchEnabled && window.innerHeight > window.innerWidth ? cam.viewH * 0.12 : 0;
    cam.x += (p.x - cam.x) * t;
    cam.y += (p.y + lift - cam.y) * t;
    const halfW = cam.viewW / 2;
    const halfH = cam.viewH / 2;
    cam.x = this.map.width <= cam.viewW ? this.map.width / 2 : clamp(cam.x, halfW, this.map.width - halfW);
    cam.y = this.map.height <= cam.viewH - lift ? this.map.height / 2 + lift : clamp(cam.y, halfH, this.map.height - halfH + lift);
  }

  render() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const hgt = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const inWorld = this.player && ['mission', 'paused', 'resolving'].includes(this.state);
    if (!inWorld) {
      this.renderAmbient(ctx, w, hgt);
      return;
    }
    ctx.fillStyle = this.map.background;
    ctx.fillRect(0, 0, w, hgt);
    const cam = this.camera;
    const shake = this.effects.shakeOffset();
    const left = cam.x - cam.viewW / 2 + shake.x;
    const top = cam.y - cam.viewH / 2 + shake.y;
    const scale = this.dpr * cam.zoom;
    ctx.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
    const time = this.time;
    this.map.render(ctx, { x: left, y: top, w: cam.viewW, h: cam.viewH });
    this.allies.renderUnder(ctx, time);
    this.missions.render(ctx, time);
    this.weaver.renderUnder(ctx, time);
    this.enemies.render(ctx, time);
    this.allies.render(ctx, time);
    this.npcs.render(ctx, time);
    this.player.render(ctx, time, this.weaver.threads.map((id) => ELEMENT_COLORS[id]));
    this.weaver.render(ctx, time);
    this.effects.render(ctx);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.renderOverlays(ctx, w / this.dpr, hgt / this.dpr);
  }

  renderOverlays(ctx, w, hgt) {
    const p = this.player;
    const ch = this.weaver.channel;
    const ratio = ch.danger / p.dangerProfile.max;
    const state = ch.state.id;
    if (ratio > 0.3) {
      const pulse = state === 'critical' ? 0.5 + Math.sin(this.time * 9) * 0.25 : 0.35;
      const g = ctx.createRadialGradient(w / 2, hgt / 2, Math.min(w, hgt) * 0.3, w / 2, hgt / 2, Math.max(w, hgt) * 0.75);
      const color = state === 'critical' ? '255,40,40' : state === 'volatile' ? '200,60,255' : '255,220,140';
      g.addColorStop(0, `rgba(${color},0)`);
      g.addColorStop(1, `rgba(${color},${(ratio * pulse).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, hgt);
    }
    if (p.health / p.maxHealth < 0.3 && !p.downed) {
      ctx.fillStyle = `rgba(120,0,0,${0.12 + Math.sin(this.time * 4) * 0.06})`;
      ctx.fillRect(0, 0, w, hgt);
    }
    if (p.channelLock > 0) {
      ctx.fillStyle = 'rgba(20,20,30,0.25)';
      ctx.fillRect(0, 0, w, hgt);
    }
    const m = this.input.mouse;
    if (m.inside && this.state === 'mission') {
      const colors = this.weaver.threads.map((id) => ELEMENT_COLORS[id]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = colors[0] ?? 'rgba(255,255,255,0.7)';
      ctx.beginPath();
      ctx.arc(m.x, m.y, 9, 0, Math.PI * 2);
      ctx.stroke();
      colors.forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(m.x + (i - (colors.length - 1) / 2) * 8, m.y + 16, 3, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }

  /** Title and hub backdrop: the White Tower under a night sky. */
  renderAmbient(ctx, w, hgt) {
    const g = ctx.createLinearGradient(0, 0, 0, hgt);
    g.addColorStop(0, '#0b0a16');
    g.addColorStop(1, '#1d1626');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, hgt);
    for (const mote of this.motes) {
      const x = ((mote.x + this.time * 0.004 * mote.s) % 1) * w;
      const y = ((mote.y - this.time * 0.01 * mote.s + 1) % 1) * hgt;
      ctx.fillStyle = `rgba(255,246,216,${0.2 + mote.s * 0.5})`;
      ctx.fillRect(x, y, 2 * this.dpr * mote.s, 2 * this.dpr * mote.s);
    }
    const tw = Math.min(w, hgt) * 0.09;
    const tx = w * 0.72;
    ctx.fillStyle = 'rgba(232,228,218,0.9)';
    ctx.beginPath();
    ctx.moveTo(tx - tw, hgt);
    ctx.lineTo(tx - tw * 0.7, hgt * 0.22);
    ctx.lineTo(tx, hgt * 0.12);
    ctx.lineTo(tx + tw * 0.7, hgt * 0.22);
    ctx.lineTo(tx + tw, hgt);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,240,190,0.5)';
    for (let i = 0; i < 9; i++) ctx.fillRect(tx - tw * 0.15, hgt * (0.3 + i * 0.07), tw * 0.3, hgt * 0.015);
  }
}

// Expose nothing globally; the single game instance lives in this module.
const game = new Game();
export default game;

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => game.init());
else game.init();
