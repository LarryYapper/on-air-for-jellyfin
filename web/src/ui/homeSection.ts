import {
  onAirApi,
  openJellyfinItem,
  playJellyfinItem,
  setJellyfinItemPlayed,
} from '../api/client';
import { extractDominantColorFromUrl } from '../core/posterColor';
import { DAY_PART_LABEL, formatDuration } from '../core/time';
import type {
  DayPlanItem,
  DayPlanResponse,
  HomeSectionPosition,
  WaitingShowView,
} from '../core/types';
import { createPosterElement, dayPartIcon, el, ICONS } from './dom';

export interface HomeSectionCallbacks {
  onOpenTvPlanner: () => void;
  onOpenMoviePicker: () => void;
  onOpenSetupWizard: () => void;
  onDismissSetup: () => void;
  onOpenWaiting?: () => void;
  onRescheduleMovie?: (item: DayPlanItem) => void;
  onWaitingShowRestored?: (seriesId: string) => Promise<void> | void;
  onToggleItemWatched?: (item: DayPlanItem, nextCompleted: boolean) => Promise<void> | void;
}

const SECTION_ID = 'onair-home-section';

export class HomeSectionController {
  private selectedDay: 'today' | 'tomorrow' = 'today';
  private data: DayPlanResponse | null = null;
  private rootEl: HTMLElement | null = null;
  private mountedPosition: HomeSectionPosition | null = null;
  private lastRenderedData: DayPlanResponse | null = null;
  private lastRenderedDay: 'today' | 'tomorrow' | null = null;
  private readonly dismissedReadyIds = new Set<string>();
  private readonly restoredReadyIds = new Set<string>();
  private readonly restoringReadyIds = new Set<string>();
  private readonly callbacks: HomeSectionCallbacks;

  constructor(callbacks: HomeSectionCallbacks) {
    this.callbacks = callbacks;
  }

  public update(data: DayPlanResponse): void {
    this.data = data;
    this.renderIfMounted();
  }

  public resetToToday(): void {
    if (this.selectedDay !== 'today') {
      this.selectedDay = 'today';
      this.lastRenderedDay = null;
      this.renderIfMounted();
    }
  }

  public mountInto(homeContainer: HTMLElement): boolean {
    if (!this.data) {
      return false;
    }

    const needsSetup = Boolean(this.data.needsSetup);
    const visibleReadyShows = this.getVisibleReadyWaitingShows(this.data);
    const bothEmpty =
      this.data.today.items.length === 0 && this.data.tomorrow.items.length === 0;

    if (
      !needsSetup &&
      bothEmpty &&
      visibleReadyShows.length === 0 &&
      this.data.preferences.hideHomeWhenBothDaysEmpty
    ) {
      this.unmount();
      return false;
    }

    const desiredPos = this.data.preferences.homePosition;
    let section = homeContainer.querySelector<HTMLElement>(`#${SECTION_ID}`);
    let needsRender = false;
    if (!section) {
      section = el('section', 'verticalSection onair-home-section');
      section.id = SECTION_ID;
      this.insertAtPosition(homeContainer, section, desiredPos);
      this.mountedPosition = desiredPos;
      needsRender = true;
    } else if (this.mountedPosition !== desiredPos) {
      this.insertAtPosition(homeContainer, section, desiredPos);
      this.mountedPosition = desiredPos;
    }

    this.rootEl = section;
    if (
      needsRender ||
      section.childElementCount === 0 ||
      this.lastRenderedData !== this.data ||
      this.lastRenderedDay !== this.selectedDay
    ) {
      this.renderContents(section, this.data);
      this.lastRenderedData = this.data;
      this.lastRenderedDay = this.selectedDay;
    }
    return true;
  }

  public unmount(): void {
    const existing = document.getElementById(SECTION_ID);
    existing?.remove();
    this.rootEl = null;
    this.lastRenderedData = null;
    this.lastRenderedDay = null;
  }

  public renderIfMounted(): void {
    if (this.rootEl && this.rootEl.isConnected && this.data) {
      const parent = this.rootEl.parentElement;
      if (parent) {
        this.mountInto(parent);
      }
    }
  }

