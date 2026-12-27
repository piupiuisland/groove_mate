<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { loadAbc2svg, type AbcConstructor } from '../../core/notation/abc2svg';
  import {
    dueLine as dueLineOf,
    FollowIndex,
    followPage,
    nextOffscreen,
    nextPlayed,
    shownLines,
    type HighlightMode,
  } from '../../core/notation/follow';
  import { displayHeights, pageOfLine, paginate } from '../../core/notation/layout';
  import { renderSheet, type Sheet, type SheetView } from '../../core/notation/sheet';
  import { isCompoundMeter } from '../../core/groove/grooveModel';
  import { RECORDING_MAX_RATE, type LoopSettings } from '../../core/playback/controller';
  import { cleanTrainer, defaultTrainer } from '../../core/playback/trainer';
  import { arrangementOf } from '../../core/score/arrangement';
  import { pickPlayed, rangeOf, resolveRange } from '../../core/score/loopRange';
  import { barRangeText, barText, buildSequence, writtenBarOf } from '../../core/score/sequence';
  import { scoreTimeline } from '../../core/score/timeline';
  import type { PracticeSettings, Project } from '../../core/storage/project';
  import { SessionTracker } from '../../core/storage/sessions';
  import type { Recording } from '../../core/storage/recordings';
  import { newId } from '../../core/groove/library';
  import { songInfo } from '../library/format';
  import { followFrames } from './frames';
  import { library } from '../library.svelte';
  import { levelText, useWindowTitle, windowTitle } from '../windowTitle.svelte';
  import { playback } from '../playback.svelte';
  import { setupHref } from '../router.svelte';
  import { ScreenAwake } from '../stage/wakeLock';
  import { loadRecording, type LoadedRecording } from './recording';

  interface Props {
    id: string;
  }
  let { id }: Props = $props();

  // Raw: saved to IndexedDB as is (it cannot store reactive proxies).
  let project = $state.raw<Project | null | undefined>(undefined);
  let Abc = $state<AbcConstructor | null>(null);
  let failure = $state<string | null>(null);
  let width = $state(0);
  let height = $state(0);
  /** First line of the page shown: kept in view when the window (and so the pages) change. */
  let anchorLine = $state(0);
  /**
   * A line of the page before, shown on top of this one: the page turned early and its bar is
   * still being played (PLAN Phase 3). Null once the music has left it.
   */
  let carryLine = $state<number | null>(null);

  useWindowTitle(() => [project?.title, levelText(project)]);

  $effect(() => {
    const wanted = id;
    project = undefined;
    library.get(wanted).then(
      (p) => {
        if (wanted === id) project = p ?? null;
      },
      (e: unknown) => (failure = `The song could not be loaded: ${(e as Error).message}`),
    );
  });

  $effect(() => {
    loadAbc2svg().then(
      (ctor) => (Abc = ctor),
      (e: unknown) =>
        (failure = `The notation engine could not be loaded: ${(e as Error).message}`),
    );
  });

  const view: SheetView = $derived(project?.practice.viewMode ?? 'written');
  // From the record alone: saving practice settings must not rebuild the song (and stop it).
  const record = $derived(project?.score.record);
  const song = $derived(record ? arrangementOf(record) : null);
  const sheet: Sheet | null = $derived(Abc && song ? renderSheet(Abc, song, view) : null);
  /** Stage Mode (PLAN Phase 4): full screen, only the score and what a player needs. */
  let stage = $state(false);
  /** The second screen's window, while the score is shown there (Phase 6, see openScreen). */
  let screenWindow = $state.raw<Window | null>(null);
  const dual = $derived(screenWindow !== null);
  /**
   * In Stage every line gets the height of the tallest (a row): a line put in another's place
   * on a page turn then moves nothing around it.
   */
  const rowHeight = $derived(
    (stage || dual) && sheet && width > 0 ? Math.max(...displayHeights(sheet.lines, width)) : null,
  );
  const pages = $derived(
    sheet && width > 0 && height > 0
      ? paginate(
          rowHeight === null
            ? displayHeights(sheet.lines, width)
            : sheet.lines.map(() => rowHeight),
          height,
          project?.practice.rowsPerPage,
        )
      : [],
  );
  const page = $derived(pageOfLine(pages, anchorLine));
  /** The lines on screen (sheet line indices), one per place on the page (see shownLines). */
  const shown = $derived.by(() =>
    sheet ? shownLines(pages, { page, carry: carryLine }, ahead) : [],
  );
  const firstBar = $derived(
    sheet && pages[page]
      ? sheet.map.measures.findIndex((m) => m.line >= pages[page]!.first) + 1
      : 0,
  );

  // ---- playback

  const timeline = $derived(song ? scoreTimeline(song) : null);
  const sequence = $derived(song ? buildSequence(song) : null);
  /**
   * The bar heard, numbered as the sheet and the song file write it (not counting repeats):
   * "Bar 17 / 58", and the pass ("· 2/3") when its part repeats.
   */
  const barCounter = $derived.by(() => {
    const at = sequence && writtenBarOf(sequence, heardMeasure);
    if (!sequence || !at) return { bar: `Bar ${heardMeasure + 1}`, pass: '' };
    return {
      bar: `Bar ${at.bar} / ${sequence.written.length}`,
      // the space first: in the span, so a formatter can't drop it
      pass: at.passes > 1 ? ` · ${at.pass}/${at.passes}` : '',
    };
  });
  /** The page's first bar as the sheet numbers it (unrolled: its written bar and pass). */
  const firstBarText = $derived(
    view === 'unrolled' && sequence && firstBar > 0
      ? barText(sequence, firstBar - 1)
      : String(firstBar),
  );
  const status = $derived(playback.snapshot.status);
  const playing = $derived(status === 'playing' || status === 'starting');
  const rate = $derived(playback.snapshot.rate);
  /** The played measure being heard (playing), or where Play carries on (paused) or starts. */
  let heardMeasure = $state(0);
  /** The played tick heard (playing), else where Play starts; and the frame it is for. */
  let heardTick = $state(0);
  let heardAt = $state(0);
  /** In a count-in: the beats left (4, 3, 2, 1). */
  let countdown = $state<number | null>(null);
  const loop = $derived(playback.snapshot.loop);
  const countIn = $derived(playback.snapshot.countIn);
  /** Where a Shift+click loops from: the bar clicked last (a played measure). */
  let anchor = $state<number | null>(null);

  $effect(() => playback.prefetch());

  // The active recording (with its sync), when the song has one.
  let loaded = $state.raw<LoadedRecording | null>(null);
  const activeId = $derived(project?.activeRecordingId ?? null);
  $effect(() => {
    const p = untrack(() => project);
    const arrangement = song;
    loaded = null;
    if (!p || !arrangement || !activeId) return;
    let current = true;
    library
      .recordings()
      .then((store) => loadRecording(store, p, arrangement))
      .then(
        (result) => {
          if (current) loaded = result;
        },
        (e: unknown) => (failure = `The recording could not be loaded: ${(e as Error).message}`),
      );
    return () => (current = false);
  });
  const withRecording = $derived(project?.practice.source === 'recording' && !!loaded?.playback);

  /** The song's recordings (Phase 6D: e.g. the original and a drumless version). */
  let tracks = $state.raw<Recording[]>([]);
  $effect(() => {
    const p = project;
    if (!p) return;
    void p.recordingIds;
    library.recordingsOf(p).then(
      (list) => (tracks = list),
      () => (tracks = []),
    );
  });
  /** Another track picked while playing: the bar to carry on from once it is loaded. */
  let resumeBar: number | null = null;

  /** Play another track; playing, it carries on from the bar heard. */
  function switchTrack(recordingId: string) {
    if (!project || recordingId === project.activeRecordingId) return;
    resumeBar = playing && project.practice.source === 'recording' ? heardMeasure : null;
    saving = saving
      .then(async () => {
        if (!project) return;
        project = await library.setActiveRecording(project, recordingId);
      })
      .catch((e: unknown) => {
        resumeBar = null;
        failure = `The track could not be changed: ${(e as Error).message}`;
      });
  }

  $effect(() => {
    if (!timeline) return;
    const recording = withRecording ? (loaded?.playback ?? null) : null;
    // Switching the source keeps the start bar.
    untrack(() => {
      playback.controller.load(timeline, recording, { keepStart: true });
      // Another track loaded after a switch while playing: on from the same bar.
      if (resumeBar !== null && recording) {
        playback.controller.seekMeasure(resumeBar);
        resumeBar = null;
        void playback.controller.play({ carryOn: true });
      }
    });
    return () => playback.controller.stop();
  });

  // Mute settings are saved with the song, like the view.
  $effect(() => {
    if (!project) return;
    playback.controller.setMix({
      click: project.practice.metronome,
      drums: project.practice.drums,
    });
  });
  // Speed and volumes: the saved ones when the song opens; after that the controls set them
  // directly (re-applying each save could undo a newer change with an older one).
  const projectId = $derived(project?.id);
  $effect(() => {
    if (!projectId) return;
    untrack(() => {
      if (!project) return;
      playback.controller.setVolumes(project.practice.mixer);
      playback.controller.setRate(project.practice.playbackRate);
    });
  });
  // The count-in and loop, likewise: when the song (its bars) opens.
  $effect(() => {
    const seq = sequence;
    if (!projectId || !timeline || !seq) return;
    untrack(() => {
      if (!project) return;
      const saved = project.practice;
      playback.controller.setCountIn(saved.countIn);
      playback.controller.setTrainer(saved.trainer?.enabled ? saved.trainer : null);
      // A loop whose ends no longer resolve (the score changed) is dropped (DATA_FORMAT §4).
      const range = resolveRange(seq, saved.loop.range);
      playback.controller.setLoop(
        range && { ...range, enabled: saved.loop.enabled, gapSec: saved.loop.gapSec },
      );
      anchor = null;
    });
  });

  $effect(() => {
    if (!timeline) return;
    const { startTick, resumeTick } = playback.snapshot;
    const startMeasure = Math.floor((resumeTick ?? startTick) / timeline.measureTicks);
    if (!playing) {
      heardMeasure = startMeasure;
      heardTick = startMeasure * timeline.measureTicks;
      countdown = null;
      carryLine = null;
      return;
    }
    // From the window showing the score: on the second screen, its own frames, which go on
    // while this page is hidden (frames.ts).
    return followFrames(screenWindow ?? window, window, (now) => {
      const position = playback.controller.positionAt(now);
      if (position) {
        heardMeasure = position.measure;
        heardTick = position.tick;
        heardAt = now;
      }
      countdown = position?.countIn ?? null;
    });
  });

  /** The measure on this sheet that sounds as played measure `played`. */
  function shownMeasure(played: number): number {
    if (view === 'unrolled' || !sequence) return played;
    return sequence.played[played]?.written ?? 0;
  }

  const current = $derived(sheet ? sheet.map.measures[shownMeasure(heardMeasure)] : undefined);
  const follow = $derived(sheet ? new FollowIndex(sheet.map) : null);
  /** Ticks into the bar being heard. */
  const tickInBar = $derived(
    timeline ? Math.max(0, heardTick - heardMeasure * timeline.measureTicks) : 0,
  );
  /** Note highlighting needs an exact note map; otherwise the whole bar is highlighted. */
  const highlight: HighlightMode = $derived.by(() => {
    const mode = project?.practice.highlightMode ?? 'measure';
    return mode === 'note' && !sheet?.map.exact ? 'measure' : mode;
  });
  const cursor = $derived(
    playing && follow && current ? follow.cursor(current.measure, tickInBar) : null,
  );
  const beatBand = $derived.by(() => {
    if (highlight !== 'beat' || !follow || !current || !timeline) return null;
    const from = Math.floor(tickInBar / timeline.beatTicks) * timeline.beatTicks;
    return follow.beat(current.measure, from, from + timeline.beatTicks);
  });
  const noteOnset = $derived(
    highlight === 'note' && playing && follow && current
      ? follow.onset(current.measure, tickInBar)
      : null,
  );

  /** The line a played measure is drawn on. */
  const lineOf = (played: number) => sheet?.map.measures[shownMeasure(played)]?.line ?? 0;
  /** Turn early by this much (PLAN Phase 3): at most a bar, so the next bar is the one due. */
  const anticipationTicks = $derived(
    timeline
      ? Math.min(
          timeline.measureTicks,
          (project?.practice.anticipationBeats ?? 1) * timeline.beatTicks,
        )
      : 0,
  );
  /**
   * The line of the next played bar once it is due within the anticipation, else null (on
   * the last beat only, when it would take the place of the line being played: dueLine).
   */
  const dueLine = $derived.by(() => {
    if (!playing || !timeline || countdown) return null;
    const next = nextPlayed(heardMeasure, timeline.played.length, loop);
    if (next === null) return null;
    const left = (heardMeasure + 1) * timeline.measureTicks - heardTick;
    if (left > anticipationTicks) return null;
    const line = current?.line ?? lineOf(heardMeasure);
    return dueLineOf(pages, line, lineOf(next), left, anticipationTicks, timeline.beatTicks);
  });

  // Follow the music (PLAN Phase 3): turn the page before the next bar is due, and keep the
  // bar being heard on screen. Only when the bar or the bar due changes: turning pages by hand
  // while playing is left alone.
  $effect(() => {
    if (!playing || !current || !project?.practice.autoPageTurn) return;
    const line = current.line;
    const due = dueLine;
    untrack(() => {
      const next = followPage(pages, { page, carry: carryLine }, line, due);
      if (next.page !== page && pages[next.page]) anchorLine = pages[next.page]!.first;
      carryLine = next.carry;
    });
  });

  /**
   * The half-page turn (PLAN Phase 4): the page the music goes to after the one shown, whose
   * first lines take the top half once the bottom half is being played.
   */
  const ahead = $derived.by(() => {
    if (project?.practice.pageTurn !== 'half' || !project.practice.autoPageTurn) return null;
    if (!playing || countdown || !current || !timeline || !pages[page]) return null;
    const onPage: number[] = [];
    for (let l = pages[page]!.first; l <= pages[page]!.last; l++) onPage.push(l);
    const bar = nextOffscreen(heardMeasure, timeline.played.length, loop, lineOf, onPage);
    if (bar === null) return null;
    const to = lineOf(bar);
    return { page: pageOfLine(pages, to), line: current.line, to };
  });

  /** An empty place's height: the line that has it on the carried line's page. */
  function emptyHeight(slot: number): number {
    if (rowHeight !== null) return rowHeight;
    const own = pages[pageOfLine(pages, carryLine ?? 0)];
    const line = sheet?.lines[(own?.first ?? 0) + slot];
    return line && width > 0 ? displayHeights([line], width)[0]! : 0;
  }

  // ---- Stage Mode

  let root = $state<HTMLElement | null>(null);
  const awake = new ScreenAwake();
  /** Stage went full screen (it may not be allowed to, in a frame): leaving full screen leaves Stage. */
  let fullScreen = false;

  function enterStage() {
    if (stage) return;
    stage = true;
    awake.start();
    root?.requestFullscreen?.().then(
      () => (fullScreen = true),
      () => (fullScreen = false),
    );
  }

  function exitStage() {
    if (!stage) return;
    stage = false;
    awake.stop();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    fullScreen = false;
  }

  // Esc in full screen is the browser's: it leaves full screen, and so Stage.
  $effect(() => {
    const onChange = () => {
      if (!document.fullscreenElement && fullScreen) exitStage();
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      awake.stop();
    };
  });

  // ---- Second screen (PLAN Phase 6, dual screen): Stage's score in a window of its own, to
  // drag to the TV; the controls stay here. Drawn from this page (one engine, one clock): the
  // window is a blank one this page puts the score in.

  /** The second screen's window is full screen (its button is then hidden). */
  let screenFull = $state(false);
  let screenProblem = $state<string | null>(null);

  function openScreen() {
    if (screenWindow && !screenWindow.closed) {
      screenWindow.focus();
      return;
    }
    exitStage();
    screenProblem = null;
    // The same name: a window left open (this page reloaded) is used again.
    const win = window.open('', 'groove-mate-screen', 'popup,width=1280,height=720');
    if (!win) {
      screenProblem =
        'The browser blocked the second window. Allow pop-ups for Groove Mate, then try again.';
      return;
    }
    const doc = win.document;
    // This page's styles, so the score looks the same there: their rules copied (a link
    // would be fetched again, and the blank window may not load it).
    const style = doc.createElement('style');
    style.textContent = [...document.styleSheets]
      .flatMap((sheet) => {
        try {
          return [...sheet.cssRules].map((rule) => rule.cssText);
        } catch {
          return []; // another site's sheet: not readable, not ours
        }
      })
      .join('\n');
    doc.head.replaceChildren(style);
    doc.body.replaceChildren();
    doc.body.style.margin = '0';
    doc.body.style.background = '#000';
    win.addEventListener('pagehide', () => {
      if (screenWindow === win) closeScreen();
    });
    win.document.addEventListener('fullscreenchange', () => {
      screenFull = !!win.document.fullscreenElement;
    });
    screenFull = false;
    screenWindow = win;
    awake.start();
  }

  function closeScreen() {
    const win = screenWindow;
    screenWindow = null;
    screenFull = false;
    awake.stop();
    if (win && !win.closed) win.close();
  }

  // A window closed from its own title bar may not say so: look now and then.
  $effect(() => {
    const win = screenWindow;
    if (!win) return;
    const timer = setInterval(() => {
      if (win.closed && screenWindow === win) closeScreen();
    }, 500);
    return () => clearInterval(timer);
  });
  // Leaving the song (or this page) closes it.
  $effect(() => {
    const onLeave = () => untrack(() => closeScreen());
    addEventListener('pagehide', onLeave);
    return () => {
      removeEventListener('pagehide', onLeave);
      onLeave();
    };
  });
  $effect(() => {
    if (screenWindow && project) {
      screenWindow.document.title = windowTitle(project.title, levelText(project), 'Score');
    }
  });

  /** Put the element in the second screen's window, sized and keyed from there. */
  function onScreen(node: HTMLElement, win: Window) {
    win.document.body.appendChild(node);
    // Measured from there (a resize there is not seen from this page).
    const measure = () => {
      const pageEl = node.querySelector<HTMLElement>('.page');
      if (pageEl) {
        width = pageEl.clientWidth;
        height = pageEl.clientHeight;
      }
    };
    // The keys work there too; F makes that window full screen.
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'f' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        screenFullScreen();
        return;
      }
      onkeydown(event);
    };
    win.addEventListener('resize', measure);
    win.addEventListener('keydown', onKey);
    measure();
    win.requestAnimationFrame(measure);
    return {
      destroy() {
        win.removeEventListener('resize', measure);
        win.removeEventListener('keydown', onKey);
        node.remove();
      },
    };
  }

  function screenFullScreen() {
    void screenWindow?.document.documentElement.requestFullscreen?.().catch(() => {});
  }

  /**
   * A click handled on the element itself: Svelte's onclick listens at this page's root, which
   * a click in the second window never reaches.
   */
  function press(node: HTMLElement, fn: () => void) {
    node.addEventListener('click', fn);
    return { destroy: () => node.removeEventListener('click', fn) };
  }

  /** ♩ = BPM as heard: the recording's tempo (or the score's), at the speed set. */
  const tempoText = $derived.by(() => {
    if (!song) return '';
    const bpm = (withRecording && loaded?.sync?.originalBpm) || song.tempo;
    const note = isCompoundMeter(song.numBeats, song.noteValue) ? '♩.' : '♩';
    const heard = Math.round(bpm * rate);
    return rate === 1 ? `${note} = ${heard}` : `${note} = ${heard} (${Math.round(rate * 100)}%)`;
  });

  /** The part being played, and which time through when it repeats: "Chorus 2/3". */
  const partText = $derived.by(() => {
    const at = sequence?.played[heardMeasure];
    const part = at && song?.parts[at.partIndex];
    if (!at || !part) return '';
    const name = part.label || `Part ${at.partIndex + 1}`;
    return part.repeat > 1 ? `${name} ${at.pass + 1}/${part.repeat}` : name;
  });

  /** The beats of the bar, and the one being played (null when not playing). */
  const beats = $derived(
    timeline ? Math.max(1, Math.round(timeline.measureTicks / timeline.beatTicks)) : 4,
  );
  const beatNow = $derived(
    playing && !countdown && timeline ? Math.floor(tickInBar / timeline.beatTicks) : null,
  );

  /** "Next page: bar N": the first bar to be played that is on none of the lines shown. */
  const nextPageBar = $derived(
    timeline && sheet
      ? nextOffscreen(heardMeasure, timeline.played.length, loop, lineOf, shown)
      : null,
  );

  // Telemetry for the e2e tests (`grooveMateFollowLog`, set by a test): what each frame shows.
  $effect(() => {
    const log = (globalThis as { grooveMateFollowLog?: unknown[] }).grooveMateFollowLog;
    if (!log || !playing || !timeline) return;
    log.push({
      at: heardAt,
      tick: heardTick,
      measure: heardMeasure,
      countdown,
      line: current?.line ?? null,
      lines: shown,
      cursor,
    });
  });

  /** The bars of the loop on this sheet (a written bar once, whichever passes it holds). */
  const loopShown = $derived.by(() => {
    if (!loop || !sheet) return [];
    const bars: number[] = [];
    for (let p = loop.from; p <= loop.to; p++) bars.push(shownMeasure(p));
    return sheet.map.measures.filter((m) => bars.includes(m.measure));
  });

  /**
   * Start (or restart) from the bar clicked on the sheet; with Shift, loop from the bar clicked
   * before to this one. In the written view a repeated bar is the pass playing (PLAN Phase 3).
   */
  function onSheetClick(event: MouseEvent, lineIndex: number) {
    if (!sheet || !timeline || !sequence) return;
    const svg = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const line = sheet.lines[lineIndex];
    if (!line || svg.width === 0) return;
    const x = ((event.clientX - svg.left) * line.width) / svg.width;
    const hit = sheet.map.measures.find((m) =>
      m.segments.some((s) => s.line === lineIndex && x >= s.x && x < s.x + s.w),
    );
    if (!hit) return;
    const played = pickPlayed(sequence, view, hit.measure, playing ? heardMeasure : null, loop);
    if (event.shiftKey) {
      void setLoop({ from: anchor ?? heardMeasure, to: played, enabled: true });
      return;
    }
    goToBar(played);
  }

  /**
   * Save a change to the song's practice settings. Saves run one after another, each from the
   * song as the last one left it: two quick changes (a key, then a slider) both stay.
   */
  let saving: Promise<void> = Promise.resolve();
  function updatePractice(change: (practice: PracticeSettings) => Partial<PracticeSettings>) {
    saving = saving
      .then(async () => {
        if (!project) return;
        const practice = { ...project.practice, ...change(project.practice) };
        project = await library.save({ ...project, practice }, false);
      })
      .catch((e: unknown) => {
        failure = `The setting could not be saved: ${(e as Error).message}`;
      });
    return saving;
  }

  /**
   * Practice history (PLAN Phase 6): this visit, as one session, if the song was played long
   * enough. Saved on Pause or Stop, every 30 s while open, when the tab is hidden, and on leaving.
   */
  let tracker: SessionTracker | null = null;
  function saveSession() {
    const session = tracker?.session(Date.now());
    if (session) void library.saveSession(session).catch(() => {}); // never worth a message
  }
  $effect(() => {
    const songId = projectId;
    if (!songId) return;
    tracker = new SessionTracker(newId(), songId, Date.now());
    const timer = setInterval(saveSession, 30_000);
    const onHide = () => {
      if (document.visibilityState === 'hidden') saveSession();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
      saveSession();
      tracker = null;
    };
  });
  $effect(() => {
    const { status, rate, recording, slowDownUnavailable } = playback.snapshot;
    const now = status === 'playing';
    untrack(() => {
      if (!tracker) return;
      const was = tracker.playing;
      // Faster than the recording plays, it is silent: the drums are what is heard (unless
      // it can't change speed: then all plays at 100%, the recording too).
      const heard = recording && (rate <= RECORDING_MAX_RATE || slowDownUnavailable);
      tracker.update({ playing: now, rate, recording: heard }, Date.now());
      if (was && !now) saveSession();
    });
  });

  /** For Recently played (PLAN §3): the first Play of a visit stamps the song. */
  let markedPlayed: string | null = null;
  $effect(() => {
    if (!playing || !project || markedPlayed === project.id) return;
    markedPlayed = project.id;
    saving = saving
      .then(async () => {
        if (!project) return;
        project = await library.save({ ...project, lastPlayedAt: Date.now() }, false);
      })
      .catch(() => {}); // only the library's order: never worth stopping the practice for
  });

  function setMix(patch: { metronome?: boolean; drums?: boolean; source?: 'recording' | 'score' }) {
    return updatePractice(() => patch);
  }

  /**
   * The speeds offered (PLAN Phase 3): presets, and 1% steps between 50% and 150%. Above
   * 100% a recording is silent: the drums and click play (RECORDING_MAX_RATE).
   */
  const SPEEDS = [0.5, 0.6, 0.75, 0.9, 1, 1.25, 1.5];
  const SPEED_MIN = 0.5;
  const SPEED_MAX = 1.5;
  /** The recording silent for the speed: drums and click only. */
  const drumsOnly = $derived(
    rate > RECORDING_MAX_RATE &&
      playback.snapshot.recording &&
      !playback.snapshot.slowDownUnavailable,
  );

  /**
   * 1% faster. A held key stops at 100%: past it a recording goes silent (drums and click
   * only), so going on takes a fresh press (or the Faster button, or a preset).
   */
  function faster(held = false) {
    if (held && rate === 1) return;
    void setSpeed(rate + 0.01);
  }

  function setSpeed(next: number) {
    const value = Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, next)) * 100) / 100;
    playback.controller.setRate(value);
    return updatePractice(() => ({ playbackRate: value }));
  }

  /** Set the loop (played measures), and save it by part, pass and measure. */
  function setLoop(next: Partial<LoopSettings> | null) {
    if (!project) return;
    const gapSec = next?.gapSec ?? loop?.gapSec ?? project.practice.loop.gapSec;
    playback.controller.setLoop(
      next && {
        from: next.from ?? loop?.from ?? heardMeasure,
        to: next.to ?? loop?.to ?? heardMeasure,
        enabled: next.enabled ?? loop?.enabled ?? true,
        gapSec,
      },
    );
    const applied = playback.controller.snapshot.loop;
    const seq = sequence;
    return updatePractice((p) => ({
      loop: {
        enabled: applied?.enabled ?? false,
        range: applied && seq ? rangeOf(seq, applied.from, applied.to) : null,
        gapSec: applied?.gapSec ?? p.loop.gapSec,
      },
    }));
  }

  /** The gap between passes; with no loop yet, only saved for the next one. */
  function setGap(gapSec: number) {
    if (loop) return setLoop({ gapSec });
    return updatePractice((p) => ({ loop: { ...p.loop, gapSec } }));
  }

  /** L: the loop on or off; with none yet, loop the bar heard. */
  function toggleLoop() {
    return setLoop(loop ? { enabled: !loop.enabled } : { from: heardMeasure, to: heardMeasure });
  }

  function setCountIn(patch: { bars?: 0 | 1 | 2; eachLoop?: boolean }) {
    playback.controller.setCountIn(patch);
    const applied = playback.controller.snapshot.countIn;
    return updatePractice((p) => ({ countIn: { ...p.countIn, ...applied } }));
  }

  const GAPS = [0, 0.5, 1, 2, 3, 4];

  /** The speed trainer (PLAN Phase 6): its settings as saved, or the defaults. */
  const trainer = $derived(project?.practice.trainer ?? { enabled: false, ...defaultTrainer() });
  const TRAINER_SPEEDS = [
    0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4,
    1.5,
  ];
  const TRAINER_STEPS = [0.01, 0.02, 0.05, 0.1];
  const TRAINER_PASSES = [1, 2, 3, 4, 5, 6, 8, 10];

  /** From the settings as the last save left them: quick changes in a row all stay. */
  function setTrainer(patch: Partial<NonNullable<PracticeSettings['trainer']>>) {
    return updatePractice((p) => {
      const { enabled, ...rest } = { enabled: false, ...defaultTrainer(), ...p.trainer, ...patch };
      const next = { enabled, ...cleanTrainer(rest) };
      playback.controller.setTrainer(next.enabled ? next : null);
      return { trainer: next };
    });
  }
  const percent = (rate: number) => `${Math.round(rate * 100)}%`;

  /** Turn early by 1 or 2 beats, or a bar (more would turn before the bar ahead is played). */
  const turnEarlyOptions = $derived.by((): [number, string][] => {
    const perBar = timeline
      ? Math.max(1, Math.round(timeline.measureTicks / timeline.beatTicks))
      : 4;
    const options: [number, string][] = [[1, '1 beat']];
    if (perBar > 2) options.push([2, '2 beats']);
    options.push([perBar, '1 bar']);
    const saved = project?.practice.anticipationBeats;
    if (saved !== undefined && !options.some(([b]) => b === saved)) {
      options.push([saved, `${saved} beats`]);
    }
    return options;
  });

  /** A volume slider moved: heard at once, saved when it is let go. */
  function previewVolume(bus: 'song' | 'drums' | 'click', percent: number) {
    playback.controller.setVolumes({ [bus]: percent / 100 });
  }

  function saveVolume(bus: 'song' | 'drums' | 'click', percent: number) {
    return updatePractice((p) => ({ mixer: { ...p.mixer, [bus]: percent / 100 } }));
  }

  function goTo(index: number) {
    const target = pages[Math.max(0, Math.min(pages.length - 1, index))];
    if (target) anchorLine = target.first;
    carryLine = null;
  }

  /** Show the page of a played bar. */
  function showBar(played: number) {
    goTo(pageOfLine(pages, lineOf(played)));
  }

  /**
   * Play from a played bar (a click, ←/→). A bar outside an enabled loop turns the loop off.
   * Stopped, it is where Play starts, and its page is shown.
   */
  function goToBar(played: number) {
    anchor = played;
    if (loop?.enabled && (played < loop.from || played > loop.to)) {
      void setLoop({ ...loop, enabled: false });
    }
    playback.controller.seekMeasure(played);
    if (!playing) showBar(played);
  }

  /** ←/→: the bar before or after the one heard (or where Play starts). */
  function stepBar(by: number) {
    if (!timeline) return;
    goToBar(Math.max(0, Math.min(timeline.played.length - 1, heardMeasure + by)));
  }

  /** Home: back to the start of the song, or of the loop when looping. */
  function restart() {
    const start = loop?.enabled ? loop.from : 0;
    playback.controller.seekMeasure(start);
    if (!playing) showBar(start);
  }

  function setFollow(
    patch: Partial<
      Pick<PracticeSettings, 'highlightMode' | 'autoPageTurn' | 'anticipationBeats' | 'pageTurn'>
    >,
  ) {
    return updatePractice(() => patch);
  }

  function setView(next: SheetView) {
    if (!project || next === view) return;
    anchorLine = 0;
    return updatePractice(() => ({ viewMode: next }));
  }

  function onkeydown(event: KeyboardEvent) {
    const target = event.target;
    // Keys go to text fields; checkboxes, buttons and dropdowns are not typed into.
    const typing =
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        !['checkbox', 'radio', 'button'].includes(target.type));
    if (typing || event.metaKey || event.ctrlKey) return;
    // Space on a focused button or checkbox would also press it (mute the click mid-song):
    // it plays or stops instead, handled once, here.
    if (
      event.key === ' ' &&
      (target instanceof HTMLButtonElement || target instanceof HTMLInputElement)
    ) {
      target.blur();
    }
    if (!project) return;
    if (event.key === 'Escape') {
      if (stage) exitStage();
      return;
    }
    const keys: Record<string, () => void> = {
      // §8: ←/→ by bar, ↑/↓ (and PageUp/PageDown) by page, Home restarts.
      ArrowRight: () => stepBar(1),
      ArrowLeft: () => stepBar(-1),
      ArrowDown: () => goTo(page + 1),
      PageDown: () => goTo(page + 1),
      ArrowUp: () => goTo(page - 1),
      PageUp: () => goTo(page - 1),
      Home: () => restart(),
      End: () => goTo(pages.length - 1),
      f: () => (dual ? screenWindow?.focus() : stage ? exitStage() : enterStage()),
      ' ': () => playback.toggle(),
      // Speed in 1% steps: + (also = and numpad +), - (also numpad -).
      '+': () => faster(event.repeat),
      '=': () => faster(event.repeat),
      '-': () => void setSpeed(rate - 0.01),
      d: () => void updatePractice((p) => ({ drums: !p.drums })),
      m: () => void updatePractice((p) => ({ metronome: !p.metronome })),
      l: () => void toggleLoop(),
    };
    if (event.altKey && event.key !== ' ') return;
    const action = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (action) {
      event.preventDefault();
      // A dropdown keeps focus after a pick with the mouse; its own use of the key (Space
      // opens it, arrows and letters change it) would get in the way: the key is ours.
      if (target instanceof HTMLSelectElement) target.blur();
      action();
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="score-view" class:stage bind:this={root}>
  {#if stage && project}
    <!-- Stage Mode: what a player at the kit needs, and nothing to edit (PLAN §3). -->
    {@render stageBar(false)}
  {:else}
    <header>
      <a class="back" href="#/">← My Songs</a>
      {#if project}
        <h1>{project.title}</h1>
        {#if project.group}
          <span class="level-badge" data-testid="level">Level {project.group.level}</span>
        {/if}
        <span class="info">{songInfo(project)}</span>
        <div class="view" role="radiogroup" aria-label="View">
          <button role="radio" aria-checked={view === 'written'} onclick={() => setView('written')}>
            Written
          </button>
          <button
            role="radio"
            aria-checked={view === 'unrolled'}
            onclick={() => setView('unrolled')}
          >
            Unrolled
          </button>
        </div>
        <div class="transport" role="group" aria-label="Playback">
          <button
            class="play"
            onclick={() => playback.toggle()}
            disabled={!timeline || status === 'empty'}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? '❚❚' : '▶'}
          </button>
          <button
            class="stop"
            onclick={() => playback.stop()}
            disabled={!playing && status !== 'paused'}
            aria-label="Stop"
          >
            ■
          </button>
          <span class="position" data-testid="bar-indicator">
            {#if countdown}
              Count-in {countdown}
            {:else}
              {@render counter()}
            {/if}
          </span>
          <span class="speed" role="group" aria-label="Speed">
            <button
              onclick={() => setSpeed(rate - 0.01)}
              disabled={rate <= SPEED_MIN}
              aria-label="Slower"
            >
              −
            </button>
            <select
              aria-label="Speed"
              value={rate}
              onchange={(e) => setSpeed(Number(e.currentTarget.value))}
            >
              {#if !SPEEDS.includes(rate)}<option value={rate}>
                  {Math.round(rate * 100)}%
                </option>{/if}
              {#each SPEEDS as speed (speed)}
                <option value={speed}>{Math.round(speed * 100)}%</option>
              {/each}
            </select>
            <button onclick={() => faster()} disabled={rate >= SPEED_MAX} aria-label="Faster">
              +
            </button>
          </span>
          <label>
            <input
              type="checkbox"
              checked={project.practice.metronome}
              onchange={(e) => setMix({ metronome: e.currentTarget.checked })}
            />
            Click
          </label>
          <label>
            <input
              type="checkbox"
              checked={project.practice.drums}
              onchange={(e) => setMix({ drums: e.currentTarget.checked })}
            />
            Drums
          </label>
          {#if loaded?.playback}
            <!-- Above 100% silent: shown struck through, so the toolbar's width never changes. -->
            <label
              class:silenced={drumsOnly}
              data-testid="recording-toggle"
              title={drumsOnly
                ? 'Above 100% the recording is silent: the drums and click play'
                : undefined}
            >
              <input
                type="checkbox"
                checked={project.practice.source === 'recording'}
                onchange={(e) =>
                  setMix({ source: e.currentTarget.checked ? 'recording' : 'score' })}
              />
              Recording
            </label>
            {#if tracks.length > 1}
              <select
                class="track"
                aria-label="Track"
                title="Which recording plays"
                value={project.activeRecordingId}
                onchange={(e) => switchTrack(e.currentTarget.value)}
              >
                {#each tracks as track (track.id)}
                  <option value={track.id}>{track.name}</option>
                {/each}
              </select>
            {/if}
          {/if}
          <details class="mix">
            <summary>Mix</summary>
            <div class="mix-panel">
              {#each [['song', 'Song'], ['drums', 'Drums'], ['click', 'Click']] as const as [bus, name] (bus)}
                {#if bus !== 'song' || withRecording}
                  {@const percent = Math.round(project.practice.mixer[bus] * 100)}
                  <label>
                    <span>{name}</span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={percent}
                      aria-label={`${name} volume`}
                      oninput={(e) => previewVolume(bus, Number(e.currentTarget.value))}
                      onchange={(e) => saveVolume(bus, Number(e.currentTarget.value))}
                    />
                    <output>{percent}%</output>
                  </label>
                {/if}
              {/each}
            </div>
          </details>
          <button
            class="loop-toggle"
            aria-pressed={!!loop?.enabled}
            onclick={() => toggleLoop()}
            title="Loop (L). Shift+click a bar to loop from the bar clicked before."
          >
            Loop{#if loop}&nbsp;{sequence
                ? barRangeText(sequence, loop.from, loop.to)
                : `${loop.from + 1}–${loop.to + 1}`}{/if}
          </button>
          <details class="mix">
            <summary>Loop options</summary>
            <div class="options-panel">
              {#each [['from', 'From bar'], ['to', 'To bar']] as const as [end, name] (end)}
                <label>
                  <span>{name}</span>
                  <input
                    type="number"
                    min="1"
                    max={timeline?.played.length ?? 1}
                    value={(loop ? loop[end] : heardMeasure) + 1}
                    aria-label={`Loop ${name.toLowerCase()}`}
                    onchange={(e) => setLoop({ [end]: Number(e.currentTarget.value) - 1 })}
                  />
                </label>
              {/each}
              {#if sequence}
                {@const from = loop ? loop.from : heardMeasure}
                {@const to = loop ? loop.to : heardMeasure}
                {@const played = from === to ? `${from + 1}` : `${from + 1}–${to + 1}`}
                {@const written = barRangeText(sequence, from, to)}
                {#if written !== played}
                  <p class="loop-bars" data-testid="loop-bars-hint">
                    Counted with repeats: {from === to ? `${played} is bar` : `${played} are bars`}
                    {written} of the sheet.
                  </p>
                {/if}
              {/if}
              <label>
                <span>Gap</span>
                <select
                  aria-label="Gap between passes"
                  value={loop?.gapSec ?? project.practice.loop.gapSec}
                  onchange={(e) => setGap(Number(e.currentTarget.value))}
                >
                  {#each GAPS as gap (gap)}
                    <option value={gap}>{gap === 0 ? 'None' : `${gap} s`}</option>
                  {/each}
                </select>
              </label>
              <label>
                <span>Count-in</span>
                <select
                  aria-label="Count-in"
                  value={countIn.bars}
                  onchange={(e) => setCountIn({ bars: Number(e.currentTarget.value) as 0 | 1 | 2 })}
                >
                  <option value={0}>Off</option>
                  <option value={1}>1 bar</option>
                  <option value={2}>2 bars</option>
                </select>
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  checked={countIn.eachLoop}
                  disabled={countIn.bars === 0}
                  onchange={(e) => setCountIn({ eachLoop: e.currentTarget.checked })}
                />
                Count in before each pass
              </label>
            </div>
          </details>
          <details class="mix">
            <summary>
              Trainer{#if trainer.enabled}&nbsp;on{/if}
            </summary>
            <div class="options-panel">
              <label class="check">
                <input
                  type="checkbox"
                  checked={trainer.enabled}
                  onchange={(e) => setTrainer({ enabled: e.currentTarget.checked })}
                />
                Speed trainer
              </label>
              <p class="hint">
                Each Play of the loop starts at {percent(trainer.startRate)} and goes up {percent(
                  trainer.step,
                )} every {trainer.everyPasses === 1 ? 'pass' : `${trainer.everyPasses} passes`}, up
                to {percent(
                  trainer.targetRate,
                )}.{#if trainer.targetRate > RECORDING_MAX_RATE && withRecording}
                  Above 100% the recording is silent: drums and click only.{/if}{#if !loop?.enabled}
                  It works when Loop is on.{/if}
              </p>
              {#each [['startRate', 'From', TRAINER_SPEEDS], ['targetRate', 'Up to', TRAINER_SPEEDS], ['step', 'Step', TRAINER_STEPS]] as const as [key, name, choices] (key)}
                <label>
                  <span>{name}</span>
                  <select
                    aria-label={`Trainer ${name.toLowerCase()}`}
                    value={trainer[key]}
                    onchange={(e) => setTrainer({ [key]: Number(e.currentTarget.value) })}
                  >
                    {#each choices as choice (choice)}
                      <option value={choice}>{key === 'step' ? '+' : ''}{percent(choice)}</option>
                    {/each}
                  </select>
                </label>
              {/each}
              <label>
                <span>Every</span>
                <select
                  aria-label="Trainer every"
                  value={trainer.everyPasses}
                  onchange={(e) => setTrainer({ everyPasses: Number(e.currentTarget.value) })}
                >
                  {#each TRAINER_PASSES as n (n)}
                    <option value={n}>{n === 1 ? '1 pass' : `${n} passes`}</option>
                  {/each}
                </select>
              </label>
            </div>
          </details>
          <details class="mix">
            <summary>Follow</summary>
            <div class="options-panel">
              <label>
                <span>Highlight</span>
                <select
                  aria-label="Highlight"
                  value={project.practice.highlightMode}
                  onchange={(e) =>
                    setFollow({ highlightMode: e.currentTarget.value as HighlightMode })}
                >
                  <option value="measure">Bar</option>
                  <option value="beat">Beat</option>
                  <option value="note">Note</option>
                </select>
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  checked={project.practice.autoPageTurn}
                  onchange={(e) => setFollow({ autoPageTurn: e.currentTarget.checked })}
                />
                Turn pages
              </label>
              <label>
                <span>Turn early</span>
                <select
                  aria-label="Turn the page early"
                  value={project.practice.anticipationBeats}
                  disabled={!project.practice.autoPageTurn}
                  onchange={(e) => setFollow({ anticipationBeats: Number(e.currentTarget.value) })}
                >
                  {#each turnEarlyOptions as [early, name] (early)}
                    <option value={early}>{name}</option>
                  {/each}
                </select>
              </label>
              <label>
                <span>Turn</span>
                <select
                  aria-label="How the page turns"
                  value={project.practice.pageTurn}
                  disabled={!project.practice.autoPageTurn}
                  onchange={(e) =>
                    setFollow({ pageTurn: e.currentTarget.value as 'whole' | 'half' })}
                >
                  <option value="whole">Whole page</option>
                  <option value="half">Half page</option>
                </select>
              </label>
            </div>
          </details>
          <a class="setup-link" href={setupHref(project.id)}>Setup</a>
          <button
            class="stage-button"
            onclick={() => enterStage()}
            disabled={dual}
            title="Full screen for playing (F)"
          >
            Stage
          </button>
          <button
            class="screen-button"
            aria-pressed={dual}
            onclick={() => (dual ? closeScreen() : openScreen())}
            title="The score in a window of its own, for a TV or a second screen; the controls stay here"
          >
            Second screen
          </button>
        </div>
        <nav class="pager" aria-label="Pages">
          <button onclick={() => goTo(page - 1)} disabled={page <= 0} aria-label="Previous page">
            ‹
          </button>
          <span data-testid="page-indicator">
            Page {pages.length ? page + 1 : 0} / {pages.length}
          </span>
          <button
            onclick={() => goTo(page + 1)}
            disabled={page >= pages.length - 1}
            aria-label="Next page"
          >
            ›
          </button>
          <!-- Always there (hidden until the pages are known), so the pages can't change the
             header's height: that would change the page's height, and so the pages, again. -->
          <span class="bar muted" class:pending={firstBar === 0}>from bar {firstBarText}</span>
        </nav>
      {/if}
    </header>
  {/if}

  {#if screenProblem}
    <p class="message error" role="alert">{screenProblem}</p>
  {/if}
  {#if failure}
    <p class="message error" role="alert">{failure}</p>
  {:else if project === null}
    <p class="message" role="alert">
      This song is not in the library. <a href="#/">Back to My Songs</a>
    </p>
  {:else}
    {#if playback.snapshot.error}
      <p class="message error" role="alert">{playback.snapshot.error}</p>
    {/if}
    {#if playback.snapshot.slowDownUnavailable && rate !== 1}
      <p class="message" role="status">
        Slow-down is not available in this browser: the recording plays at 100%.
      </p>
    {/if}
    <!-- Above the page, not in it: the page's height decides the page breaks. -->
    {#if sheet?.errors.length}
      <p class="message error" role="alert">abc2svg: {sheet.errors.join('; ')}</p>
    {/if}
    {#if dual}
      <div class="on-screen" data-testid="on-second-screen">
        <p>The score is on the second screen. Play, speed, loops and the mix stay here.</p>
        <button onclick={() => closeScreen()}>Bring the score back</button>
      </div>
    {:else}
      {@render scorePage()}
    {/if}
  {/if}
</div>

{#if dual && project && screenWindow}
  <!-- The second screen (PLAN Phase 6): Stage's score in its own window, drawn from here. -->
  <div class="score-view stage" use:onScreen={screenWindow}>
    {@render stageBar(true)}
    {@render scorePage()}
  </div>
{/if}

<!-- The pass on a small line of its own under the bar, so the toolbar keeps its width. -->
{#snippet counter()}
  {barCounter.bar}{#if barCounter.pass}<span class="pass">{barCounter.pass}</span>{/if}
{/snippet}

{#snippet stageBar(screen: boolean)}
  <header class="stage-bar" data-testid="stage-bar">
    <h1>{project?.title}</h1>
    <span class="part" data-testid="stage-part">{partText}</span>
    <span class="tempo" data-testid="stage-tempo">{tempoText}</span>
    <span class="position" data-testid="bar-indicator">
      {#if countdown}
        Count-in
      {:else}
        {@render counter()}
      {/if}
    </span>
    <span data-testid="page-indicator">Page {pages.length ? page + 1 : 0} / {pages.length}</span>
    <span class="beats" data-testid="beat-indicator" aria-hidden="true">
      {#if countdown}
        <span class="countdown">{countdown}</span>
      {:else}
        {#each Array.from({ length: beats }, (_v, b) => b) as b (b)}
          <span class="dot" class:first={b === 0} class:on={beatNow === b}></span>
        {/each}
      {/if}
    </span>
    {#if screen}
      {#if !screenFull}
        <span class="screen-hint">Drag this window to the TV, then:</span>
        <button class="exit" use:press={screenFullScreen}>Full screen</button>
      {/if}
    {:else}
      <button class="exit" onclick={() => exitStage()} title="Leave Stage (Esc)">Exit</button>
    {/if}
  </header>
{/snippet}

{#snippet scorePage()}
  <div class="page" bind:clientWidth={width} bind:clientHeight={height}>
    <!-- The SVG comes only from Groove Mate's own ABC; abc2svg escapes all text (ARCHITECTURE §11). -->
    {#each shown as index, slot (index === null ? `${view}-empty-${slot}` : `${view}-${index}`)}
      {#if index === null}
        <!-- An empty place: the carried line keeps its own row after a shorter page. -->
        <div class="row" style:height="{emptyHeight(slot)}px"></div>
      {:else}
        {@const line = sheet!.lines[index]!}
        <!-- Clicking a bar is a mouse shortcut; the keyboard has Space and the page keys. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <!-- Sized from the viewBox, as the page breaks are: abc2svg's width and height are in
             inches rounded to 0.01, and WebKit would size the line from those. In Stage, in a
             row of one height for all lines (rowHeight). -->
        <div class="row" style:height={rowHeight === null ? null : `${rowHeight}px`}>
          <div
            class="line"
            data-testid="score-line"
            style:aspect-ratio="{line.width} / {line.height}"
            onclick={(e) => onSheetClick(e, index)}
          >
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html line.svg}
            {#each loopShown.flatMap((m) => m.segments.filter((s) => s.line === index)) as s, k (k)}
              <div
                class="loop"
                class:off={!loop?.enabled}
                data-testid="loop-bar"
                style:left="{(s.x / line.width) * 100}%"
                style:top="{(s.y / line.height) * 100}%"
                style:width="{(s.w / line.width) * 100}%"
                style:height="{(s.h / line.height) * 100}%"
              ></div>
            {/each}
            {#each current?.segments.filter((s) => s.line === index) ?? [] as s, k (k)}
              <div
                class="current"
                class:playing
                class:faint={playing && highlight !== 'measure'}
                data-testid="current-bar"
                style:left="{(s.x / line.width) * 100}%"
                style:top="{(s.y / line.height) * 100}%"
                style:width="{(s.w / line.width) * 100}%"
                style:height="{(s.h / line.height) * 100}%"
              ></div>
            {/each}
            {#if playing && beatBand?.line === index}
              <div
                class="beat"
                data-testid="current-beat"
                style:left="{(beatBand.x / line.width) * 100}%"
                style:top="{(beatBand.y / line.height) * 100}%"
                style:width="{(beatBand.w / line.width) * 100}%"
                style:height="{(beatBand.h / line.height) * 100}%"
              ></div>
            {/if}
            {#if noteOnset?.line === index}
              {#each noteOnset.boxes as b, k (k)}
                <div
                  class="note"
                  data-testid="current-note"
                  style:left="{(b.x / line.width) * 100}%"
                  style:top="{(b.y / line.height) * 100}%"
                  style:width="{(b.w / line.width) * 100}%"
                  style:height="{(b.h / line.height) * 100}%"
                ></div>
              {/each}
            {/if}
            {#if cursor?.line === index && current}
              {@const seg = current.segments.find((s) => s.line === index) ?? current.segments[0]!}
              <div
                class="cursor"
                data-testid="cursor"
                style:left="{(cursor.x / line.width) * 100}%"
                style:top="{(seg.y / line.height) * 100}%"
                style:height="{(seg.h / line.height) * 100}%"
              ></div>
            {/if}
          </div>
        </div>
      {/if}
    {/each}
    {#if nextPageBar !== null}
      <!-- In the page's corner, not on its last line: a carried line can push that out of view. -->
      <span class="next-page" data-testid="next-page">
        Next page: bar {sequence ? barText(sequence, nextPageBar) : nextPageBar + 1}
      </span>
    {/if}
  </div>
{/snippet}

<style>
  .score-view {
    display: flex;
    flex-direction: column;
    height: 100vh;
    padding: 0.75rem 1rem 1rem;
  }
  /* Stage: the score as large as the screen allows, read from the kit. */
  .score-view.stage {
    padding: 0.4rem 0.6rem 0.6rem;
    background: var(--bg, #111);
  }
  .stage-bar {
    display: flex;
    align-items: center;
    gap: 0.5rem 1.5rem;
    margin-bottom: 0.4rem;
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
  }
  .stage-bar > * {
    flex-shrink: 0;
  }
  .stage-bar h1 {
    flex-shrink: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 1.4rem;
  }
  .stage-bar .part {
    font-weight: 600;
    color: var(--accent);
  }
  .stage-bar .beats {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
    min-width: 8rem;
    height: 2rem;
  }
  .stage-bar .dot {
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    border: 2px solid var(--muted);
  }
  .stage-bar .dot.first {
    border-color: var(--text);
  }
  .stage-bar .dot.on {
    background: var(--accent);
    border-color: var(--accent);
  }
  .stage-bar .dot.first.on {
    background: rgb(240 160 40);
    border-color: rgb(240 160 40);
  }
  .stage-bar .countdown {
    font-size: 1.8rem;
    font-weight: 700;
    color: rgb(240 160 40);
  }
  .stage-bar .exit {
    padding: 0.2rem 0.6rem;
    font-size: 0.9rem;
  }
  .row {
    overflow: hidden;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-bottom: 0.75rem;
  }
  .back {
    color: var(--muted);
    text-decoration: none;
  }
  .back:hover {
    color: var(--accent);
  }
  h1 {
    margin: 0;
    font-size: 1.25rem;
  }
  .info {
    color: var(--muted);
    /* its own width, then the rest: squeezed to flex-basis 0 it would wrap into a tall column
       whenever the pager's text changed, and change the page's height */
    flex: 1 1 auto;
  }
  .view {
    display: flex;
  }
  .view button {
    border-radius: 0;
  }
  .view button:first-child {
    border-radius: 8px 0 0 8px;
  }
  .view button:last-child {
    border-radius: 0 8px 8px 0;
  }
  .view button[aria-checked='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .pager {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .pager .bar {
    min-width: 6.5rem;
    font-variant-numeric: tabular-nums;
  }
  .pager .bar.pending {
    visibility: hidden;
  }
  .pager button {
    padding: 0.25rem 0.75rem;
    font-size: 1.25rem;
    line-height: 1;
  }
  .page {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background: var(--paper);
    color: var(--ink);
    border-radius: 8px;
  }
  .line {
    position: relative;
    cursor: pointer;
    /* Shift+click sets a loop; it would select the sheet's text */
    user-select: none;
    -webkit-user-select: none;
  }
  .current {
    position: absolute;
    pointer-events: none;
    border-radius: 4px;
    background: rgb(74 144 226 / 10%);
    outline: 1px dashed rgb(74 144 226 / 60%);
  }
  /* The loop: a band under the bars; dashed when the loop is off (kept for L). */
  .loop {
    position: absolute;
    pointer-events: none;
    border-top: 3px solid rgb(240 160 40 / 85%);
    background: rgb(240 160 40 / 8%);
  }
  .loop.off {
    border-top-style: dashed;
    border-top-color: rgb(240 160 40 / 45%);
    background: none;
  }
  .loop-toggle[aria-pressed='true'] {
    background: rgb(240 160 40);
    border-color: rgb(240 160 40);
    color: #1b1b1b;
  }
  .options-panel label {
    display: grid;
    grid-template-columns: 5rem 1fr;
    align-items: center;
    gap: 0.5rem;
    color: var(--text);
  }
  .on-screen {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    border: 1px dashed var(--line);
    border-radius: 12px;
    color: var(--muted);
  }
  .screen-button[aria-pressed='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .screen-hint {
    font-size: 0.9rem;
    color: var(--muted);
  }
  .level-badge {
    font-size: 0.8rem;
    padding: 0.1rem 0.5rem;
    border-radius: 999px;
    background: var(--accent);
    color: #fff;
  }
  select.track {
    font: inherit;
    color: var(--text);
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0.2rem 0.3rem;
    max-width: 12rem;
  }
  .options-panel .hint,
  .options-panel .loop-bars {
    margin: 0;
    max-width: 16rem;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .options-panel label.check {
    display: flex;
    gap: 0.4rem;
  }
  .options-panel input[type='number'],
  .options-panel select {
    font: inherit;
    color: var(--text);
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0.2rem 0.3rem;
    width: 6rem;
  }
  .current.playing {
    background: rgb(74 144 226 / 22%);
    outline: none;
  }
  /* Beat or note highlighting: the bar stays faintly marked under it. */
  .current.playing.faint {
    background: rgb(74 144 226 / 8%);
  }
  .beat,
  .note,
  .cursor {
    position: absolute;
    pointer-events: none;
  }
  .beat {
    background: rgb(74 144 226 / 28%);
    border-radius: 3px;
  }
  .note {
    background: rgb(74 144 226 / 40%);
    border-radius: 3px;
  }
  .cursor {
    width: 2px;
    margin-left: -1px;
    background: rgb(74 144 226 / 90%);
  }
  .next-page {
    position: absolute;
    right: 0.5rem;
    bottom: 0.1rem;
    padding: 0 0.25rem;
    font-size: 0.8rem;
    color: #5a5a5a;
    background: var(--paper);
    border-radius: 3px;
    pointer-events: none;
  }
  .transport {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .transport .play {
    min-width: 2.75rem;
    font-size: 1.1rem;
  }
  .speed {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .speed button {
    padding: 0.25rem 0.6rem;
  }
  label.silenced {
    color: var(--muted);
    text-decoration: line-through;
  }
  .speed select {
    font: inherit;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0.25rem;
  }
  /* Opens over the page, not in the header: the header's height decides the page breaks. */
  .mix {
    position: relative;
  }
  .mix summary {
    cursor: pointer;
    color: var(--muted);
  }
  .mix-panel,
  .options-panel {
    position: absolute;
    right: 0;
    top: calc(100% + 0.5rem);
    z-index: 2;
    display: grid;
    gap: 0.5rem;
    min-width: 16rem;
    padding: 0.75rem;
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 8px;
  }
  .mix-panel label {
    display: grid;
    grid-template-columns: 3.5rem 1fr 3rem;
    align-items: center;
    gap: 0.5rem;
    color: var(--text);
  }
  .mix-panel output {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .transport label {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--muted);
  }
  .setup-link {
    color: var(--muted);
  }
  .position {
    font-variant-numeric: tabular-nums;
    min-width: 6.5rem;
  }
  .position .pass {
    display: block;
    font-size: 0.8em;
    line-height: 1;
    color: var(--muted);
  }
  /* Stage has the room: on the same line, so the bar keeps its height and the score its place. */
  .stage-bar .position .pass {
    display: inline;
    font-size: inherit;
    line-height: inherit;
  }
  .line :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .message {
    background: var(--card);
    border-left: 3px solid var(--accent);
    padding: 0.5rem 0.75rem;
    border-radius: 4px;
  }
  .message.error {
    border-left-color: #ff6b6b;
  }
  .muted {
    color: var(--muted);
  }
</style>
