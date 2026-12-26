import { openJellyfinItem, playJellyfinItem } from '../api/client';
import { DAY_PART_LABEL, formatDuration } from '../core/time';
import type { DayPlanItem, DayPlanResponse, HomeSectionPosition } from '../core/types';
import { createPosterElement, dayPartIcon, el, ICONS } from './dom';

export interface HomeSectionCallbacks {
  onOpenTvPlanner: () => void;
  onOpenMoviePicker: () => void;
  onOpenSetupWizard: () => void;
  onDismissSetup: () => void;
}

const SECTION_ID = 'onair-home-section';

export class HomeSectionController {
  private selectedDay: 'today' | 'tomorrow' = 'today';
  private data: DayPlanResponse | null = null;
  private rootEl: HTMLElement | null = null;
  private mountedPosition: HomeSectionPosition | null = null;
  private lastRenderedData: DayPlanResponse | null = null;
  private lastRenderedDay: 'today' | 'tomorrow' | null = null;
  private readonly callbacks: HomeSectionCallbacks;

  constructor(callbacks: HomeSectionCallbacks) {
    this.callbacks = callbacks;
  }

  public update(data: DayPlanResponse): void {
    this.data = data;
    this.renderIfMounted();
  }

  public mountInto(homeContainer: HTMLElement): boolean {
    if (!this.data) {
      return false;
    }

    const needsSetup = Boolean(this.data.needsSetup);
    const bothEmpty =
      this.data.today.items.length === 0 && this.data.tomorrow.items.length === 0;

    if (!needsSetup && bothEmpty && this.data.preferences.hideHomeWhenBothDaysEmpty) {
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
    movieBtn.title = 'Evening Movie Picker';
    movieBtn.append(ICONS.film(), el('span', 'onair-action-label', 'Movies'));
    movieBtn.addEventListener('click', () => this.callbacks.onOpenMoviePicker());

    rightGroup.append(tvBtn, movieBtn);
    header.append(leftGroup, rightGroup);
    section.appendChild(header);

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

    // Airing accent dot or Completed check badge (top-right)
    if (item.isCompleted) {
      const done = el('span', 'onair-done-badge');
      done.title = 'Watched';
      done.appendChild(ICONS.check());
      posterWrap.appendChild(done);
    } else if (item.showMode === 'airing') {
      const liveDot = el('span', 'onair-airing-pip');
      liveDot.title = item.isAvailableInLibrary ? 'Airing episode' : `Airs ${item.airDateLabel ?? 'soon'}`;
      posterWrap.appendChild(liveDot);
    }

    // Hover / focus / touch Play overlay button
    if (item.isAvailableInLibrary) {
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

    if (!item.isCompleted && (item.playbackProgressPercent ?? 0) > 0) {
      const progressTrack = el('div', 'onair-card-progress');
      progressTrack.setAttribute('aria-label', `${item.playbackProgressPercent}% watched`);
      const fill = el('span', 'onair-card-progress-fill');
      fill.style.width = `${Math.min(100, Math.max(2, item.playbackProgressPercent ?? 0))}%`;
      progressTrack.appendChild(fill);
      posterWrap.appendChild(progressTrack);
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
