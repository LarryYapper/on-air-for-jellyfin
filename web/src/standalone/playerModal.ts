import Hls from 'hls.js';
import { el } from '../ui/dom';
import {
  formatTimeClock,
  reportPlaybackProgress,
  reportPlaybackStart,
  reportPlaybackStopped,
  requestPlaybackPlan,
  TICKS_PER_SECOND,
  type ResolvedPlaybackPlan,
} from './playback';
import { defaultSubtitleStyle } from './storage';
import {
  applySubtitleStyleToDocument,
  getSubtitleBackgroundRules,
  removeSubtitleStyleFromDocument,
  SUBTITLE_COLOR_CSS,
  SUBTITLE_FONT_CSS,
} from './subtitleStyle';
import type {
  StandaloneSession,
  SubtitleBackground,
  SubtitleBorderColor,
  SubtitleBorderStyle,
  SubtitleBottomOffset,
  SubtitleColor,
  SubtitleFontFamily,
  SubtitleFontSize,
  SubtitleStylePreferences,
} from './types';

export interface PlayerModalCallbacks {
  onPlaybackEndedOrClosed: (info?: { itemId: string; completed: boolean; syncPromise?: Promise<void> }) => void;
  onSubtitleStyleChanged?: (style: SubtitleStylePreferences) => void;
}

type PopoverKind = 'audio' | 'subtitles' | 'speed';

const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/**
 * Computes a clamped aspect ratio (`0.5`..`3.0`) for fixed-ratio Picture-in-Picture,
 * falling back cleanly to `16 / 9` when video dimensions are not yet known.
 */
export function computeVideoAspectRatio(videoWidth: number, videoHeight: number): number {
  if (
    Number.isFinite(videoWidth) &&
    Number.isFinite(videoHeight) &&
    videoWidth > 0 &&
    videoHeight > 0
  ) {
    const ratio = videoWidth / videoHeight;
    return Math.max(0.5, Math.min(3.0, ratio));
  }
  return 16 / 9;
}

function makeSvg(size: number, children: string, fill = 'none', strokeWidth = 1.9): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', fill);
  svg.setAttribute('stroke', fill === 'currentColor' ? 'none' : 'currentColor');
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = children;
  return svg;
}

const PLAYER_ICONS = {
  back: () => makeSvg(18, '<path d="M19 12H5"/><path d="M11 6l-6 6 6 6"/>'),
  close: (size = 16) => makeSvg(size, '<path d="M18 6L6 18"/><path d="M6 6l12 12"/>'),
  play: (size = 20) =>
    makeSvg(size, '<path d="M7.5 5.25a1 1 0 0 1 1.52-.85l10.2 6.75a1 1 0 0 1 0 1.7l-10.2 6.75A1 1 0 0 1 7.5 18.75z"/>', 'currentColor'),
  pause: (size = 20) =>
    makeSvg(size, '<rect x="6" y="4.5" width="4.2" height="15" rx="1.4"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4"/>', 'currentColor'),
  rewind10: () =>
    makeSvg(
      21,
      '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6.05L3.5 8.5"/><path d="M3.5 4v4.5H8"/><text x="12" y="15.3" text-anchor="middle" fill="currentColor" stroke="none" font-size="7.4" font-weight="700" font-family="system-ui,sans-serif">10</text>',
    ),
  forward30: () =>
    makeSvg(
      21,
      '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6.05L20.5 8.5"/><path d="M20.5 4v4.5H16"/><text x="12" y="15.3" text-anchor="middle" fill="currentColor" stroke="none" font-size="7.4" font-weight="700" font-family="system-ui,sans-serif">30</text>',
    ),
  volumeHigh: () =>
    makeSvg(19, '<path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.6 5.8a9 9 0 0 1 0 12.4"/>'),
  volumeLow: () =>
    makeSvg(19, '<path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>'),
  volumeMuted: () =>
    makeSvg(19, '<path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M21 9l-6 6"/><path d="M15 9l6 6"/>'),
  audioTrack: () =>
    makeSvg(19, '<path d="M4 10v4"/><path d="M8 7v10"/><path d="M12 4v16"/><path d="M16 7v10"/><path d="M20 10v4"/>'),
  subtitles: () =>
    makeSvg(
      20,
      '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6"/><path d="M17.2 10.2a2.2 2.2 0 1 0 0 3.6"/>',
    ),
  speed: () =>
    makeSvg(18, '<path d="M12 14l4-4"/><path d="M4.6 17a8.5 8.5 0 1 1 14.8 0"/><circle cx="12" cy="14" r="1.4" fill="currentColor" stroke="none"/>'),
  pipEnter: () =>
    makeSvg(
      19,
      '<rect x="2.5" y="4.5" width="19" height="15" rx="2.2"/><rect x="11.5" y="11" width="7.5" height="5.5" rx="1.2" fill="currentColor" stroke="none"/>',
    ),
  pipExit: () =>
    makeSvg(
      19,
      '<rect x="2.5" y="4.5" width="19" height="15" rx="2.2"/><path d="M14 14L8 8"/><path d="M8 12.5V8h4.5"/>',
    ),
  fullscreenEnter: () =>
    makeSvg(19, '<path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/>'),
  fullscreenExit: () =>
    makeSvg(19, '<path d="M9 4v5H4"/><path d="M15 4v5h5"/><path d="M9 20v-5H4"/><path d="M15 20v-5h5"/>'),
  check: () => makeSvg(14, '<path d="M20 6L9 17l-5-5"/>', 'none', 2.4),
};

export class IntegratedPlayerModal {
  private readonly callbacks: PlayerModalCallbacks;
  private dialog: HTMLDialogElement | null = null;
  private stage: HTMLElement | null = null;
  private video: HTMLVideoElement | null = null;
  private hls: Hls | null = null;
  private session: StandaloneSession | null = null;
  private currentPlan: ResolvedPlaybackPlan | null = null;
  private subtitleStyle: SubtitleStylePreferences = defaultSubtitleStyle();
  private progressTimer: number | null = null;
  private hideHudTimer: number | null = null;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;
  private fsChangeHandler: (() => void) | null = null;
  private docPointerHandler: ((e: PointerEvent) => void) | null = null;
  private unsubHostFs: (() => void) | null = null;
  private unsubHostPip: (() => void) | null = null;
  private isClosing = false;
  private isFullscreen = false;
  private isPip = false;
  private hasRetriedH264Fallback = false;
  private activePopover: PopoverKind | null = null;
  private fsBtnRef: HTMLButtonElement | null = null;
  private pipBtnRef: HTMLButtonElement | null = null;
  private pipPlayBtnRef: HTMLButtonElement | null = null;
  private spinnerOverlay: HTMLElement | null = null;
  private spinnerTextEl: HTMLElement | null = null;
  private bufferingTimer: number | null = null;
  private cornerStatusPill: HTMLElement | null = null;
  private cornerStatusTextEl: HTMLElement | null = null;
  private closePopoversFn: (() => void) | null = null;

  constructor(callbacks: PlayerModalCallbacks) {
    this.callbacks = callbacks;
  }

  public setSubtitleStyle(style: SubtitleStylePreferences): void {
    this.subtitleStyle = { ...style };
    if (this.dialog?.open) {
      applySubtitleStyleToDocument(this.subtitleStyle);
    }
  }