  private insertAtPosition(
    container: HTMLElement,
    section: HTMLElement,
    position: HomeSectionPosition,
  ): void {
    const children = Array.from(container.children).filter((c) => c.id !== SECTION_ID);

    if (position === 'top' || children.length === 0) {
      container.prepend(section);
      return;
    }

    if (position === 'afterContinueWatching') {
      const target = children[Math.min(1, children.length - 1)];
      target.insertAdjacentElement('afterend', section);
      return;
    }

    // Default: afterMyMedia (right after first verticalSection / .section0).
    const firstSection = container.querySelector('.section0') ?? children[0];
    if (firstSection && firstSection.parentElement === container) {
      firstSection.insertAdjacentElement('afterend', section);
    } else {
      container.prepend(section);
    }
  }

  private renderContents(section: HTMLElement, data: DayPlanResponse): void {
    section.replaceChildren();

    if (data.needsSetup) {
      section.classList.remove('onair-home-empty');
      section.classList.add('onair-home-setup-mode');
      this.renderSetupBanner(section, data);
      return;
    }

    section.classList.remove('onair-home-setup-mode');

    const activeSchedule = this.selectedDay === 'today' ? data.today : data.tomorrow;
    const isEmpty = activeSchedule.items.length === 0;
    section.classList.toggle('onair-home-empty', isEmpty);

    // Header bar
    const header = el('div', 'sectionTitleContainer onair-home-header');

    const leftGroup = el('div', 'onair-home-header-left');
    const titleEl = el('h2', 'sectionTitle sectionTitle-cards onair-home-title');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    titleEl.append(lamp, el('span', 'onair-home-title-text', 'On Air'));
    leftGroup.appendChild(titleEl);

    // Clean Today | Tomorrow segmented switcher
    const switcher = el('div', 'onair-day-switcher');
    switcher.setAttribute('role', 'tablist');
    switcher.setAttribute('aria-label', 'Watch plan day');

    const todayBtn = el('button', 'onair-seg-btn', 'Today');
    todayBtn.type = 'button';
    todayBtn.setAttribute('role', 'tab');
    todayBtn.setAttribute('aria-selected', String(this.selectedDay === 'today'));
    todayBtn.classList.toggle('is-active', this.selectedDay === 'today');
    todayBtn.addEventListener('click', () => {
      if (this.selectedDay !== 'today') {
        this.selectedDay = 'today';
        this.lastRenderedDay = 'today';
        this.renderContents(section, data);
      }
    });

    const tomorrowBtn = el('button', 'onair-seg-btn', 'Tomorrow');
    tomorrowBtn.type = 'button';
    tomorrowBtn.setAttribute('role', 'tab');
    tomorrowBtn.setAttribute('aria-selected', String(this.selectedDay === 'tomorrow'));
    tomorrowBtn.classList.toggle('is-active', this.selectedDay === 'tomorrow');
    tomorrowBtn.addEventListener('click', () => {
      if (this.selectedDay !== 'tomorrow') {
        this.selectedDay = 'tomorrow';
        this.lastRenderedDay = 'tomorrow';
        this.renderContents(section, data);
      }
    });

    switcher.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      this.selectedDay = this.selectedDay === 'today' ? 'tomorrow' : 'today';
      this.lastRenderedDay = this.selectedDay;
      this.renderContents(section, data);
      const nextBtn = section.querySelector<HTMLButtonElement>(
        this.selectedDay === 'today' ? '.onair-seg-btn:first-child' : '.onair-seg-btn:last-child',
      );
      nextBtn?.focus();
    });

    switcher.append(todayBtn, tomorrowBtn);
    leftGroup.appendChild(switcher);

    if (isEmpty) {
      const whisper = el(
        'span',
        'onair-empty-whisper',
        this.selectedDay === 'today' ? 'Nothing planned today' : 'Nothing planned tomorrow',
      );
      leftGroup.appendChild(whisper);
    }

    // Compact action icons on the right
    const rightGroup = el('div', 'onair-home-header-actions');

    const tvBtn = el('button', 'onair-icon-action');
    tvBtn.type = 'button';
    tvBtn.title = 'Weekly TV Planner';
    tvBtn.append(ICONS.calendarGrid(), el('span', 'onair-action-label', 'TV Plan'));
    if (data.waitingNewSeasonCount > 0) {
      const dot = el('span', 'onair-new-season-dot');
      dot.title = `${data.waitingNewSeasonCount} waiting show(s) have a new season available`;
      tvBtn.appendChild(dot);
    }
    tvBtn.addEventListener('click', () => this.callbacks.onOpenTvPlanner());

    const movieBtn = el('button', 'onair-icon-action');
    movieBtn.type = 'button';
    movieBtn.title = 'Movies';
    movieBtn.append(ICONS.film(), el('span', 'onair-action-label', 'Movies'));
    movieBtn.addEventListener('click', () => this.callbacks.onOpenMoviePicker());

    rightGroup.append(tvBtn, movieBtn);
    header.append(leftGroup, rightGroup);
    section.appendChild(header);

    const visibleReadyShows = this.getVisibleReadyWaitingShows(data);
    if (visibleReadyShows.length > 0) {
      section.appendChild(this.renderReadyWaitingBanner(section, data, visibleReadyShows));
    }

    if (isEmpty) {
      return;
    }

    // Poster row
    const scroller = el('div', 'onair-home-scroller');
    activeSchedule.items.forEach((item, idx) => {
      scroller.appendChild(
        this.renderCard(item, data.activeDayPart, this.selectedDay === 'today', idx < 4),
      );
    });
    section.appendChild(scroller);
  }

  private getVisibleReadyWaitingShows(data: DayPlanResponse): WaitingShowView[] {
    return (data.readyWaitingShows ?? []).filter(
      (s) => !this.dismissedReadyIds.has(s.seriesId) && !this.restoredReadyIds.has(s.seriesId),
    );
  }

  private renderReadyWaitingBanner(
    section: HTMLElement,
    data: DayPlanResponse,
    readyShows: readonly WaitingShowView[],
  ): HTMLElement {
    const banner = el('div', 'onair-ready-banner');
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'New season available');

    const handleRestore = async (show: WaitingShowView) => {
      if (this.restoringReadyIds.has(show.seriesId)) return;
      this.restoringReadyIds.add(show.seriesId);
      this.renderContents(section, data);
      try {
        await onAirApi.setShowStatus(show.seriesId, 'active');
        this.restoredReadyIds.add(show.seriesId);
        this.restoringReadyIds.delete(show.seriesId);
        this.renderContents(section, data);
        await this.callbacks.onWaitingShowRestored?.(show.seriesId);
      } catch (err) {
        console.warn('[On Air] Failed to restore waiting show:', err);
        this.restoringReadyIds.delete(show.seriesId);
        this.renderContents(section, data);
      }
    };

    const handleViewWaiting = () => {
      if (this.callbacks.onOpenWaiting) {
        this.callbacks.onOpenWaiting();
      } else {
        this.callbacks.onOpenTvPlanner();
      }
    };

    const handleDismiss = () => {
      for (const s of readyShows) {
        this.dismissedReadyIds.add(s.seriesId);
        void onAirApi
          .dismissWaitingAlert(s.seriesId, s.newEpisodeCode ?? s.nextEpisodeCode ?? null)
          .catch((err) => console.warn('[On Air] Failed to persist waiting alert dismissal:', err));
      }
      this.renderContents(section, data);
    };

    if (readyShows.length === 1) {
      const show = readyShows[0];
      const epCode = show.newEpisodeCode ?? show.nextEpisodeCode ?? null;
      const isRestoring = this.restoringReadyIds.has(show.seriesId);

      const main = el('div', 'onair-ready-banner-single');

      const poster = createPosterElement(
        show.seriesId,
        show.imageTag,
        show.title,
        'onair-ready-poster',
        120,
        'high',
      );

      const copy = el('div', 'onair-ready-copy');
      const kicker = el('div', 'onair-ready-kicker');
      const dot = el('span', 'onair-ready-dot');
      dot.setAttribute('aria-hidden', 'true');
      kicker.append(dot, el('span', '', 'New Season Available'));

      const titleRow = el('div', 'onair-ready-title-row');
      titleRow.appendChild(el('strong', 'onair-ready-title', show.title));
      if (epCode) {
        titleRow.appendChild(el('span', 'onair-ready-ep-badge', epCode));
      }

      const sub = el(
        'div',
        'onair-ready-sub',
        'Back from your Waiting shelf — restore to pick up right on your saved weekly slots.',
      );
      copy.append(kicker, titleRow, sub);

      const actions = el('div', 'onair-ready-actions');
      const restoreBtn = el(
        'button',
        'onair-btn-success onair-ready-restore-btn',
        isRestoring ? 'Restoring…' : 'Restore to Schedule',
      );
      restoreBtn.type = 'button';
      restoreBtn.disabled = isRestoring;
      restoreBtn.addEventListener('click', () => {
        void handleRestore(show);
      });

      const viewBtn = el('button', 'onair-btn-quiet onair-ready-view-btn', 'View Waiting');
      viewBtn.type = 'button';
      viewBtn.addEventListener('click', handleViewWaiting);

      const dismissBtn = el('button', 'onair-ready-dismiss-btn', 'Dismiss');
      dismissBtn.type = 'button';
      dismissBtn.title = 'Dismiss notification until a newer season arrives';
      dismissBtn.setAttribute('aria-label', 'Dismiss new season notification');
      dismissBtn.addEventListener('click', handleDismiss);

      actions.append(restoreBtn, viewBtn, dismissBtn);
      main.append(poster, copy, actions);
      banner.appendChild(main);
      return banner;
    }

    // Multiple shows ready: crisp editorial header + compact per-show rows
    const topBar = el('div', 'onair-ready-multi-head');
    const kicker = el('div', 'onair-ready-kicker');
    const dot = el('span', 'onair-ready-dot');
    dot.setAttribute('aria-hidden', 'true');
    kicker.append(
      dot,
      el('span', '', `New Season Available · ${readyShows.length} shows ready`),
    );

    const headActions = el('div', 'onair-ready-actions');
    const viewBtn = el('button', 'onair-btn-quiet onair-ready-view-btn', 'View Waiting');
    viewBtn.type = 'button';
    viewBtn.addEventListener('click', handleViewWaiting);

    const dismissBtn = el('button', 'onair-ready-dismiss-btn', 'Dismiss');
    dismissBtn.type = 'button';
    dismissBtn.title = 'Dismiss notifications until a newer season arrives';
    dismissBtn.setAttribute('aria-label', 'Dismiss new season notifications');
    dismissBtn.addEventListener('click', handleDismiss);

    headActions.append(viewBtn, dismissBtn);
    topBar.append(kicker, headActions);
    banner.appendChild(topBar);

    const list = el('div', 'onair-ready-multi-list');
    for (const show of readyShows) {
      const epCode = show.newEpisodeCode ?? show.nextEpisodeCode ?? null;
      const isRestoring = this.restoringReadyIds.has(show.seriesId);
      const row = el('div', 'onair-ready-multi-row');
      row.appendChild(
        createPosterElement(show.seriesId, show.imageTag, show.title, 'onair-ready-poster is-sm', 120, 'high'),
      );

      const titleRow = el('div', 'onair-ready-title-row');
      titleRow.appendChild(el('strong', 'onair-ready-title', show.title));
      if (epCode) {
        titleRow.appendChild(el('span', 'onair-ready-ep-badge', epCode));
      }

      const restoreBtn = el(
        'button',
        'onair-btn-success onair-ready-restore-btn',
        isRestoring ? 'Restoring…' : 'Restore to Schedule',
      );
      restoreBtn.type = 'button';
      restoreBtn.disabled = isRestoring;
      restoreBtn.addEventListener('click', () => {
        void handleRestore(show);
      });

      row.append(titleRow, restoreBtn);
      list.appendChild(row);
    }
    banner.appendChild(list);
    return banner;
  }

  private renderSetupBanner(section: HTMLElement, data: DayPlanResponse): void {
    const header = el('div', 'sectionTitleContainer onair-home-header');
    const leftGroup = el('div', 'onair-home-header-left');
    const titleEl = el('h2', 'sectionTitle sectionTitle-cards onair-home-title');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    titleEl.append(lamp, el('span', 'onair-home-title-text', 'On Air'));
    leftGroup.append(titleEl, el('span', 'onair-setup-live-tag', 'Ready for setup'));

    const rightGroup = el('div', 'onair-home-header-actions');
    const tvBtn = el('button', 'onair-icon-action');
    tvBtn.type = 'button';
    tvBtn.title = 'Open Empty Weekly Planner';
    tvBtn.append(ICONS.calendarGrid(), el('span', 'onair-action-label', 'TV Plan'));
    tvBtn.addEventListener('click', () => this.callbacks.onOpenTvPlanner());

    const dismissBtn = el('button', 'onair-icon-action onair-setup-dismiss-btn');
    dismissBtn.type = 'button';
    dismissBtn.title = 'Dismiss setup banner';
    dismissBtn.setAttribute('aria-label', 'Dismiss setup banner');
    dismissBtn.appendChild(ICONS.close());
    dismissBtn.addEventListener('click', () => this.callbacks.onDismissSetup());

    rightGroup.append(tvBtn, dismissBtn);
    header.append(leftGroup, rightGroup);
    section.appendChild(header);

    const card = el('div', 'onair-home-setup-card');

    const copy = el('div', 'onair-home-setup-copy');
    const headline = el('h3', 'onair-home-setup-headline', 'Tune your weekly watch schedule');
    const count = data.detectedWatchingCount ?? 0;
    const descText =
      count > 0
        ? `Found ${count} show${count === 1 ? '' : 's'} in your Continue Watching & Next Up. Assign weekly days, detect airing drops${data.isAdmin && !data.tmdbConfigured ? ', and connect TMDB' : ''} in under a minute.`
        : `Turn your library into a calm weekly broadcast — assign Morning, Afternoon, and Evening slots, track airing shows${data.isAdmin && !data.tmdbConfigured ? ', and optionally connect TMDB' : ''}.`;
    const desc = el('p', 'onair-home-setup-desc', descText);

    const pills = el('div', 'onair-home-setup-pills');
    if (count > 0) {
      pills.appendChild(el('span', 'onair-setup-pill is-accent', `${count} watching show${count === 1 ? '' : 's'} detected`));
    }
    if (data.tmdbConfigured) {
      pills.appendChild(el('span', 'onair-setup-pill is-ok', 'TMDB connected'));
    } else if (data.isAdmin) {
      pills.appendChild(el('span', 'onair-setup-pill', 'TMDB key: optional (Admin)'));
    }
    pills.appendChild(el('span', 'onair-setup-pill', 'Auto-spread + Waiting shelf'));

    copy.append(headline, desc, pills);

    const actions = el('div', 'onair-home-setup-actions');
    const startBtn = el('button', 'onair-btn-primary onair-setup-start-btn', 'Start Setup Wizard');
    startBtn.type = 'button';
    startBtn.addEventListener('click', () => this.callbacks.onOpenSetupWizard());

    const manualBtn = el('button', 'onair-btn-quiet', 'Open blank grid');
    manualBtn.type = 'button';
    manualBtn.addEventListener('click', () => this.callbacks.onOpenTvPlanner());

    actions.append(startBtn, manualBtn);
    card.append(copy, actions);
    section.appendChild(card);
  }

  private renderCard(
    item: DayPlanItem,
    activeDayPart: string,
    isTodayView: boolean,
    isAboveFold = false,
  ): HTMLElement {
    const card = el('article', 'onair-home-card');
    if (item.isCompleted) card.classList.add('is-completed');
    if (item.kind === 'movie') card.classList.add('is-movie');
    if (item.showMode === 'airing') card.classList.add('is-airing');
    if (!item.isAvailableInLibrary) card.classList.add('is-upcoming');

    const isCurrentWindow =
      isTodayView &&
      !item.isCompleted &&
      item.kind === 'episode' &&
      item.dayPart === activeDayPart;
    if (isCurrentWindow) {
      card.classList.add('is-active-window');
    }

    // Poster frame
    const posterWrap = el('div', 'onair-home-card-poster');
    posterWrap.setAttribute('role', 'button');
    posterWrap.tabIndex = 0;
    posterWrap.title = item.subtitle ? `${item.title} — ${item.subtitle}` : item.title;

    const poster = createPosterElement(
      item.imageItemId ?? item.itemId,
      item.imageTag,
      item.title,
      'onair-home-poster-img',
      300,
      isAboveFold ? 'high' : 'auto',
      item.externalPosterUrl,
    );
    posterWrap.appendChild(poster);

    // Visual time-of-day atmospheric emblem (Sunrise / Sun / Crescent Moon / Cinema Film — no uppercase text pill)
    const slotKey = item.kind === 'movie' ? 'movie' : item.dayPart;
    const emblemLabel = item.kind === 'movie'
      ? (isTodayView ? "Tonight's movie" : "Tomorrow's movie")
      : `${DAY_PART_LABEL[item.dayPart]}${isCurrentWindow ? ' · Now' : ''}`;
    const emblem = el('span', `onair-slot-emblem onair-slot-${slotKey}`);
    emblem.title = emblemLabel;
    emblem.setAttribute('aria-label', emblemLabel);
    if (isCurrentWindow) {
      emblem.classList.add('is-now');
    }
    emblem.appendChild(item.kind === 'movie' ? ICONS.film(13) : dayPartIcon(item.dayPart, 13));
    posterWrap.appendChild(emblem);

    // Top-right interactive Mark Watched / Unwatched toggle button on every playable card
    let watchBtn: HTMLButtonElement | null = null;
    if (item.isAvailableInLibrary) {
      watchBtn = el('button', `onair-watch-toggle-btn${item.isCompleted ? ' is-watched' : ''}`);
      watchBtn.type = 'button';
      watchBtn.title = item.isCompleted ? 'Mark as unwatched' : 'Mark as watched';
      watchBtn.setAttribute(
        'aria-label',
        item.isCompleted ? `Mark ${item.title} as unwatched` : `Mark ${item.title} as watched`,
      );
      watchBtn.setAttribute('aria-pressed', String(item.isCompleted));
      watchBtn.appendChild(ICONS.check());
      posterWrap.appendChild(watchBtn);

      // Below the Mark Watched button: Reschedule button for planned movies
      if (item.kind === 'movie') {
        const rescheduleBtn = el('button', 'onair-reschedule-btn');
        rescheduleBtn.type = 'button';
        rescheduleBtn.title = 'Reschedule movie';
        rescheduleBtn.setAttribute('aria-label', `Reschedule ${item.title}`);
        rescheduleBtn.appendChild(ICONS.calendarGrid(13));
        rescheduleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          if (this.callbacks.onRescheduleMovie) {
            this.callbacks.onRescheduleMovie(item);
          } else {
            this.callbacks.onOpenMoviePicker();
          }
        });
        posterWrap.appendChild(rescheduleBtn);
      }
    }

    // Airing accent pip (bottom-right so it never collides with the top-right hover checkmark)
    let airingPip: HTMLElement | null = null;
    if (item.showMode === 'airing') {
      airingPip = el('span', 'onair-airing-pip');
      airingPip.title = item.isAvailableInLibrary ? 'Airing episode' : `Airs ${item.airDateLabel ?? 'soon'}`;
      if (item.isCompleted) airingPip.hidden = true;
      posterWrap.appendChild(airingPip);
    }

    // Hover / focus / touch Play (or External Open) overlay button
    if (item.isExternal) {
      if (item.externalUrl) {
        const openExtBtn = el('button', 'onair-card-play-btn');
        openExtBtn.type = 'button';
        openExtBtn.title = `Open on ${item.externalService || 'External'}`;
        openExtBtn.setAttribute('aria-label', `Open ${item.title} on ${item.externalService || 'External'}`);
        openExtBtn.appendChild(ICONS.externalLink(18));
        openExtBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          playJellyfinItem(item.itemId, item);
        });
        posterWrap.appendChild(openExtBtn);
      }
    } else if (item.isAvailableInLibrary) {
      const playBtn = el('button', 'onair-card-play-btn');
      playBtn.type = 'button';
      playBtn.title = `Play ${item.title}`;
      playBtn.setAttribute('aria-label', `Play ${item.title}`);
      playBtn.appendChild(ICONS.playFilled());
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        playJellyfinItem(item.itemId, item);
      });
      posterWrap.appendChild(playBtn);
    } else {
      const upcomingTag = el('span', 'onair-upcoming-pill', 'Airs soon');
      posterWrap.appendChild(upcomingTag);
    }

    let progressTrack: HTMLElement | null = null;
    if (!item.isCompleted && (item.playbackProgressPercent ?? 0) > 0) {
      progressTrack = el('div', 'onair-card-progress');
      progressTrack.setAttribute('aria-label', `${item.playbackProgressPercent}% watched`);
      const track = el('div', 'onair-card-progress-track');
      const fill = el('span', 'onair-card-progress-fill');
      fill.style.width = `${Math.min(100, Math.max(6, item.playbackProgressPercent ?? 0))}%`;
      track.appendChild(fill);
      progressTrack.appendChild(track);
      posterWrap.appendChild(progressTrack);

      const posterUrl = poster instanceof HTMLImageElement ? poster.src : null;
      if (posterUrl) {
        void extractDominantColorFromUrl(posterUrl).then((dominantColor) => {
          if (dominantColor && fill.isConnected) {
            fill.style.backgroundColor = dominantColor;
          }
        });
      }
    }

    if (watchBtn) {
      const btnRef = watchBtn;
      const syncCardWatchedUi = (completed: boolean) => {
        card.classList.toggle('is-completed', completed);
        const nowActive =
          isTodayView &&
          !completed &&
          item.kind === 'episode' &&
          item.dayPart === activeDayPart;
        card.classList.toggle('is-active-window', nowActive);
        emblem.classList.toggle('is-now', nowActive);
        btnRef.classList.toggle('is-watched', completed);
        btnRef.title = completed ? 'Mark as unwatched' : 'Mark as watched';
        btnRef.setAttribute(
          'aria-label',
          completed ? `Mark ${item.title} as unwatched` : `Mark ${item.title} as watched`,
        );
        btnRef.setAttribute('aria-pressed', String(completed));
        if (airingPip) {
          airingPip.hidden = completed;
        }
        if (progressTrack) {
          progressTrack.hidden = completed || (item.playbackProgressPercent ?? 0) <= 0;
        }
      };

      btnRef.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();

        const prevCompleted = item.isCompleted;
        const prevTicks = item.playbackPositionTicks;
        const prevPct = item.playbackProgressPercent;
        const nextCompleted = !prevCompleted;

        // 0ms optimistic update: immediately reflect watched/unwatched state & clear progress.
        item.isCompleted = nextCompleted;
        item.playbackPositionTicks = 0;
        item.playbackProgressPercent = null;
        syncCardWatchedUi(nextCompleted);

        const commit = async () => {
          try {
            if (item.isExternal) {
              await onAirApi.setExternalShowWatched(item.seriesId ?? item.itemId, nextCompleted);
            } else if (this.callbacks.onToggleItemWatched) {
              await this.callbacks.onToggleItemWatched(item, nextCompleted);
            } else {
              await setJellyfinItemPlayed(item.itemId, nextCompleted);
            }
          } catch (err) {
            console.warn('[On Air] Failed to toggle watched state:', err);
            item.isCompleted = prevCompleted;
            item.playbackPositionTicks = prevTicks;
            item.playbackProgressPercent = prevPct;
            syncCardWatchedUi(prevCompleted);
          }
        };
        void commit();
      });
    }

    // Clicking poster opens details (in Jellyfin Web or standalone detail sheet)
    const handleOpen = () => openJellyfinItem(item.itemId, item);
    posterWrap.addEventListener('click', handleOpen);
    posterWrap.addEventListener('keydown', (e) => {
      if (e.target !== posterWrap) return;
      if (e.key === 'Enter') {
        handleOpen();
      } else if (e.key === ' ') {
        e.preventDefault();
      }
    });
    posterWrap.addEventListener('keyup', (e) => {
      if (e.target !== posterWrap) return;
      if (e.key === ' ') {
        handleOpen();
      }
    });

    // Card footer metadata
    const meta = el('div', 'onair-home-card-meta');
    const titleEl = el('div', 'onair-home-card-title', item.title);
    titleEl.title = item.title;
    meta.appendChild(titleEl);

    const subParts: string[] = [];
    if (item.episodeCode) subParts.push(item.episodeCode);
    if (item.isExternal && item.externalService) subParts.push(item.externalService);
    if (item.kind === 'movie' && item.subtitle) subParts.push(item.subtitle);
    if (item.runtimeMinutes) subParts.push(formatDuration(item.runtimeMinutes));

    const subEl = el('div', 'onair-home-card-sub', subParts.join(' · '));
    if (item.kind === 'episode' && item.subtitle) {
      subEl.title = item.subtitle;
    }
    meta.appendChild(subEl);

    card.append(posterWrap, meta);
    return card;
  }
}
