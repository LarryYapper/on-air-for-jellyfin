import Hls from 'hls.js';
import { el, ICONS } from '../ui/dom';
import {
  formatTimeClock,
  reportPlaybackProgress,
  reportPlaybackStart,
  reportPlaybackStopped,
  requestPlaybackPlan,
  TICKS_PER_SECOND,
  type ResolvedPlaybackPlan,
} from './playback';
import type { StandaloneSession } from './types';

export interface PlayerModalCallbacks {
  onPlaybackEndedOrClosed: () => void;
}

export class IntegratedPlayerModal {
  private readonly callbacks: PlayerModalCallbacks;
  private dialog: HTMLDialogElement | null = null;
  private video: HTMLVideoElement | null = null;
  private hls: Hls | null = null;
  private session: StandaloneSession | null = null;
  private currentPlan: ResolvedPlaybackPlan | null = null;
  private progressTimer: number | null = null;
  private hideHudTimer: number | null = null;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;
  private isClosing = false;

  constructor(callbacks: PlayerModalCallbacks) {
    this.callbacks = callbacks;
  }

  public async play(
    session: StandaloneSession,
    itemId: string,
    opts?: { startPositionTicks?: number },
  ): Promise<void> {
    this.closeInternal(false);
    this.session = session;
    this.isClosing = false;

    const dialog = document.createElement('dialog');
    dialog.className = 'onair-player-dialog';
    dialog.setAttribute('aria-label', 'On Air Video Player');
    this.dialog = dialog;

    const stage = el('div', 'onair-player-stage is-hud-visible');
    const loading = el('div', 'onair-player-loading');
    loading.append(el('span', 'onair-lamp'), el('span', '', 'Preparing stream…'));
    stage.appendChild(loading);
    dialog.appendChild(stage);
    document.body.appendChild(dialog);
    dialog.showModal();

    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      void this.close();
    });

    try {
      const plan = await requestPlaybackPlan(session, itemId, {
        startPositionTicks: opts?.startPositionTicks,
      });
      if (this.isClosing || this.dialog !== dialog) return;
      this.currentPlan = plan;
      this.mountPlayerUi(stage, plan);
    } catch (err) {
      if (this.isClosing || this.dialog !== dialog) return;
      stage.replaceChildren();
      const errBox = el('div', 'onair-player-error');
      errBox.append(
        el('h2', '', 'Unable to start playback'),
        el('p', '', err instanceof Error ? err.message : 'Could not load video stream from Jellyfin.'),
      );
      const backBtn = el('button', 'onair-btn-primary', 'Back to On Air');
      backBtn.type = 'button';
      backBtn.addEventListener('click', () => void this.close());
      errBox.appendChild(backBtn);
      stage.appendChild(errBox);
    }
  }

  private mountPlayerUi(stage: HTMLElement, plan: ResolvedPlaybackPlan): void {
    stage.replaceChildren();

    const video = document.createElement('video');
    video.className = 'onair-player-video';
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    if (plan.backdropUrl) {
      video.poster = plan.backdropUrl;
    }
    this.video = video;

    // Attach WebVTT subtitle tracks
    for (const sub of plan.subtitleTracks) {
      if (!sub.vttUrl) continue;
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.label = sub.label;
      track.srclang = sub.language || 'und';
      track.src = sub.vttUrl;
      track.dataset.streamIndex = String(sub.index);
      if (plan.selectedSubtitleIndex === sub.index) {
        track.default = true;
      }
      video.appendChild(track);
    }

    // HUD overlays
    const topHud = el('div', 'onair-player-hud-top');
    const backBtn = el('button', 'onair-player-icon-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('aria-label', 'Close player');
    backBtn.append(ICONS.close(16), el('span', '', 'Back'));
    backBtn.addEventListener('click', () => void this.close());

    const titleWrap = el('div', 'onair-player-titles');
    titleWrap.append(
      el('div', 'onair-player-title', plan.title),
      ...(plan.subtitle ? [el('div', 'onair-player-subtitle', plan.subtitle)] : []),
    );

    const methodBadge = el(
      'span',
      'onair-player-method-pill',
      plan.playMethod === 'DirectPlay'
        ? 'Direct Play'
        : plan.playMethod === 'DirectStream'
          ? 'Direct Stream'
          : 'HLS Stream',
    );

    topHud.append(backBtn, titleWrap, methodBadge);

    // Bottom transport bar
    const bottomHud = el('div', 'onair-player-hud-bottom');

    const scrubRow = el('div', 'onair-player-scrub-row');
    const currentTimeEl = el('span', 'onair-player-time', '0:00');
    const totalSecondsInit = plan.runTimeTicks > 0 ? plan.runTimeTicks / TICKS_PER_SECOND : 0;
    const durationEl = el('span', 'onair-player-time', formatTimeClock(totalSecondsInit));

    const scrubInput = document.createElement('input');
    scrubInput.type = 'range';
    scrubInput.className = 'onair-player-scrubber';
    scrubInput.min = '0';
    scrubInput.max = String(Math.max(1, Math.floor(totalSecondsInit)));
    scrubInput.step = '1';
    scrubInput.value = String(Math.floor(plan.startPositionTicks / TICKS_PER_SECOND));
    scrubInput.setAttribute('aria-label', 'Seek video position');

    let isScrubbing = false;
    scrubInput.addEventListener('pointerdown', () => {
      isScrubbing = true;
    });
    scrubInput.addEventListener('input', () => {
      currentTimeEl.textContent = formatTimeClock(Number(scrubInput.value));
    });
    scrubInput.addEventListener('change', () => {
      isScrubbing = false;
      video.currentTime = Number(scrubInput.value);
      this.sendProgress();
    });

    scrubRow.append(currentTimeEl, scrubInput, durationEl);

    const controlsRow = el('div', 'onair-player-controls-row');
    const leftCtrls = el('div', 'onair-player-ctrl-group');
    const rightCtrls = el('div', 'onair-player-ctrl-group');

    const playPauseBtn = el('button', 'onair-player-primary-btn', 'Pause');
    playPauseBtn.type = 'button';
    playPauseBtn.setAttribute('aria-label', 'Play or pause');

    const skipBackBtn = el('button', 'onair-player-icon-btn', '-10s');
    skipBackBtn.type = 'button';
    skipBackBtn.setAttribute('aria-label', 'Rewind 10 seconds');
    skipBackBtn.addEventListener('click', () => {
      video.currentTime = Math.max(0, video.currentTime - 10);
      this.sendProgress();
    });

    const skipFwdBtn = el('button', 'onair-player-icon-btn', '+30s');
    skipFwdBtn.type = 'button';
    skipFwdBtn.setAttribute('aria-label', 'Skip forward 30 seconds');
    skipFwdBtn.addEventListener('click', () => {
      const maxT = Number.isFinite(video.duration) ? video.duration : totalSecondsInit;
      video.currentTime = Math.min(maxT || video.currentTime + 30, video.currentTime + 30);
      this.sendProgress();
    });

    const muteBtn = el('button', 'onair-player-icon-btn', 'Mute');
    muteBtn.type = 'button';
    muteBtn.addEventListener('click', () => {
      video.muted = !video.muted;
      muteBtn.textContent = video.muted ? 'Unmute' : 'Mute';
    });

    const volInput = document.createElement('input');
    volInput.type = 'range';
    volInput.className = 'onair-player-volume';
    volInput.min = '0';
    volInput.max = '1';
    volInput.step = '0.05';
    volInput.value = '1';
    volInput.setAttribute('aria-label', 'Volume');
    volInput.addEventListener('input', () => {
      video.volume = Number(volInput.value);
      if (video.volume > 0 && video.muted) {
        video.muted = false;
        muteBtn.textContent = 'Mute';
      }
    });

    leftCtrls.append(playPauseBtn, skipBackBtn, skipFwdBtn, muteBtn, volInput);

    // Audio selector (re-negotiates stream at current timestamp when changed)
    if (plan.audioTracks.length > 1) {
      const audioSelect = document.createElement('select');
      audioSelect.className = 'onair-player-select';
      audioSelect.setAttribute('aria-label', 'Audio track');
      for (const track of plan.audioTracks) {
        const opt = document.createElement('option');
        opt.value = String(track.index);
        opt.textContent = `Audio: ${track.label}`;
        if (plan.selectedAudioIndex === track.index) {
          opt.selected = true;
        }
        audioSelect.appendChild(opt);
      }
      audioSelect.addEventListener('change', () => {
        const idx = Number(audioSelect.value);
        if (!Number.isNaN(idx) && this.session) {
          const resumeTicks = Math.floor(video.currentTime * TICKS_PER_SECOND);
          void this.switchAudioTrack(stage, idx, resumeTicks);
        }
      });
      rightCtrls.appendChild(audioSelect);
    }

    // Subtitle selector (live WebVTT toggle without interrupting playback!)
    const vttSubs = plan.subtitleTracks.filter((s) => Boolean(s.vttUrl));
    if (vttSubs.length > 0) {
      const subSelect = document.createElement('select');
      subSelect.className = 'onair-player-select';
      subSelect.setAttribute('aria-label', 'Subtitles');
      const offOpt = document.createElement('option');
      offOpt.value = 'off';
      offOpt.textContent = 'Subtitles: Off';
      subSelect.appendChild(offOpt);

      for (const sub of vttSubs) {
        const opt = document.createElement('option');
        opt.value = String(sub.index);
        opt.textContent = `Sub: ${sub.label}`;
        if (plan.selectedSubtitleIndex === sub.index) {
          opt.selected = true;
        }
        subSelect.appendChild(opt);
      }

      const applySubtitleSelection = () => {
        const wanted = subSelect.value;
        const tracks = video.textTracks;
        for (let i = 0; i < tracks.length; i++) {
          const trackEl = video.querySelectorAll('track')[i];
          const isMatch = wanted !== 'off' && trackEl?.dataset.streamIndex === wanted;
          tracks[i].mode = isMatch ? 'showing' : 'disabled';
        }
        if (this.currentPlan) {
          this.currentPlan.selectedSubtitleIndex = wanted === 'off' ? null : Number(wanted);
        }
      };

      subSelect.addEventListener('change', applySubtitleSelection);
      window.setTimeout(applySubtitleSelection, 150);
      rightCtrls.appendChild(subSelect);
    }

    // Playback speed
    const speedSelect = document.createElement('select');
    speedSelect.className = 'onair-player-select';
    speedSelect.setAttribute('aria-label', 'Playback speed');
    for (const rate of [1, 1.25, 1.5, 2]) {
      const opt = document.createElement('option');
      opt.value = String(rate);
      opt.textContent = `${rate}×`;
      speedSelect.appendChild(opt);
    }
    speedSelect.addEventListener('change', () => {
      video.playbackRate = Number(speedSelect.value) || 1;
    });

    const fsBtn = el('button', 'onair-player-icon-btn', 'Fullscreen');
    fsBtn.type = 'button';
    fsBtn.addEventListener('click', () => {
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else {
        void stage.requestFullscreen?.();
      }
    });

    rightCtrls.append(speedSelect, fsBtn);
    controlsRow.append(leftCtrls, rightCtrls);
    bottomHud.append(scrubRow, controlsRow);

    stage.append(video, topHud, bottomHud);

    const togglePlay = () => {
      if (video.paused) {
        void video.play();
      } else {
        video.pause();
      }
    };

    playPauseBtn.addEventListener('click', togglePlay);
    video.addEventListener('click', togglePlay);
    video.addEventListener('dblclick', () => {
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else {
        void stage.requestFullscreen?.();
      }
    });

    video.addEventListener('play', () => {
      playPauseBtn.textContent = 'Pause';
      this.scheduleHudAutoHide(stage);
      this.sendProgress();
    });
    video.addEventListener('pause', () => {
      playPauseBtn.textContent = 'Play';
      stage.classList.add('is-hud-visible');
      this.clearHudTimer();
      this.sendProgress();
    });
    video.addEventListener('loadedmetadata', () => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : totalSecondsInit;
      if (dur > 0) {
        scrubInput.max = String(Math.floor(dur));
        durationEl.textContent = formatTimeClock(dur);
      }
      const startSec = plan.startPositionTicks / TICKS_PER_SECOND;
      if (startSec > 2 && (!dur || startSec < dur - 15)) {
        video.currentTime = startSec;
      }
    });
    video.addEventListener('timeupdate', () => {
      if (isScrubbing) return;
      const cur = video.currentTime || 0;
      currentTimeEl.textContent = formatTimeClock(cur);
      scrubInput.value = String(Math.floor(cur));
      if (Number.isFinite(video.duration) && video.duration > 0) {
        scrubInput.max = String(Math.floor(video.duration));
        durationEl.textContent = formatTimeClock(video.duration);
      }
    });
    video.addEventListener('ended', () => {
      void this.close();
    });

    const bumpHud = () => {
      stage.classList.add('is-hud-visible');
      if (!video.paused) {
        this.scheduleHudAutoHide(stage);
      }
    };
    stage.addEventListener('pointermove', bumpHud);

    // Keyboard shortcuts while player is active
    this.keyHandler = (e: KeyboardEvent) => {
      if (!this.dialog?.open) return;
      if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          bumpHud();
          break;
        case 'arrowleft':
        case 'j':
          e.preventDefault();
          video.currentTime = Math.max(0, video.currentTime - 10);
          bumpHud();
          break;
        case 'arrowright':
        case 'l':
          e.preventDefault();
          video.currentTime = video.currentTime + 10;
          bumpHud();
          break;
        case 'f':
          e.preventDefault();
          if (document.fullscreenElement) {
            void document.exitFullscreen();
          } else {
            void stage.requestFullscreen?.();
          }
          break;
        case 'm':
          e.preventDefault();
          video.muted = !video.muted;
          muteBtn.textContent = video.muted ? 'Unmute' : 'Mute';
          bumpHud();
          break;
        case 'escape':
          if (!document.fullscreenElement) {
            e.preventDefault();
            void this.close();
          }
          break;
      }
    };
    window.addEventListener('keydown', this.keyHandler);

    // Attach media stream (HLS via hls.js or Direct Play native)
    this.attachStream(video, plan);

    // Report playback start & periodic heartbeat every 10s
    if (this.session) {
      void reportPlaybackStart(this.session, plan, plan.startPositionTicks);
      this.progressTimer = window.setInterval(() => this.sendProgress(), 10_000);
    }
  }

  private attachStream(video: HTMLVideoElement, plan: ResolvedPlaybackPlan): void {
    this.destroyHls();
    if (plan.isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startPosition: plan.startPositionTicks > 0 ? plan.startPositionTicks / TICKS_PER_SECOND : -1,
      });
      this.hls = hls;
      hls.loadSource(plan.streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        void video.play().catch(() => {
          // Autoplay blocked; user can press Play.
        });
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal && data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          hls.startLoad();
        } else if (data.fatal && data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        }
      });
    } else {
      video.src = plan.streamUrl;
      void video.play().catch(() => {
        // Autoplay fallback.
      });
    }
  }

  private async switchAudioTrack(
    stage: HTMLElement,
    audioIndex: number,
    resumeTicks: number,
  ): Promise<void> {
    if (!this.session || !this.currentPlan) return;
    const oldPlan = this.currentPlan;
    this.destroyHls();
    try {
      const nextPlan = await requestPlaybackPlan(this.session, oldPlan.itemId, {
        startPositionTicks: resumeTicks,
        audioStreamIndex: audioIndex,
        subtitleStreamIndex: oldPlan.selectedSubtitleIndex,
        forceTranscode: true,
      });
      this.currentPlan = nextPlan;
      this.mountPlayerUi(stage, nextPlan);
    } catch {
      // Keep current stream if audio switch fails.
    }
  }

  private sendProgress(): void {
    if (!this.session || !this.currentPlan || !this.video) return;
    const ticks = Math.floor((this.video.currentTime || 0) * TICKS_PER_SECOND);
    void reportPlaybackProgress(this.session, this.currentPlan, ticks, this.video.paused);
  }

  private scheduleHudAutoHide(stage: HTMLElement): void {
    this.clearHudTimer();
    this.hideHudTimer = window.setTimeout(() => {
      if (this.video && !this.video.paused) {
        stage.classList.remove('is-hud-visible');
      }
    }, 3000);
  }

  private clearHudTimer(): void {
    if (this.hideHudTimer !== null) {
      window.clearTimeout(this.hideHudTimer);
      this.hideHudTimer = null;
    }
  }

  private destroyHls(): void {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
  }

  public async close(): Promise<void> {
    if (this.isClosing) return;
    this.isClosing = true;

    const session = this.session;
    const plan = this.currentPlan;
    const finalTicks = this.video ? Math.floor((this.video.currentTime || 0) * TICKS_PER_SECOND) : 0;

    this.closeInternal(true);

    if (session && plan) {
      await reportPlaybackStopped(session, plan, finalTicks);
      this.callbacks.onPlaybackEndedOrClosed();
    }
  }

  private closeInternal(exitFullscreen: boolean): void {
    this.clearHudTimer();
    if (this.progressTimer !== null) {
      window.clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler);
      this.keyHandler = null;
    }
    if (exitFullscreen && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    this.destroyHls();
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
      this.video = null;
    }
    if (this.dialog) {
      if (this.dialog.open) {
        this.dialog.close();
      }
      this.dialog.remove();
      this.dialog = null;
    }
    this.currentPlan = null;
  }
}