  public async play(
    session: StandaloneSession,
    itemId: string,
    opts?: {
      startPositionTicks?: number;
      subtitleStyle?: SubtitleStylePreferences;
      preferredAudioLanguage?: string | null;
      preferredSubtitleLanguage?: string | null;
      mockPlan?: ResolvedPlaybackPlan;
      previewCornerStatus?: string;
    },
  ): Promise<void> {
    this.closeInternal(false);
    this.session = session;
    this.isClosing = false;
    this.isFullscreen = Boolean(document.fullscreenElement);
    this.isPip = false;
    this.hasRetriedH264Fallback = false;
    if (opts?.subtitleStyle) {
      this.subtitleStyle = { ...opts.subtitleStyle };
    }
    applySubtitleStyleToDocument(this.subtitleStyle);

    const dialog = document.createElement('dialog');
    dialog.className = 'onair-player-dialog';
    dialog.setAttribute('aria-label', 'On Air Video Player');
    this.dialog = dialog;

    const stage = el('div', 'onair-player-stage is-hud-visible');
    this.stage = stage;

    const { overlay, label } = this.createSpinnerOverlay('Starting stream…');
    this.spinnerOverlay = overlay;
    this.spinnerTextEl = label;
    stage.appendChild(overlay);
    this.setLoadingState(true, 'Starting stream…');

    dialog.appendChild(stage);
    document.body.appendChild(dialog);
    dialog.showModal();

    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (this.activePopover && this.closePopoversFn) {
        this.closePopoversFn();
        return;
      }
      if (this.isPip) {
        void this.setPipState(false);
        return;
      }
      if (this.isFullscreen) {
        void this.setFullscreenState(false);
        return;
      }
      void this.close();
    });

    if (window.__onAirDesktop?.onFullscreenChanged) {
      this.unsubHostFs = window.__onAirDesktop.onFullscreenChanged((evt) => {
        this.isFullscreen = Boolean(evt.fullscreen);
        this.syncFullscreenButton();
      });
    }

    if (window.__onAirDesktop?.onPipChanged) {
      this.unsubHostPip = window.__onAirDesktop.onPipChanged((evt) => {
        this.isPip = Boolean(evt.enabled);
        this.syncPipUi();
      });
    }

    this.fsChangeHandler = () => {
      if (!window.__onAirDesktop?.isNativeDesktop) {
        this.isFullscreen = Boolean(document.fullscreenElement);
        this.syncFullscreenButton();
      }
    };
    document.addEventListener('fullscreenchange', this.fsChangeHandler);

    try {
      const plan =
        opts?.mockPlan ??
        (await requestPlaybackPlan(session, itemId, {
          startPositionTicks: opts?.startPositionTicks,
          preferredAudioLanguage: opts?.preferredAudioLanguage,
          preferredSubtitleLanguage: opts?.preferredSubtitleLanguage,
        }));
      if (this.isClosing || this.dialog !== dialog) return;
      this.currentPlan = plan;
      this.mountPlayerUi(stage, plan, Boolean(opts?.mockPlan));
      if (opts?.previewCornerStatus) {
        this.setLoadingState(false);
        this.setCornerStatus(true, opts.previewCornerStatus);
      }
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

  private createSpinnerOverlay(initialText: string): { overlay: HTMLElement; label: HTMLElement } {
    const overlay = el('div', 'onair-player-spinner-overlay');
    overlay.setAttribute('aria-live', 'polite');
    const ring = el('div', 'onair-cinema-spinner');
    ring.setAttribute('aria-hidden', 'true');
    const label = el('span', 'onair-player-spinner-label', initialText);
    overlay.append(ring, label);
    return { overlay, label };
  }

  private createCornerStatusPill(): { pill: HTMLElement; label: HTMLElement } {
    const pill = el('div', 'onair-player-status-pill');
    pill.setAttribute('role', 'status');
    pill.setAttribute('aria-live', 'polite');
    const miniSpin = el('span', 'onair-mini-spinner');
    miniSpin.setAttribute('aria-hidden', 'true');
    const label = el('span', 'onair-player-status-pill-text', 'Loading subtitles…');
    pill.append(miniSpin, label);
    return { pill, label };
  }

  private setLoadingState(visible: boolean, message?: string): void {
    if (!this.spinnerOverlay) return;
    if (message && this.spinnerTextEl) {
      this.spinnerTextEl.textContent = message;
    }
    this.spinnerOverlay.classList.toggle('is-visible', visible);
  }

  private setCornerStatus(visible: boolean, message?: string): void {
    if (!this.cornerStatusPill) return;
    if (message && this.cornerStatusTextEl) {
      this.cornerStatusTextEl.textContent = message;
    }
    this.cornerStatusPill.classList.toggle('is-visible', visible);
  }

  private async setFullscreenState(enter: boolean): Promise<void> {
    if (enter && this.isPip) {
      await this.setPipState(false);
    }

    if (window.__onAirDesktop?.isNativeDesktop && window.__onAirDesktop.setFullscreen) {
      try {
        const res = await window.__onAirDesktop.setFullscreen(enter);
        this.isFullscreen = Boolean(res?.fullscreen ?? enter);
      } catch {
        this.isFullscreen = enter;
      }
      this.syncFullscreenButton();
      return;
    }

    try {
      if (!enter && document.fullscreenElement) {
        await document.exitFullscreen();
        this.isFullscreen = false;
      } else if (enter && !document.fullscreenElement && this.stage?.requestFullscreen) {
        await this.stage.requestFullscreen();
        this.isFullscreen = true;
      }
    } catch {
      this.isFullscreen = Boolean(document.fullscreenElement);
    }
    this.syncFullscreenButton();
  }

  private async setPipState(enter: boolean): Promise<void> {
    if (enter) {
      this.closePopoversFn?.();
    }

    if (window.__onAirDesktop?.isNativeDesktop && window.__onAirDesktop.setPictureInPicture) {
      const ratio = computeVideoAspectRatio(
        this.video?.videoWidth ?? 0,
        this.video?.videoHeight ?? 0,
      );
      try {
        const res = await window.__onAirDesktop.setPictureInPicture(enter, ratio);
        this.isPip = Boolean(res?.enabled ?? enter);
        if (this.isPip) {
          this.isFullscreen = false;
          this.syncFullscreenButton();
        }
      } catch {
        this.isPip = false;
      }
      this.syncPipUi();
      return;
    }

    // Browser Document/Video Picture-in-Picture fallback when outside native Windows host.
    const vid = this.video as (HTMLVideoElement & {
      requestPictureInPicture?: () => Promise<unknown>;
    }) | null;
    try {
      if (!enter && document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        this.isPip = false;
      } else if (enter && vid?.requestPictureInPicture) {
        await vid.requestPictureInPicture();
        this.isPip = true;
      }
    } catch {
      this.isPip = Boolean(document.pictureInPictureElement);
    }
    this.syncPipUi();
  }

  private syncFullscreenButton(): void {
    this.stage?.classList.toggle('is-fullscreen', this.isFullscreen);
    if (!this.fsBtnRef) return;
    this.fsBtnRef.replaceChildren(
      this.isFullscreen ? PLAYER_ICONS.fullscreenExit() : PLAYER_ICONS.fullscreenEnter(),
    );
    this.fsBtnRef.setAttribute('aria-label', this.isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen');
    this.fsBtnRef.setAttribute('aria-pressed', String(this.isFullscreen));
    this.fsBtnRef.title = this.isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)';
  }

  private syncPipUi(): void {
    this.stage?.classList.toggle('is-pip-mode', this.isPip);
    document.documentElement.classList.toggle('onair-pip-active', this.isPip);
    document.body.classList.toggle('onair-pip-active', this.isPip);
    if (this.isPip) {
      this.closePopoversFn?.();
    }
    if (!this.pipBtnRef) return;
    this.pipBtnRef.replaceChildren(this.isPip ? PLAYER_ICONS.pipExit() : PLAYER_ICONS.pipEnter());
    this.pipBtnRef.setAttribute(
      'aria-label',
      this.isPip ? 'Exit Picture-in-Picture' : 'Enter Picture-in-Picture',
    );
    this.pipBtnRef.setAttribute('aria-pressed', String(this.isPip));
    this.pipBtnRef.classList.toggle('is-active-feature', this.isPip);
    this.pipBtnRef.title = this.isPip ? 'Exit Picture-in-Picture (P)' : 'Picture-in-Picture (P)';
  }

  private mountPlayerUi(
    stage: HTMLElement,
    plan: ResolvedPlaybackPlan,
    isMockPreview = false,
  ): void {
    if (this.docPointerHandler) {
      document.removeEventListener('pointerdown', this.docPointerHandler);
      this.docPointerHandler = null;
    }
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler);
      this.keyHandler = null;
    }

    stage.replaceChildren();
    this.activePopover = null;
    applySubtitleStyleToDocument(this.subtitleStyle);

    const vttSubs = plan.subtitleTracks.filter((s) => Boolean(s.vttUrl));

    const video = document.createElement('video');
    video.className = 'onair-player-video';
    video.playsInline = true;
    // Avoid unnecessary CORS preflight stalls on direct play when no external WebVTT tracks exist.
    if (vttSubs.length > 0 || plan.isHls) {
      video.crossOrigin = 'anonymous';
    }
    video.preload = 'auto';
    if (plan.backdropUrl) {
      video.poster = plan.backdropUrl;
    }
    this.video = video;

    // Attach WebVTT subtitle tracks
    for (const sub of vttSubs) {
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.label = sub.label;
      track.srclang = sub.language || 'und';
      track.src = sub.vttUrl!;
      track.dataset.streamIndex = String(sub.index);
      if (plan.selectedSubtitleIndex === sub.index) {
        track.default = true;
      }
      video.appendChild(track);
    }

    // Centered cinema spinner ONLY for initial stream start & video buffering
    const { overlay, label } = this.createSpinnerOverlay('Starting stream…');
    this.spinnerOverlay = overlay;
    this.spinnerTextEl = label;
    this.setLoadingState(!isMockPreview, 'Starting stream…');

    // Bottom-right unobtrusive floating pill for subtitle loading & audio track switching
    const { pill: cornerPill, label: cornerLabel } = this.createCornerStatusPill();
    this.cornerStatusPill = cornerPill;
    this.cornerStatusTextEl = cornerLabel;

    // Minimal hover-only PiP overlay (shown ONLY when stage.is-pip-mode is active)
    const pipOverlay = el('div', 'onair-pip-overlay');
    const pipDragSurface = el('div', 'onair-pip-drag-surface');
    pipDragSurface.title = 'Drag to move floating window';
    pipDragSurface.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement | null)?.closest('button')) return;
      void window.__onAirDesktop?.startWindowDrag?.();
    });

    const pipControls = el('div', 'onair-pip-controls');

    const pipBackBtn = el('button', 'onair-pip-btn');
    pipBackBtn.type = 'button';
    pipBackBtn.setAttribute('aria-label', 'Rewind 10 seconds');
    pipBackBtn.title = 'Rewind 10s (J / ←)';
    pipBackBtn.appendChild(PLAYER_ICONS.rewind10());
    pipBackBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      video.currentTime = Math.max(0, (video.currentTime || 0) - 10);
      this.sendProgress();
    });

    const pipPlayBtn = el('button', 'onair-pip-btn is-primary');
    pipPlayBtn.type = 'button';
    pipPlayBtn.setAttribute('aria-label', 'Pause');
    pipPlayBtn.appendChild(PLAYER_ICONS.pause(16));
    this.pipPlayBtnRef = pipPlayBtn;

    const pipFwdBtn = el('button', 'onair-pip-btn');
    pipFwdBtn.type = 'button';
    pipFwdBtn.setAttribute('aria-label', 'Forward 30 seconds');
    pipFwdBtn.title = 'Forward 30s (L / →)';
    pipFwdBtn.appendChild(PLAYER_ICONS.forward30());
    pipFwdBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const maxT = Number.isFinite(video.duration) ? video.duration : totalSecondsInit;
      const curT = video.currentTime || 0;
      video.currentTime = Math.min(maxT || curT + 30, curT + 30);
      this.sendProgress();
    });

    let pipSubBtn: HTMLButtonElement | null = null;
    let togglePipSubtitles: (() => void) | null = null;
    if (vttSubs.length > 0) {
      pipSubBtn = el('button', 'onair-pip-btn');
      pipSubBtn.type = 'button';
      pipSubBtn.setAttribute('aria-label', 'Toggle subtitles');
      pipSubBtn.title = 'Toggle subtitles (C)';
      pipSubBtn.appendChild(PLAYER_ICONS.subtitles());
      pipSubBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePipSubtitles?.();
      });
    }

    const pipExitBtn = el('button', 'onair-pip-btn');
    pipExitBtn.type = 'button';
    pipExitBtn.setAttribute('aria-label', 'Return to full window');
    pipExitBtn.title = 'Return to full window (P)';
    pipExitBtn.appendChild(PLAYER_ICONS.pipExit());
    pipExitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.setPipState(false);
    });

    const pipCloseBtn = el('button', 'onair-pip-btn');
    pipCloseBtn.type = 'button';
    pipCloseBtn.setAttribute('aria-label', 'Close player');
    pipCloseBtn.title = 'Close player';
    pipCloseBtn.appendChild(PLAYER_ICONS.close(15));
    pipCloseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.close();
    });

    if (pipSubBtn) {
      pipControls.append(pipBackBtn, pipPlayBtn, pipFwdBtn, pipSubBtn, pipExitBtn, pipCloseBtn);
    } else {
      pipControls.append(pipBackBtn, pipPlayBtn, pipFwdBtn, pipExitBtn, pipCloseBtn);
    }
    pipOverlay.append(pipDragSurface, pipControls);

    // Top HUD
    const topHud = el('div', 'onair-player-hud-top');
    const backBtn = el('button', 'onair-cinema-btn onair-cinema-back-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('aria-label', 'Close player');
    backBtn.title = 'Back to On Air';
    backBtn.append(PLAYER_ICONS.back(), el('span', '', 'Back'));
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

    // Bottom transport HUD
    const bottomHud = el('div', 'onair-player-hud-bottom');

    const scrubRow = el('div', 'onair-player-scrub-row');
    const totalSecondsInit = plan.runTimeTicks > 0 ? plan.runTimeTicks / TICKS_PER_SECOND : 0;
    const initialSec = Math.floor(plan.startPositionTicks / TICKS_PER_SECOND);
    const currentTimeEl = el('span', 'onair-player-time', formatTimeClock(initialSec));
    const durationEl = el('span', 'onair-player-time is-end', formatTimeClock(totalSecondsInit));

    const scrubInput = document.createElement('input');
    scrubInput.type = 'range';
    scrubInput.className = 'onair-player-scrubber';
    scrubInput.min = '0';
    scrubInput.max = String(Math.max(1, Math.floor(totalSecondsInit)));
    scrubInput.step = '1';
    scrubInput.value = String(initialSec);
    scrubInput.setAttribute('aria-label', 'Seek video position');

    const syncScrubFill = (cur: number, maxVal: number) => {
      const pct = maxVal > 0 ? Math.max(0, Math.min(100, (cur / maxVal) * 100)) : 0;
      scrubInput.style.setProperty('--scrub-pct', `${pct.toFixed(2)}%`);
    };
    syncScrubFill(initialSec, Math.max(1, Math.floor(totalSecondsInit)));

    let isScrubbing = false;
    scrubInput.addEventListener('pointerdown', () => {
      isScrubbing = true;
    });
    scrubInput.addEventListener('input', () => {
      const val = Number(scrubInput.value);
      currentTimeEl.textContent = formatTimeClock(val);
      syncScrubFill(val, Number(scrubInput.max));
    });
    scrubInput.addEventListener('change', () => {
      isScrubbing = false;
      const target = Number(scrubInput.value);
      video.currentTime = target;
      syncScrubFill(target, Number(scrubInput.max));
      this.sendProgress();
    });

    scrubRow.append(currentTimeEl, scrubInput, durationEl);

    const controlsRow = el('div', 'onair-player-controls-row');
    const leftCtrls = el('div', 'onair-player-ctrl-group');
    const rightCtrls = el('div', 'onair-player-ctrl-group is-right');

    // Play / Pause circular icon button
    const playPauseBtn = el('button', 'onair-cinema-play-btn');
    playPauseBtn.type = 'button';
    playPauseBtn.setAttribute('aria-label', 'Pause');
    playPauseBtn.title = 'Play / Pause (Space)';
    playPauseBtn.appendChild(PLAYER_ICONS.pause(20));

    // Rewind 10s
    const skipBackBtn = el('button', 'onair-cinema-icon-btn');
    skipBackBtn.type = 'button';
    skipBackBtn.setAttribute('aria-label', 'Rewind 10 seconds');
    skipBackBtn.title = 'Rewind 10s (J / ←)';
    skipBackBtn.appendChild(PLAYER_ICONS.rewind10());
    skipBackBtn.addEventListener('click', () => {
      video.currentTime = Math.max(0, video.currentTime - 10);
      this.sendProgress();
    });

    // Forward 30s
    const skipFwdBtn = el('button', 'onair-cinema-icon-btn');
    skipFwdBtn.type = 'button';
    skipFwdBtn.setAttribute('aria-label', 'Forward 30 seconds');
    skipFwdBtn.title = 'Forward 30s (L / →)';
    skipFwdBtn.appendChild(PLAYER_ICONS.forward30());
    skipFwdBtn.addEventListener('click', () => {
      const maxT = Number.isFinite(video.duration) ? video.duration : totalSecondsInit;
      video.currentTime = Math.min(maxT || video.currentTime + 30, video.currentTime + 30);
      this.sendProgress();
    });

    // Volume cluster
    const volCluster = el('div', 'onair-player-vol-cluster');
    const muteBtn = el('button', 'onair-cinema-icon-btn');
    muteBtn.type = 'button';
    muteBtn.setAttribute('aria-label', 'Mute');
    muteBtn.title = 'Mute (M)';

    const volInput = document.createElement('input');
    volInput.type = 'range';
    volInput.className = 'onair-player-volume';
    volInput.min = '0';
    volInput.max = '1';
    volInput.step = '0.02';
    volInput.value = '1';
    volInput.setAttribute('aria-label', 'Volume');

    const syncVolumeUi = () => {
      const muted = video.muted || video.volume === 0;
      const effVol = muted ? 0 : video.volume;
      muteBtn.replaceChildren(
        muted
          ? PLAYER_ICONS.volumeMuted()
          : effVol < 0.5
            ? PLAYER_ICONS.volumeLow()
            : PLAYER_ICONS.volumeHigh(),
      );
      muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
      muteBtn.setAttribute('aria-pressed', String(muted));
      volInput.value = String(effVol);
      volInput.style.setProperty('--vol-pct', `${Math.round(effVol * 100)}%`);
    };

    muteBtn.addEventListener('click', () => {
      video.muted = !video.muted;
      if (!video.muted && video.volume === 0) {
        video.volume = 0.7;
      }
      syncVolumeUi();
    });
    volInput.addEventListener('input', () => {
      video.volume = Number(volInput.value);
      video.muted = video.volume === 0;
      syncVolumeUi();
    });
    syncVolumeUi();
    volCluster.append(muteBtn, volInput);

    leftCtrls.append(playPauseBtn, skipBackBtn, skipFwdBtn, volCluster);

    // Popover registry
    const popovers = new Map<PopoverKind, { trigger: HTMLButtonElement; panel: HTMLElement }>();

    const closeAllPopovers = () => {
      for (const [, entry] of popovers) {
        entry.panel.classList.remove('is-open');
        entry.panel.hidden = true;
        entry.trigger.setAttribute('aria-expanded', 'false');
        entry.trigger.classList.remove('is-open');
      }
      this.activePopover = null;
      stage.classList.remove('is-popover-open');
      if (!video.paused) {
        this.scheduleHudAutoHide(stage);
      }
    };
    this.closePopoversFn = closeAllPopovers;

    const togglePopover = (kind: PopoverKind) => {
      const target = popovers.get(kind);
      if (!target) return;
      const willOpen = this.activePopover !== kind;
      closeAllPopovers();
      if (willOpen) {
        this.activePopover = kind;
        target.panel.hidden = false;
        target.panel.classList.add('is-open');
        target.trigger.setAttribute('aria-expanded', 'true');
        target.trigger.classList.add('is-open');
        stage.classList.add('is-popover-open', 'is-hud-visible');
        this.clearHudTimer();
      }
    };

    this.docPointerHandler = (e: PointerEvent) => {
      if (!this.activePopover) return;
      const entry = popovers.get(this.activePopover);
      if (!entry) return;
      const targetNode = e.target as Node | null;
      if (targetNode && (entry.panel.contains(targetNode) || entry.trigger.contains(targetNode))) {
        return;
      }
      closeAllPopovers();
    };
    document.addEventListener('pointerdown', this.docPointerHandler);

    // 1. Audio track popover button
    if (plan.audioTracks.length > 0) {
      const audioAnchor = el('div', 'onair-player-popover-anchor');
      const audioBtn = el('button', 'onair-cinema-icon-btn');
      audioBtn.type = 'button';
      audioBtn.setAttribute('aria-label', 'Audio tracks');
      audioBtn.setAttribute('aria-expanded', 'false');
      audioBtn.title = 'Audio Track';
      audioBtn.appendChild(PLAYER_ICONS.audioTrack());

      const audioPanel = el('div', 'onair-player-popover');
      audioPanel.hidden = true;
      audioPanel.setAttribute('role', 'region');
      audioPanel.setAttribute('aria-label', 'Audio tracks');
      audioPanel.appendChild(el('div', 'onair-player-popover-title', 'Audio Track'));

      const audioList = el('div', 'onair-player-popover-list');
      for (const track of plan.audioTracks) {
        const isSelected = plan.selectedAudioIndex === track.index;
        const itemBtn = el('button', `onair-player-menu-item${isSelected ? ' is-selected' : ''}`);
        itemBtn.type = 'button';
        itemBtn.setAttribute('aria-pressed', String(isSelected));

        const checkSlot = el('span', 'onair-menu-check-slot');
        if (isSelected) checkSlot.appendChild(PLAYER_ICONS.check());

        const textWrap = el('span', 'onair-menu-item-text');
        textWrap.appendChild(el('span', 'onair-menu-item-label', track.label));
        if (track.codec) {
          textWrap.appendChild(el('span', 'onair-menu-item-sub', track.codec.toUpperCase()));
        }

        itemBtn.append(checkSlot, textWrap);
        itemBtn.addEventListener('click', () => {
          closeAllPopovers();
          if (this.currentPlan?.selectedAudioIndex === track.index) return;
          if (this.session) {
            const resumeTicks = Math.floor((video.currentTime || 0) * TICKS_PER_SECOND);
            void this.switchAudioTrack(stage, track.index, resumeTicks);
          }
        });
        audioList.appendChild(itemBtn);
      }
      audioPanel.appendChild(audioList);
      audioBtn.addEventListener('click', () => togglePopover('audio'));

      audioAnchor.append(audioBtn, audioPanel);
      rightCtrls.appendChild(audioAnchor);
      popovers.set('audio', { trigger: audioBtn, panel: audioPanel });
    }

    // 2. Subtitles (CC) & Subtitle Styling 2-tab popover
    {
      const subAnchor = el('div', 'onair-player-popover-anchor');
      const subBtn = el('button', 'onair-cinema-icon-btn');
      subBtn.type = 'button';
      subBtn.setAttribute('aria-label', 'Subtitles and caption styling');
      subBtn.setAttribute('aria-expanded', 'false');
      subBtn.title = 'Subtitles & Style (C)';
      subBtn.appendChild(PLAYER_ICONS.subtitles());

      const subPanel = el('div', 'onair-player-popover onair-player-sub-popover');
      subPanel.hidden = true;
      subPanel.setAttribute('role', 'region');
      subPanel.setAttribute('aria-label', 'Subtitles and caption styling');

      const tabBar = el('div', 'onair-sub-popover-tabs');
      tabBar.setAttribute('role', 'tablist');
      const tracksTabBtn = el('button', 'onair-sub-tab is-active', 'Tracks');
      tracksTabBtn.type = 'button';
      tracksTabBtn.setAttribute('role', 'tab');
      tracksTabBtn.setAttribute('aria-selected', 'true');

      const styleTabBtn = el('button', 'onair-sub-tab', 'Style');
      styleTabBtn.type = 'button';
      styleTabBtn.setAttribute('role', 'tab');
      styleTabBtn.setAttribute('aria-selected', 'false');
      tabBar.append(tracksTabBtn, styleTabBtn);

      const tracksPane = el('div', 'onair-sub-pane');
      const stylePane = el('div', 'onair-sub-pane is-hidden');

      const switchSubTab = (tab: 'tracks' | 'style') => {
        tracksTabBtn.classList.toggle('is-active', tab === 'tracks');
        tracksTabBtn.setAttribute('aria-selected', String(tab === 'tracks'));
        styleTabBtn.classList.toggle('is-active', tab === 'style');
        styleTabBtn.setAttribute('aria-selected', String(tab === 'style'));
        tracksPane.classList.toggle('is-hidden', tab !== 'tracks');
        stylePane.classList.toggle('is-hidden', tab !== 'style');
      };
      tracksTabBtn.addEventListener('click', () => switchSubTab('tracks'));
      styleTabBtn.addEventListener('click', () => switchSubTab('style'));

      const subList = el('div', 'onair-player-popover-list');
      const trackButtons = new Map<string, HTMLButtonElement>();
      let lastNonOffSubKey = String(
        plan.selectedSubtitleIndex !== null &&
          vttSubs.some((s) => s.index === plan.selectedSubtitleIndex)
          ? plan.selectedSubtitleIndex
          : (vttSubs.find((s) => s.isDefault)?.index ?? vttSubs[0]?.index ?? 'off'),
      );

      const applySubtitleSelection = (wanted: string, showLoadFeedback = false) => {
        const trackEls = video.querySelectorAll('track');
        const textTracks = video.textTracks;
        let matchingTrackEl: HTMLTrackElement | null = null;

        for (let i = 0; i < textTracks.length; i++) {
          const trackEl = trackEls[i];
          const isMatch = wanted !== 'off' && trackEl?.dataset.streamIndex === wanted;
          textTracks[i].mode = isMatch ? 'showing' : 'disabled';
          if (isMatch) matchingTrackEl = trackEl;
        }

        if (this.currentPlan) {
          this.currentPlan.selectedSubtitleIndex = wanted === 'off' ? null : Number(wanted);
        }

        if (wanted !== 'off') {
          lastNonOffSubKey = wanted;
        }

        const subsOn = wanted !== 'off';
        subBtn.classList.toggle('is-active-feature', subsOn);
        if (pipSubBtn) {
          pipSubBtn.classList.toggle('is-active', subsOn);
          pipSubBtn.setAttribute('aria-pressed', String(subsOn));
          pipSubBtn.title = subsOn ? 'Turn subtitles off (C)' : 'Turn subtitles on (C)';
          pipSubBtn.setAttribute('aria-label', subsOn ? 'Turn subtitles off' : 'Turn subtitles on');
        }

        for (const [key, btn] of trackButtons) {
          const active = key === wanted;
          btn.classList.toggle('is-selected', active);
          btn.setAttribute('aria-pressed', String(active));
          const slot = btn.querySelector('.onair-menu-check-slot');
          if (slot) {
            slot.replaceChildren(...(active ? [PLAYER_ICONS.check()] : []));
          }
        }

        // Show subtle bottom-right pill (NOT center spinner) while subtitles load!
        if (showLoadFeedback && matchingTrackEl && matchingTrackEl.readyState < 2) {
          this.setCornerStatus(true, 'Loading subtitles…');
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            this.setCornerStatus(false);
          };
          matchingTrackEl.addEventListener('load', finish, { once: true });
          matchingTrackEl.addEventListener('error', finish, { once: true });
          window.setTimeout(finish, 2400);
        } else if (wanted === 'off') {
          this.setCornerStatus(false);
        }
      };

      const addSubRow = (key: string, labelText: string, subText?: string) => {
        const itemBtn = el('button', 'onair-player-menu-item');
        itemBtn.type = 'button';
        const checkSlot = el('span', 'onair-menu-check-slot');
        const textWrap = el('span', 'onair-menu-item-text');
        textWrap.appendChild(el('span', 'onair-menu-item-label', labelText));
        if (subText) textWrap.appendChild(el('span', 'onair-menu-item-sub', subText));
        itemBtn.append(checkSlot, textWrap);
        itemBtn.addEventListener('click', () => {
          applySubtitleSelection(key, key !== 'off');
          closeAllPopovers();
        });
        trackButtons.set(key, itemBtn);
        subList.appendChild(itemBtn);
      };

      addSubRow('off', 'Off');
      for (const sub of vttSubs) {
        addSubRow(
          String(sub.index),
          sub.label,
          sub.language ? sub.language.toUpperCase() : undefined,
        );
      }

      tracksPane.appendChild(subList);
      if (vttSubs.length === 0) {
        tracksPane.appendChild(
          el('p', 'onair-sub-empty-note', 'No external text subtitle tracks available for this video.'),
        );
      }

      const initialSubKey =
        plan.selectedSubtitleIndex !== null &&
        vttSubs.some((s) => s.index === plan.selectedSubtitleIndex)
          ? String(plan.selectedSubtitleIndex)
          : 'off';
      togglePipSubtitles = () => {
        const isCurrentlyOn =
          this.currentPlan?.selectedSubtitleIndex !== null &&
          this.currentPlan?.selectedSubtitleIndex !== undefined;
        if (isCurrentlyOn) {
          applySubtitleSelection('off', false);
        } else if (lastNonOffSubKey !== 'off') {
          applySubtitleSelection(lastNonOffSubKey, true);
        }
      };
      window.setTimeout(() => applySubtitleSelection(initialSubKey, false), 120);

      // Subtitle Style editor + live stroked preview
      const previewBox = el('div', 'onair-sub-style-preview');
      const previewSample = el('span', 'onair-sub-style-sample', 'The broadcast begins tonight.');
      previewBox.appendChild(previewSample);

      const syncStylePreview = () => {
        const st = this.subtitleStyle;
        const sizeMap: Record<SubtitleFontSize, string> = {
          small: '12px',
          medium: '14.5px',
          large: '17.5px',
          xlarge: '20.5px',
        };
        const bgRules = getSubtitleBackgroundRules(
          st.background,
          st.borderStyle ?? 'medium',
          st.borderColor ?? 'black',
        );
        previewSample.style.fontSize = sizeMap[st.size];
        previewSample.style.color = SUBTITLE_COLOR_CSS[st.color];
        previewSample.style.fontFamily = SUBTITLE_FONT_CSS[st.font];
        previewSample.style.backgroundColor = bgRules.backgroundColor;
        previewSample.style.textShadow = bgRules.textShadow;
        previewSample.style.setProperty('-webkit-text-stroke', bgRules.webkitTextStroke);
        previewSample.style.setProperty('paint-order', 'stroke fill');
      };

      const updateStyle = (patch: Partial<SubtitleStylePreferences>) => {
        this.subtitleStyle = { ...this.subtitleStyle, ...patch };
        applySubtitleStyleToDocument(this.subtitleStyle);
        syncStylePreview();
        this.callbacks.onSubtitleStyleChanged?.({ ...this.subtitleStyle });
      };

      const buildStyleRow = <T extends string>(
        rowLabel: string,
        currentValue: () => T,
        options: Array<{ value: T; label: string; swatch?: string }>,
        onPick: (v: T) => void,
      ): HTMLElement => {
        const row = el('div', 'onair-sub-style-row');
        row.appendChild(el('span', 'onair-sub-style-label', rowLabel));
        const group = el('div', 'onair-sub-chip-group');
        const buttons: Array<{ value: T; btn: HTMLButtonElement }> = [];

        const syncButtons = () => {
          const active = currentValue();
          for (const item of buttons) {
            const isSel = item.value === active;
            item.btn.classList.toggle('is-active', isSel);
            item.btn.setAttribute('aria-pressed', String(isSel));
          }
        };

        for (const opt of options) {
          const btn = el('button', 'onair-sub-chip');
          btn.type = 'button';
          if (opt.swatch) {
            const sw = el('span', 'onair-sub-swatch');
            sw.style.backgroundColor = opt.swatch;
            sw.setAttribute('aria-hidden', 'true');
            btn.appendChild(sw);
          }
          btn.appendChild(el('span', '', opt.label));
          btn.addEventListener('click', () => {
            onPick(opt.value);
            syncButtons();
          });
          buttons.push({ value: opt.value, btn });
          group.appendChild(btn);
        }
        syncButtons();
        row.appendChild(group);
        return row;
      };

      stylePane.append(
        previewBox,
        buildStyleRow<SubtitleFontSize>(
          'Size',
          () => this.subtitleStyle.size,
          [
            { value: 'small', label: 'S' },
            { value: 'medium', label: 'M' },
            { value: 'large', label: 'L' },
            { value: 'xlarge', label: 'XL' },
          ],
          (size) => updateStyle({ size }),
        ),
        buildStyleRow<SubtitleColor>(
          'Color',
          () => this.subtitleStyle.color,
          [
            { value: 'white', label: 'White', swatch: '#ffffff' },
            { value: 'cream', label: 'Cream', swatch: '#f4f0e6' },
            { value: 'yellow', label: 'Yellow', swatch: '#ffe45e' },
          ],
          (color) => updateStyle({ color }),
        ),
        buildStyleRow<SubtitleBackground>(
          'Backdrop',
          () => this.subtitleStyle.background,
          [
            { value: 'outline', label: 'None' },
            { value: 'translucent', label: 'Glass' },
            { value: 'solid', label: 'Solid' },
          ],
          (background) => updateStyle({ background }),
        ),
        buildStyleRow<SubtitleBorderStyle>(
          'Border',
          () => this.subtitleStyle.borderStyle ?? 'medium',
          [
            { value: 'none', label: 'None' },
            { value: 'thin', label: 'Thin' },
            { value: 'medium', label: 'Med' },
            { value: 'thick', label: 'Thick' },
          ],
          (borderStyle) => updateStyle({ borderStyle }),
        ),
        buildStyleRow<SubtitleBorderColor>(
          'Border Color',
          () => this.subtitleStyle.borderColor ?? 'black',
          [
            { value: 'black', label: 'Black', swatch: '#000000' },
            { value: 'dark', label: 'Dark', swatch: '#2c2824' },
            { value: 'none', label: 'None' },
          ],
          (borderColor) => updateStyle({ borderColor }),
        ),
        buildStyleRow<SubtitleFontFamily>(
          'Font',
          () => this.subtitleStyle.font,
          [
            { value: 'sans', label: 'Sans' },
            { value: 'serif', label: 'Serif' },
          ],
          (font) => updateStyle({ font }),
        ),
        buildStyleRow<SubtitleBottomOffset>(
          'Position',
          () => this.subtitleStyle.bottomOffset,
          [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
          ],
          (bottomOffset) => updateStyle({ bottomOffset }),
        ),
      );
      syncStylePreview();

      subPanel.append(tabBar, tracksPane, stylePane);
      subBtn.addEventListener('click', () => togglePopover('subtitles'));
      subAnchor.append(subBtn, subPanel);
      rightCtrls.appendChild(subAnchor);
      popovers.set('subtitles', { trigger: subBtn, panel: subPanel });
    }

    // 3. Playback Speed popover button
    {
      const speedAnchor = el('div', 'onair-player-popover-anchor');
      const speedBtn = el('button', 'onair-cinema-icon-btn onair-cinema-speed-btn');
      speedBtn.type = 'button';
      speedBtn.setAttribute('aria-label', 'Playback speed');
      speedBtn.setAttribute('aria-expanded', 'false');
      speedBtn.title = 'Playback Speed';
      const speedLabel = el('span', 'onair-speed-chip-text', '1×');
      speedBtn.append(PLAYER_ICONS.speed(), speedLabel);

      const speedPanel = el('div', 'onair-player-popover onair-player-speed-popover');
      speedPanel.hidden = true;
      speedPanel.setAttribute('role', 'region');
      speedPanel.setAttribute('aria-label', 'Playback speed');
      speedPanel.appendChild(el('div', 'onair-player-popover-title', 'Playback Speed'));

      const speedList = el('div', 'onair-player-popover-list');
      const speedButtons = new Map<number, HTMLButtonElement>();

      const applySpeed = (rate: number) => {
        video.playbackRate = rate;
        speedLabel.textContent = `${rate}×`;
        speedBtn.classList.toggle('is-active-feature', rate !== 1);
        for (const [r, btn] of speedButtons) {
          const isSel = r === rate;
          btn.classList.toggle('is-selected', isSel);
          btn.setAttribute('aria-pressed', String(isSel));
          const slot = btn.querySelector('.onair-menu-check-slot');
          if (slot) slot.replaceChildren(...(isSel ? [PLAYER_ICONS.check()] : []));
        }
      };

      for (const rate of PLAYBACK_SPEEDS) {
        const itemBtn = el('button', 'onair-player-menu-item');
        itemBtn.type = 'button';
        const checkSlot = el('span', 'onair-menu-check-slot');
        const labelSpan = el('span', 'onair-menu-item-label', rate === 1 ? '1× (Normal)' : `${rate}×`);
        itemBtn.append(checkSlot, labelSpan);
        itemBtn.addEventListener('click', () => {
          applySpeed(rate);
          closeAllPopovers();
        });
        speedButtons.set(rate, itemBtn);
        speedList.appendChild(itemBtn);
      }
      applySpeed(1);

      speedPanel.appendChild(speedList);
      speedBtn.addEventListener('click', () => togglePopover('speed'));
      speedAnchor.append(speedBtn, speedPanel);
      rightCtrls.appendChild(speedAnchor);
      popovers.set('speed', { trigger: speedBtn, panel: speedPanel });
    }

    // 4. Picture-in-Picture (PiP) icon button right next to Fullscreen
    const pipBtn = el('button', 'onair-cinema-icon-btn onair-cinema-pip-btn');
    pipBtn.type = 'button';
    this.pipBtnRef = pipBtn;
    this.syncPipUi();
    pipBtn.addEventListener('click', () => {
      void this.setPipState(!this.isPip);
    });
    rightCtrls.appendChild(pipBtn);

    // 5. Fullscreen icon button
    const fsBtn = el('button', 'onair-cinema-icon-btn');
    fsBtn.type = 'button';
    this.fsBtnRef = fsBtn;
    this.syncFullscreenButton();
    fsBtn.addEventListener('click', () => {
      void this.setFullscreenState(!this.isFullscreen);
    });
    rightCtrls.appendChild(fsBtn);

    controlsRow.append(leftCtrls, rightCtrls);
    bottomHud.append(scrubRow, controlsRow);

    stage.append(video, overlay, cornerPill, pipOverlay, topHud, bottomHud);

    const togglePlay = () => {
      if (this.activePopover) {
        closeAllPopovers();
        return;
      }
      if (video.paused) {
        void video.play();
      } else {
        video.pause();
      }
    };

    playPauseBtn.addEventListener('click', togglePlay);
    pipPlayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePlay();
    });
    video.addEventListener('click', () => {
      if (!this.isPip) {
        togglePlay();
      }
    });
    video.addEventListener('dblclick', () => {
      if (this.isPip) {
        void this.setPipState(false);
      } else {
        void this.setFullscreenState(!this.isFullscreen);
      }
    });

    const syncPlayIcon = (playing: boolean) => {
      playPauseBtn.replaceChildren(playing ? PLAYER_ICONS.pause(20) : PLAYER_ICONS.play(20));
      playPauseBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      if (this.pipPlayBtnRef) {
        this.pipPlayBtnRef.replaceChildren(
          playing ? PLAYER_ICONS.pause(16) : PLAYER_ICONS.play(16),
        );
        this.pipPlayBtnRef.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      }
    };

    let lastObservedTime = -1;
    const clearBufferingOverlay = () => {
      if (this.bufferingTimer !== null) {
        window.clearTimeout(this.bufferingTimer);
        this.bufferingTimer = null;
      }
      this.setLoadingState(false);
    };
    const scheduleBufferingOverlay = (delayMs = 350) => {
      if (video.paused || video.ended) {
        clearBufferingOverlay();
        return;
      }
      if (this.bufferingTimer !== null) {
        window.clearTimeout(this.bufferingTimer);
      }
      const snapshotTime = video.currentTime || 0;
      this.bufferingTimer = window.setTimeout(() => {
        this.bufferingTimer = null;
        if (video.paused || video.ended) return;
        const advanced = (video.currentTime || 0) > snapshotTime + 0.05;
        if (!advanced && video.readyState < 4) {
          this.setLoadingState(true, 'Buffering…');
        }
      }, delayMs);
    };

    video.addEventListener('play', () => {
      syncPlayIcon(true);
      this.scheduleHudAutoHide(stage);
      this.sendProgress();
    });
    video.addEventListener('pause', () => {
      syncPlayIcon(false);
      clearBufferingOverlay();
      stage.classList.add('is-hud-visible');
      this.clearHudTimer();
      this.sendProgress();
    });
    video.addEventListener('waiting', () => {
      scheduleBufferingOverlay(350);
    });
    video.addEventListener('stalled', () => {
      if (!video.paused && video.readyState < 3) {
        scheduleBufferingOverlay(450);
      }
    });
    video.addEventListener('seeking', () => {
      if (video.readyState < 3) {
        scheduleBufferingOverlay(250);
      }
    });
    video.addEventListener('playing', () => {
      clearBufferingOverlay();
    });
    video.addEventListener('canplay', () => {
      clearBufferingOverlay();
    });
    video.addEventListener('canplaythrough', () => {
      clearBufferingOverlay();
    });
    video.addEventListener('seeked', () => {
      if (video.readyState >= 2 || video.paused) {
        clearBufferingOverlay();
      }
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
      syncScrubFill(video.currentTime || 0, Number(scrubInput.max));
    });
    const initialStartSec = plan.startPositionTicks / TICKS_PER_SECOND;
    video.addEventListener('timeupdate', () => {
      const cur = video.currentTime || 0;
      if (!video.paused && lastObservedTime >= 0 && cur > lastObservedTime + 0.05) {
        clearBufferingOverlay();
      }
      lastObservedTime = cur;
      if (
        !isMockPreview &&
        !this.hasRetriedH264Fallback &&
        !video.paused &&
        video.readyState >= 2 &&
        video.videoWidth === 0 &&
        cur > initialStartSec + 2.5
      ) {
        this.hasRetriedH264Fallback = true;
        void this.fallbackToH264Transcode(stage, Math.floor(cur * TICKS_PER_SECOND));
        return;
      }
      if (isScrubbing) return;
      currentTimeEl.textContent = formatTimeClock(cur);
      scrubInput.value = String(Math.floor(cur));
      if (Number.isFinite(video.duration) && video.duration > 0) {
        scrubInput.max = String(Math.floor(video.duration));
        durationEl.textContent = formatTimeClock(video.duration);
      }
      syncScrubFill(cur, Number(scrubInput.max));
    });
    video.addEventListener('ended', () => {
      void this.close();
    });

    const bumpHud = () => {
      stage.classList.add('is-hud-visible');
      if (!video.paused && !this.activePopover) {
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
          video.currentTime = video.currentTime + 30;
          bumpHud();
          break;
        case 'f':
          e.preventDefault();
          void this.setFullscreenState(!this.isFullscreen);
          break;
        case 'p':
          e.preventDefault();
          void this.setPipState(!this.isPip);
          break;
        case 'm':
          e.preventDefault();
          video.muted = !video.muted;
          syncVolumeUi();
          bumpHud();
          break;
        case 'c':
          e.preventDefault();
          if (this.isPip) {
            togglePipSubtitles?.();
          } else {
            togglePopover('subtitles');
          }
          break;
        case 'escape':
          e.preventDefault();
          if (this.activePopover) {
            closeAllPopovers();
          } else if (this.isPip) {
            void this.setPipState(false);
          } else if (this.isFullscreen) {
            void this.setFullscreenState(false);
          } else {
            void this.close();
          }
          break;
      }
    };
    window.addEventListener('keydown', this.keyHandler);

    if (!isMockPreview) {
      this.attachStream(video, plan);
      if (this.session) {
        void reportPlaybackStart(this.session, plan, plan.startPositionTicks);
        if (this.progressTimer !== null) {
          window.clearInterval(this.progressTimer);
        }
        this.progressTimer = window.setInterval(() => this.sendProgress(), 10_000);
      }
    }
  }

  private attachStream(video: HTMLVideoElement, plan: ResolvedPlaybackPlan): void {
    this.destroyHls();
    if (plan.isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startFragPrefetch: true,
        maxBufferLength: 30,
        backBufferLength: 20,
        manifestLoadingTimeOut: 10000,
        startPosition: plan.startPositionTicks > 0 ? plan.startPositionTicks / TICKS_PER_SECOND : -1,
      });
      this.hls = hls;
      hls.loadSource(plan.streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        void video.play().catch(() => {
          this.setLoadingState(false);
        });
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal && data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          this.setLoadingState(true, 'Reconnecting stream…');
          hls.startLoad();
        } else if (data.fatal && data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          this.setLoadingState(true, 'Recovering stream…');
          hls.recoverMediaError();
        }
      });
    } else {
      video.src = plan.streamUrl;
      void video.play().catch(() => {
        this.setLoadingState(false);
      });
    }
  }

  private async fallbackToH264Transcode(
    stage: HTMLElement,
    resumeTicks: number,
  ): Promise<void> {
    if (!this.session || !this.currentPlan) return;
    const oldPlan = this.currentPlan;
    this.setCornerStatus(true, 'Switching to H.264 video…');
    this.destroyHls();
    try {
      const nextPlan = await requestPlaybackPlan(this.session, oldPlan.itemId, {
        startPositionTicks: resumeTicks,
        audioStreamIndex: oldPlan.selectedAudioIndex,
        subtitleStreamIndex: oldPlan.selectedSubtitleIndex,
        forceTranscode: true,
      });
      if (this.isClosing) return;
      this.currentPlan = nextPlan;
      this.mountPlayerUi(stage, nextPlan);
    } catch {
      this.setCornerStatus(false);
    }
  }

  private async switchAudioTrack(
    stage: HTMLElement,
    audioIndex: number,
    resumeTicks: number,
  ): Promise<void> {
    if (!this.session || !this.currentPlan) return;
    const oldPlan = this.currentPlan;
    // Unobtrusive bottom-right pill instead of blocking center of screen!
    this.setCornerStatus(true, 'Switching audio track…');
    this.destroyHls();
    try {
      const nextPlan = await requestPlaybackPlan(this.session, oldPlan.itemId, {
        startPositionTicks: resumeTicks,
        audioStreamIndex: audioIndex,
        subtitleStreamIndex: oldPlan.selectedSubtitleIndex,
        forceTranscode: true,
      });
      if (this.isClosing) return;
      this.currentPlan = nextPlan;
      this.mountPlayerUi(stage, nextPlan);
    } catch {
      this.setCornerStatus(false);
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
      if (this.video && !this.video.paused && !this.activePopover) {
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
    const videoEl = this.video;
    const finalTicks = videoEl ? Math.floor((videoEl.currentTime || 0) * TICKS_PER_SECOND) : 0;
    const completed = Boolean(
      (videoEl && (videoEl.ended || (videoEl.duration > 0 && videoEl.currentTime / videoEl.duration >= 0.9))) ||
        (plan && plan.runTimeTicks > 0 && finalTicks / plan.runTimeTicks >= 0.9),
    );

    this.closeInternal(true);

    if (session && plan) {
      const syncPromise = reportPlaybackStopped(session, plan, finalTicks);
      // Fire callback IMMEDIATELY (0ms) so UI marks completed items watched right away while backend sync finishes.
      this.callbacks.onPlaybackEndedOrClosed({ itemId: plan.itemId, completed, syncPromise });
      await syncPromise;
    }
  }

  private closeInternal(exitWindowModes: boolean): void {
    this.clearHudTimer();
    if (this.progressTimer !== null) {
      window.clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler);
      this.keyHandler = null;
    }
    if (this.fsChangeHandler) {
      document.removeEventListener('fullscreenchange', this.fsChangeHandler);
      this.fsChangeHandler = null;
    }
    if (this.docPointerHandler) {
      document.removeEventListener('pointerdown', this.docPointerHandler);
      this.docPointerHandler = null;
    }
    this.unsubHostFs?.();
    this.unsubHostFs = null;
    this.unsubHostPip?.();
    this.unsubHostPip = null;

    if (exitWindowModes) {
      if (this.isPip) {
        if (window.__onAirDesktop?.setPictureInPicture) {
          void window.__onAirDesktop.setPictureInPicture(false).catch(() => {});
        } else if (document.pictureInPictureElement) {
          void document.exitPictureInPicture().catch(() => {});
        }
      }
      if (this.isFullscreen && window.__onAirDesktop?.setFullscreen) {
        void window.__onAirDesktop.setFullscreen(false).catch(() => {});
      } else if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    }

    this.isFullscreen = false;
    this.isPip = false;
    document.documentElement.classList.remove('onair-pip-active');
    document.body.classList.remove('onair-pip-active');
    this.activePopover = null;
    this.fsBtnRef = null;
    this.pipBtnRef = null;
    this.pipPlayBtnRef = null;
    if (this.bufferingTimer !== null) {
      window.clearTimeout(this.bufferingTimer);
      this.bufferingTimer = null;
    }
    this.spinnerOverlay = null;
    this.spinnerTextEl = null;
    this.cornerStatusPill = null;
    this.cornerStatusTextEl = null;
    this.closePopoversFn = null;
    this.stage = null;

    this.destroyHls();
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
      this.video = null;
    }
    removeSubtitleStyleFromDocument();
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
