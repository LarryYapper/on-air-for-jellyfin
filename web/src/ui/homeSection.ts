import { openJellyfinItem, playJellyfinItem } from '../api/client';
import { DAY_PART_LABEL, formatDuration } from '../core/time';
import type { DayPlanItem, DayPlanResponse, HomeSectionPosition } from '../core/types';
import { createPosterElement, el, ICONS } from './dom';

export interface HomeSectionCallbacks {
  onOpenTvPlanner: () => void;
  onOpenMoviePicker: () => void;
}

const SECTION_ID = 'onair-home-section';

export class HomeSectionController {
  private selectedDay: 'today' | 'tomorrow' = 'today';
  private data: DayPlanResponse | null = null;
  private rootEl: HTMLElement | null = null;
  private mountedPosition: HomeSectionPosition | null = null;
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

    const bothEmpty =
      this.data.today.items.length === 0 && this.data.tomorrow.items.length === 0;

    if (bothEmpty && this.data.preferences.hideHomeWhenBothDaysEmpty) {
      this.unmount();
      return false;
    }

    const desiredPos = this.data.preferences.homePosition;
    let section = homeContainer.querySelector<HTMLElement>(`#${SECTION_ID}`);
    if (!section) {
      section = el('section', 'verticalSection onair-home-section');
      section.id = SECTION_ID;
      this.insertAtPosition(homeContainer, section, desiredPos);
      this.mountedPosition = desiredPos;
    } else if (this.mountedPosition !== desiredPos) {
      this.insertAtPosition(homeContainer, section, desiredPos);
      this.mountedPosition = desiredPos;
    }

    this.rootEl = section;
    this.renderContents(section, this.data);
    return true;
  }

  public unmount(): void {
    const existing = document.getElementById(SECTION_ID);
    existing?.remove();
    this.rootEl = null;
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
        this.renderContents(section, data);
      }
    });

    switcher.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      this.selectedDay = this.selectedDay === 'today' ? 'tomorrow' : 'today';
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
    for (const item of activeSchedule.items) {
      scroller.appendChild(this.renderCard(item, data.activeDayPart, this.selectedDay === 'today'));
    }
    section.appendChild(scroller);
  }

  private renderCard(
    item: DayPlanItem,
    activeDayPart: string,
    isTodayView: boolean,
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
    );
    posterWrap.appendChild(poster);

    // Subtle top-left badge: Morning / Afternoon / Evening or Movie
    const badgeLabel = item.kind === 'movie'
      ? (isTodayView ? 'Tonight' : 'Movie')
      : DAY_PART_LABEL[item.dayPart];
    const badge = el('span', `onair-slot-badge onair-slot-${item.kind === 'movie' ? 'movie' : item.dayPart}`, badgeLabel);
    if (isCurrentWindow) {
      badge.classList.add('is-now');
    }
    posterWrap.appendChild(badge);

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
        playJellyfinItem(item.itemId);
      });
      posterWrap.appendChild(playBtn);
    } else {
      const upcomingTag = el('span', 'onair-upcoming-pill', 'Airs soon');
      posterWrap.appendChild(upcomingTag);
    }

    // Clicking poster navigates to native Jellyfin details page
    const handleOpen = () => openJellyfinItem(item.itemId);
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
