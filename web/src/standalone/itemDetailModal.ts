import { buildBackdropUrl, buildPosterUrl } from '../api/client';
import { DAY_PART_LABEL, formatDuration } from '../core/time';
import type { DayPlanItem } from '../core/types';
import { createPosterElement, dayPartIcon, el, ICONS } from '../ui/dom';
import {
  formatTimeClock,
  prefetchPlaybackPlan,
  setItemPlayedStatus,
  TICKS_PER_SECOND,
} from './playback';
import type { DesktopPlayerPreferences, StandaloneSession } from './types';

export interface ItemDetailCallbacks {
  onPlay: (itemId: string, opts?: { startPositionTicks?: number; forceExternal?: boolean }) => void;
  onWatchedToggled: () => void;
}

export class ItemDetailModal {
  private readonly callbacks: ItemDetailCallbacks;
  private dialog: HTMLDialogElement | null = null;

  constructor(callbacks: ItemDetailCallbacks) {
    this.callbacks = callbacks;
  }

  public open(
    session: StandaloneSession,
    playerPrefs: DesktopPlayerPreferences,
    item: DayPlanItem,
  ): void {
    this.close();

    const resumeTicks = !item.isCompleted ? (item.playbackPositionTicks ?? 0) : 0;
    const resumeSeconds = Math.floor(resumeTicks / TICKS_PER_SECOND);

    // Pre-negotiate PlaybackInfo immediately while the user reads details so Watch Now starts instantaneously.
    if (item.isAvailableInLibrary) {
      prefetchPlaybackPlan(session, item.itemId, { startPositionTicks: resumeTicks });
    }

    const dialog = document.createElement('dialog');
    dialog.className = 'onair-modal onair-detail-dialog';
    const titleId = `onair-detail-title-${Date.now()}`;
    dialog.setAttribute('aria-labelledby', titleId);
    this.dialog = dialog;

    const surface = el('div', 'onair-detail-surface');

    // Backdrop hero strip
    const backdropUrl = buildBackdropUrl(item.backdropItemId, item.backdropImageTag, 1080);
    const hero = el('div', 'onair-detail-hero');
    if (backdropUrl) {
      hero.style.backgroundImage = `url("${backdropUrl}")`;
    }
    const closeBtn = el('button', 'onair-detail-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close details');
    closeBtn.appendChild(ICONS.close(16));
    closeBtn.addEventListener('click', () => this.close());
    hero.appendChild(closeBtn);

    // Body layout: poster + info
    const body = el('div', 'onair-detail-body');
    const posterWrap = el('div', 'onair-detail-poster');
    const posterUrl = buildPosterUrl(item.imageItemId ?? item.itemId, item.imageTag, 320);
    if (posterUrl) {
      const img = document.createElement('img');
      img.src = posterUrl;
      img.alt = item.title;
      posterWrap.appendChild(img);
    } else {
      posterWrap.appendChild(
        createPosterElement(item.imageItemId ?? item.itemId, item.imageTag, item.title, '', 320),
      );
    }

    const info = el('div', 'onair-detail-info');

    const badgeRow = el('div', 'onair-detail-badges');
    const partBadge = el('span', 'onair-detail-chip');
    partBadge.append(
      item.kind === 'movie' ? ICONS.film(13) : dayPartIcon(item.dayPart, 13),
      el('span', '', item.kind === 'movie' ? 'Evening Movie' : DAY_PART_LABEL[item.dayPart]),
    );
    badgeRow.appendChild(partBadge);
    if (item.episodeCode) {
      badgeRow.appendChild(el('span', 'onair-detail-chip is-mono', item.episodeCode));
    }
    if (item.runtimeMinutes) {
      badgeRow.appendChild(el('span', 'onair-detail-chip is-mono', formatDuration(item.runtimeMinutes)));
    }
    if (item.isCompleted) {
      badgeRow.appendChild(el('span', 'onair-detail-chip is-ok', 'Watched'));
    }

    const titleEl = el('h1', 'onair-detail-title', item.title);
    titleEl.id = titleId;
    info.append(badgeRow, titleEl);

    if (item.subtitle) {
      info.appendChild(el('div', 'onair-detail-subtitle', item.subtitle));
    }

    if (resumeSeconds > 10 && (item.playbackProgressPercent ?? 0) > 0) {
      const resumeBarWrap = el('div', 'onair-detail-resume-wrap');
      const barTrack = el('div', 'onair-detail-resume-track');
      const fill = el('div', 'onair-detail-resume-fill');
      fill.style.width = `${Math.min(100, item.playbackProgressPercent ?? 0)}%`;
      barTrack.appendChild(fill);
      resumeBarWrap.append(
        barTrack,
        el(
          'span',
          'onair-detail-resume-label',
          `In progress · ${formatTimeClock(resumeSeconds)} (${item.playbackProgressPercent}%)`,
        ),
      );
      info.appendChild(resumeBarWrap);
    }

    if (item.overview) {
      info.appendChild(el('p', 'onair-detail-overview', item.overview));
    }

    // Actions
    const actions = el('div', 'onair-detail-actions');
    if (item.isAvailableInLibrary) {
      const externalLabel =
        playerPrefs.externalPreset === 'jmp' || playerPrefs.externalPreset === 'jellyfin-media-player'
          ? 'Jellyfin Media Player'
          : playerPrefs.externalPreset.toUpperCase();

      const primaryLabel =
        resumeSeconds > 10
          ? `Resume at ${formatTimeClock(resumeSeconds)}`
          : playerPrefs.mode === 'external'
            ? `Watch in ${externalLabel}`
            : 'Watch Now';

      const playBtn = el('button', 'onair-btn-primary onair-detail-play-btn');
      playBtn.type = 'button';
      playBtn.autofocus = true;
      playBtn.append(ICONS.playFilled(), el('span', '', primaryLabel));
      playBtn.addEventListener('click', () => {
        this.close();
        this.callbacks.onPlay(item.itemId, { startPositionTicks: resumeTicks });
      });
      actions.appendChild(playBtn);

      if (resumeSeconds > 10) {
        const startOverBtn = el('button', 'onair-btn-quiet', 'Start Over');
        startOverBtn.type = 'button';
        startOverBtn.addEventListener('click', () => {
          this.close();
          this.callbacks.onPlay(item.itemId, { startPositionTicks: 0 });
        });
        actions.appendChild(startOverBtn);
      }

      if (
        window.__onAirDesktop?.isNativeDesktop &&
        playerPrefs.mode === 'integrated' &&
        playerPrefs.externalExecutablePath
      ) {
        const extBtn = el('button', 'onair-btn-quiet', `Open in ${externalLabel}`);
        extBtn.type = 'button';
        extBtn.addEventListener('click', () => {
          this.close();
          this.callbacks.onPlay(item.itemId, { startPositionTicks: resumeTicks, forceExternal: true });
        });
        actions.appendChild(extBtn);
      }

      const watchToggleBtn = el(
        'button',
        'onair-btn-quiet',
        item.isCompleted ? 'Mark Unwatched' : 'Mark Watched',
      );
      watchToggleBtn.type = 'button';
      watchToggleBtn.addEventListener('click', async () => {
        watchToggleBtn.disabled = true;
        try {
          await setItemPlayedStatus(session, item.itemId, !item.isCompleted);
          this.close();
          this.callbacks.onWatchedToggled();
        } catch {
          watchToggleBtn.disabled = false;
        }
      });
      actions.appendChild(watchToggleBtn);
    } else {
      actions.appendChild(
        el(
          'span',
          'onair-detail-upcoming-note',
          `Not in Jellyfin library yet · Airs ${item.airDateLabel ?? 'soon'}`,
        ),
      );
    }

    info.appendChild(actions);
    body.append(posterWrap, info);
    surface.append(hero, body);
    dialog.appendChild(surface);

    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) this.close();
    });
    dialog.addEventListener('cancel', () => this.close());

    document.body.appendChild(dialog);
    dialog.showModal();
  }

  public close(): void {
    if (this.dialog) {
      if (this.dialog.open) this.dialog.close();
      this.dialog.remove();
      this.dialog = null;
    }
  }
}
