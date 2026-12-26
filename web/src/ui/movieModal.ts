import { onAirApi } from '../api/client';
import {
  collectOccupiedMovieDates,
  formatShortDateWithYear,
  formatWeekdayAndDate,
  getTvEveningLoadForDate,
  resolveClosestFreeWeekday,
  resolveNextWeekday,
} from '../core/movieSchedule';
import { ALL_WEEKDAYS, formatDuration, formatShortDate, WEEKDAY_SHORT } from '../core/time';
import type {
  IsoWeekday,
  LibraryMovieItem,
  MoviesPlanResponse,
  ScheduledMovieView,
} from '../core/types';
import { createManagedDialog, type ManagedDialog } from './dialogUtils';
import { createPosterElement, el, ICONS } from './dom';

export interface MovieModalCallbacks {
  onMoviesMutated: () => void;
  onSwitchToTvPlanner: () => void;
}

type WeekdayAssignMode = 'closestFree' | 'next';

export class MovieModalController {
  private managedDialog: ManagedDialog | null = null;
  private data: MoviesPlanResponse | null = null;
  private searchQuery = '';
  private searchResults: LibraryMovieItem[] = [];
  private searchTimer: number | null = null;
  private schedulingMovie: LibraryMovieItem | null = null;
  private weekdayMode: WeekdayAssignMode = 'closestFree';
  private customDateValue = '';
  private draftPauseEveningTv: boolean | null = null;
  private readonly callbacks: MovieModalCallbacks;

  constructor(callbacks: MovieModalCallbacks) {
    this.callbacks = callbacks;
  }

  public async open(): Promise<void> {
    this.schedulingMovie = null;
    this.draftPauseEveningTv = null;
    this.mountDialog();
    this.renderLoading();

    try {
      this.data = await onAirApi.getMoviesPlan();
      this.render();
    } catch {
      this.renderError('Could not load your Movie Watchlist.');
    }
  }

  public close(): void {
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    const dlg = this.managedDialog;
    this.managedDialog = null;
    this.schedulingMovie = null;
    void dlg?.close();
  }

  private mountDialog(): void {
    if (this.managedDialog) {
      this.managedDialog.element.remove();
      this.managedDialog = null;
    }

    const managed = createManagedDialog({
      className: 'onair-modal onair-movie-modal',
      labelledById: 'onair-movie-title',
      onCancelIntercept: () => {
        if (this.schedulingMovie) {
          this.schedulingMovie = null;
          this.render();
          return true;
        }
        return false;
      },
      onClosed: () => {
        if (this.managedDialog === managed) {
          this.managedDialog = null;
        }
        this.schedulingMovie = null;
      },
    });

    this.managedDialog = managed;
    managed.open();
  }

  private renderLoading(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const title = el('h1', 'onair-visually-hidden', 'Evening Movie Picker');
    title.id = 'onair-movie-title';
    dialog.replaceChildren(title, el('div', 'onair-modal-loading', 'Loading Movie Picker...'));
  }

  private renderError(msg: string): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const title = el('h1', 'onair-visually-hidden', 'Evening Movie Picker');
    title.id = 'onair-movie-title';
    dialog.replaceChildren(title, el('div', 'onair-modal-loading', msg));
  }

  private defaultPauseSetting(data: MoviesPlanResponse): boolean {
    return (data.defaultMovieEveningBehavior ?? 'pauseEveningTv') === 'pauseEveningTv';
  }

  private render(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog || !this.data) return;
    const data = this.data;

    // Unified single-row broadcast header with inline movie search
    const header = el('header', 'onair-modal-header');
    const brand = el('div', 'onair-modal-brand');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    const title = el('h1', 'onair-modal-title', 'On Air');
    title.id = 'onair-movie-title';
    const subTag = el('span', 'onair-wizard-head-tag', 'Evening Movies');
    brand.append(lamp, title, subTag);

    const searchWrap = el('div', 'onair-header-search onair-movie-search');
    searchWrap.appendChild(ICONS.search());
    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'onair-search-input';
    input.setAttribute('aria-label', 'Search Jellyfin movie library');
    input.placeholder = 'Search movies to pin Tonight, plan ahead, or save…';
    input.value = this.searchQuery;
    input.addEventListener('input', () => {
      this.searchQuery = input.value;
      if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => {
        void this.runMovieSearch(this.searchQuery);
      }, 180);
    });
    searchWrap.appendChild(input);

    const actions = el('div', 'onair-modal-header-actions');
    const tvBtn = el('button', 'onair-header-icon-btn');
    tvBtn.type = 'button';
    tvBtn.title = 'Switch to Weekly TV Planner';
    tvBtn.setAttribute('aria-label', 'Switch to Weekly TV Planner');
    tvBtn.appendChild(ICONS.calendarGrid());
    tvBtn.addEventListener('click', () => {
      this.close();
      this.callbacks.onSwitchToTvPlanner();
    });

    const closeBtn = el('button', 'onair-header-icon-btn');
    closeBtn.type = 'button';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', 'Close Evening Movie Picker');
    closeBtn.appendChild(ICONS.close());
    closeBtn.addEventListener('click', () => this.close());

    actions.append(tvBtn, closeBtn);
    header.append(brand, searchWrap, actions);

    const body = el('div', 'onair-movie-modal-body');

    // 1. Pinned Tonight / Tomorrow summary strip
    const pinnedSec = el('section', 'onair-movie-section');
    pinnedSec.appendChild(el('h2', 'onair-movie-sec-title', 'Scheduled on Home'));

    const pinnedGrid = el('div', 'onair-movie-pinned-grid');
    pinnedGrid.append(
      this.renderScheduledBucket('Tonight', data.todayDate, data.tonight, data),
      this.renderScheduledBucket('Tomorrow', data.tomorrowDate, data.tomorrow, data),
    );
    pinnedSec.appendChild(pinnedGrid);
    body.appendChild(pinnedSec);

    // 2. Indefinite Upcoming Movie Schedule (all dates > tomorrow)
    if (data.upcoming.length > 0) {
      const upSec = el('section', 'onair-movie-section');
      upSec.appendChild(el('h2', 'onair-movie-sec-title', `Upcoming Schedule (${data.upcoming.length})`));
      const upList = el('div', 'onair-upcoming-list');
      for (const m of data.upcoming) {
        upList.appendChild(this.renderUpcomingRow(m, data));
      }
      upSec.appendChild(upList);
      body.appendChild(upSec);
    }

    // 3. Inline Smart Date Scheduler Drawer (when user clicked "Plan…" on a movie)
    if (this.schedulingMovie) {
      body.appendChild(this.renderSmartSchedulerDrawer(this.schedulingMovie, data));
    }

    // 4. Search results (when query is non-empty)
    const resultsContainer = el('section', 'onair-movie-section');
    resultsContainer.id = 'onair-movie-search-results';
    this.populateSearchResults(resultsContainer, data);
    body.appendChild(resultsContainer);

    // 5. Personal Watchlist
    const wlSec = el('section', 'onair-movie-section');
    wlSec.appendChild(el('h2', 'onair-movie-sec-title', `Watchlist (${data.watchlist.length})`));

    if (data.watchlist.length === 0) {
      wlSec.appendChild(
        el(
          'div',
          'onair-movie-empty',
          'Your movie watchlist is empty. Search above to save movies for future evenings.',
        ),
      );
    } else {
      const wlGrid = el('div', 'onair-movie-cards-grid');
      for (const movie of data.watchlist) {
        wlGrid.appendChild(this.renderMovieCard(movie, data));
      }
      wlSec.appendChild(wlGrid);
    }
    body.appendChild(wlSec);

    dialog.replaceChildren(header, body);
  }

  private renderScheduledBucket(
    label: string,
    date: string,
    movies: readonly ScheduledMovieView[],
    data: MoviesPlanResponse,
  ): HTMLElement {
    const box = el('div', 'onair-movie-bucket');
    const head = el('div', 'onair-movie-bucket-head');
    head.append(
      el('span', 'onair-movie-bucket-label', label),
      el('span', 'onair-movie-bucket-date', formatShortDate(date)),
    );
    box.appendChild(head);

    if (movies.length === 0) {
      const load = getTvEveningLoadForDate(date, data.weekdayTvEveningLoads);
      const count = load ? load.libraryShowCount + load.airingShowCount : 0;
      const emptyCopy =
        count > 0
          ? `No movie pinned · ${count} TV show${count === 1 ? '' : 's'} (${formatDuration(load!.totalRuntimeMinutes)})`
          : `No movie pinned for ${label.toLowerCase()} · clear evening`;
      box.appendChild(el('div', 'onair-movie-bucket-empty', emptyCopy));
      return box;
    }

    const list = el('div', 'onair-movie-bucket-list');
    for (const m of movies) {
      list.appendChild(this.renderScheduledMovieChip(m, label, data));
    }
    box.appendChild(list);
    return box;
  }

  private renderScheduledMovieChip(
    m: ScheduledMovieView,
    bucketLabel: string,
    data: MoviesPlanResponse,
  ): HTMLElement {
    const pill = el('div', 'onair-scheduled-movie-chip');
    if (m.isPlayed) pill.classList.add('is-played');
    pill.appendChild(
      createPosterElement(m.movieId, m.imageTag, m.title, 'onair-chip-poster', 72),
    );
    const text = el('div', 'onair-chip-meta');
    text.appendChild(el('div', 'onair-chip-title', m.title));
    const parts: string[] = [];
    if (m.productionYear) parts.push(String(m.productionYear));
    if (m.runtimeMinutes) parts.push(formatDuration(m.runtimeMinutes));
    text.appendChild(el('div', 'onair-chip-sub', parts.join(' · ')));

    const right = el('div', 'onair-chip-actions');
    right.appendChild(this.renderTvClashToggle(m, data));

    const rmBtn = el('button', 'onair-chip-remove');
    rmBtn.type = 'button';
    rmBtn.title = `Remove from ${bucketLabel}`;
    rmBtn.setAttribute('aria-label', `Remove ${m.title} from ${bucketLabel}`);
    rmBtn.appendChild(ICONS.close());
    rmBtn.addEventListener('click', () => {
      void this.handleUnschedule(m.movieId, m.date);
    });
    right.appendChild(rmBtn);

    pill.append(text, right);
    return pill;
  }

  private renderUpcomingRow(m: ScheduledMovieView, data: MoviesPlanResponse): HTMLElement {
    const row = el('div', 'onair-upcoming-row');
    if (m.isPlayed) row.classList.add('is-played');

    const dateTag = el('span', 'onair-upcoming-date', formatWeekdayAndDate(m.date, data.todayDate));
    dateTag.title = m.date;

    const poster = createPosterElement(m.movieId, m.imageTag, m.title, 'onair-upcoming-poster', 72);

    const meta = el('div', 'onair-chip-meta');
    meta.appendChild(el('div', 'onair-chip-title', m.title));
    const subParts: string[] = [];
    if (m.productionYear) subParts.push(String(m.productionYear));
    if (m.runtimeMinutes) subParts.push(formatDuration(m.runtimeMinutes));
    meta.appendChild(el('div', 'onair-chip-sub', subParts.join(' · ')));

    const right = el('div', 'onair-chip-actions');
    right.appendChild(this.renderTvClashToggle(m, data));

    const rmBtn = el('button', 'onair-chip-remove');
    rmBtn.type = 'button';
    rmBtn.title = `Remove from ${m.date}`;
    rmBtn.setAttribute('aria-label', `Remove ${m.title} from ${m.date}`);
    rmBtn.appendChild(ICONS.close());
    rmBtn.addEventListener('click', () => {
      void this.handleUnschedule(m.movieId, m.date);
    });
    right.appendChild(rmBtn);

    row.append(dateTag, poster, meta, right);
    return row;
  }

  private renderTvClashToggle(m: ScheduledMovieView, data: MoviesPlanResponse): HTMLElement {
    const tvCount = m.eveningTvShowCount ?? 0;
    const effectivePause = m.effectivePauseEveningTv ?? this.defaultPauseSetting(data);

    if (tvCount === 0) {
      const clear = el('span', 'onair-clash-clear', 'Clear');
      clear.title = 'No recurring evening TV shows scheduled on this weekday';
      return clear;
    }

    const titles = (m.eveningTvShowTitles ?? []).join(', ');
    const rt = m.eveningTvRuntimeMinutes ? ` (${formatDuration(m.eveningTvRuntimeMinutes)})` : '';
    const btn = el(
      'button',
      `onair-clash-toggle ${effectivePause ? 'is-paused' : 'is-coexist'}`,
      effectivePause ? `Pauses ${tvCount} TV` : `With ${tvCount} TV`,
    );
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(effectivePause));
    btn.title = effectivePause
      ? `Movie Night pauses evening Library TV: ${titles}${rt}. Click to keep both on Home.`
      : `Coexists alongside evening TV: ${titles}${rt}. Click to pause evening Library TV on Home.`;

    btn.addEventListener('click', () => {
      const nextPause = !effectivePause;
      const defaultPause = this.defaultPauseSetting(data);
      // Store explicit override (or null when matching global default cleanly)
      const override = nextPause === defaultPause ? null : nextPause;
      void this.handleSchedule(m.movieId, m.date, override);
    });

    return btn;
  }

  private renderSmartSchedulerDrawer(movie: LibraryMovieItem, data: MoviesPlanResponse): HTMLElement {
    const occupied = collectOccupiedMovieDates(data);
    const defaultPause = this.defaultPauseSetting(data);
    const pauseValue = this.draftPauseEveningTv ?? defaultPause;

    const drawer = el('section', 'onair-movie-scheduler');
    drawer.setAttribute('aria-label', `Schedule ${movie.title}`);

    // Top row: movie identity + Closest free / Next toggle + close button
    const top = el('div', 'onair-sched-head');

    const identity = el('div', 'onair-sched-movie');
    identity.appendChild(
      createPosterElement(movie.movieId, movie.imageTag, movie.title, 'onair-sched-poster', 64),
    );
    const idText = el('div', 'onair-sched-movie-text');
    idText.append(
      el('span', 'onair-sched-kicker', 'Plan date for'),
      el('span', 'onair-sched-title', movie.title),
    );
    identity.appendChild(idText);

    const modeSeg = el('div', 'onair-sched-mode-seg');
    modeSeg.setAttribute('role', 'group');
    modeSeg.setAttribute('aria-label', 'Weekday assignment mode');

    const freeBtn = el('button', 'onair-sched-mode-btn', 'Closest free');
    freeBtn.type = 'button';
    freeBtn.setAttribute('aria-pressed', String(this.weekdayMode === 'closestFree'));
    freeBtn.classList.toggle('is-active', this.weekdayMode === 'closestFree');
    freeBtn.title = 'Pick the nearest occurrence of a weekday that has no movie scheduled yet';
    freeBtn.addEventListener('click', () => {
      if (this.weekdayMode !== 'closestFree') {
        this.weekdayMode = 'closestFree';
        this.render();
      }
    });

    const nextBtn = el('button', 'onair-sched-mode-btn', 'Next');
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-pressed', String(this.weekdayMode === 'next'));
    nextBtn.classList.toggle('is-active', this.weekdayMode === 'next');
    nextBtn.title = 'Pick the next upcoming occurrence of a weekday (+1 to +7 days)';
    nextBtn.addEventListener('click', () => {
      if (this.weekdayMode !== 'next') {
        this.weekdayMode = 'next';
        this.render();
      }
    });

    modeSeg.append(freeBtn, nextBtn);

    const closeBtn = el('button', 'onair-chip-remove');
    closeBtn.type = 'button';
    closeBtn.title = 'Close scheduler';
    closeBtn.setAttribute('aria-label', 'Close date scheduler');
    closeBtn.appendChild(ICONS.close());
    closeBtn.addEventListener('click', () => {
      this.schedulingMovie = null;
      this.render();
    });

    top.append(identity, modeSeg, closeBtn);
    drawer.appendChild(top);

    // Middle row: 7 weekday smart buttons (Mon..Sun) showing exact resolved date + evening TV load
    const weekGrid = el('div', 'onair-sched-weekdays');
    for (const day of ALL_WEEKDAYS) {
      const targetDate =
        this.weekdayMode === 'closestFree'
          ? resolveClosestFreeWeekday(data.todayDate, day, occupied)
          : resolveNextWeekday(data.todayDate, day);
      const isDateOccupied = occupied.has(targetDate);
      const load = getTvEveningLoadForDate(targetDate, data.weekdayTvEveningLoads);
      const tvCount = load ? load.libraryShowCount + load.airingShowCount : 0;

      const btn = el('button', 'onair-sched-day-btn');
      btn.type = 'button';
      if (tvCount === 0) btn.classList.add('is-clear');
      if (isDateOccupied) btn.classList.add('is-occupied');

      const dayName = el('span', 'onair-sched-day-name', WEEKDAY_SHORT[day]);
      const dateStr = el(
        'span',
        'onair-sched-day-date',
        formatShortDateWithYear(targetDate, data.todayDate),
      );
      const tvCue = el(
        'span',
        `onair-sched-day-tv ${tvCount > 0 ? 'has-tv' : 'is-free'}`,
        tvCount > 0 ? `${tvCount} TV` : 'Clear',
      );

      const tipParts = [
        `${this.weekdayMode === 'closestFree' ? 'Closest free' : 'Next'} ${WEEKDAY_SHORT[day]}: ${targetDate}`,
      ];
      if (isDateOccupied) tipParts.push('Another movie is already scheduled on this date');
      if (tvCount > 0 && load) {
        tipParts.push(`Evening TV: ${load.showTitles.join(', ')} (${formatDuration(load.totalRuntimeMinutes)})`);
      } else {
        tipParts.push('No recurring evening TV shows');
      }
      btn.title = tipParts.join(' · ');

      btn.append(dayName, dateStr, tvCue);
      btn.addEventListener('click', () => {
        const override = pauseValue === defaultPause ? null : pauseValue;
        this.schedulingMovie = null;
        void this.handleSchedule(movie.movieId, targetDate, override);
      });

      weekGrid.appendChild(btn);
    }
    drawer.appendChild(weekGrid);

    // Bottom row: Any future date picker + live TV clash preview + per-movie pause toggle
    const foot = el('div', 'onair-sched-foot');

    const dateGroup = el('div', 'onair-sched-date-group');
    const dateLbl = el('label', 'onair-sched-date-lbl', 'Any date');
    dateLbl.htmlFor = 'onair-movie-custom-date';

    const dateInput = document.createElement('input');
    dateInput.id = 'onair-movie-custom-date';
    dateInput.type = 'date';
    dateInput.className = 'onair-input onair-sched-date-input';
    dateInput.min = data.todayDate;
    const defaultCustom = this.customDateValue && this.customDateValue >= data.todayDate
      ? this.customDateValue
      : resolveClosestFreeWeekday(data.todayDate, 5 as IsoWeekday, occupied);
    dateInput.value = defaultCustom;
    this.customDateValue = defaultCustom;

    const dateHint = el('span', 'onair-sched-date-hint');
    const updateDateHint = (iso: string) => {
      if (!iso) {
        dateHint.textContent = '';
        return;
      }
      const load = getTvEveningLoadForDate(iso, data.weekdayTvEveningLoads);
      const count = load ? load.libraryShowCount + load.airingShowCount : 0;
      const hasMovie = occupied.has(iso);
      const bits: string[] = [];
      if (hasMovie) bits.push('Has movie');
      if (count > 0 && load) {
        bits.push(`${count} TV (${formatDuration(load.totalRuntimeMinutes)})`);
      } else {
        bits.push('Clear evening');
      }
      dateHint.textContent = bits.join(' · ');
    };
    updateDateHint(defaultCustom);

    dateInput.addEventListener('change', () => {
      this.customDateValue = dateInput.value;
      updateDateHint(dateInput.value);
    });

    const assignBtn = el('button', 'onair-btn-primary onair-btn-xs', 'Assign');
    assignBtn.type = 'button';
    assignBtn.addEventListener('click', () => {
      const chosen = dateInput.value.trim();
      if (!chosen) return;
      const override = pauseValue === defaultPause ? null : pauseValue;
      this.schedulingMovie = null;
      void this.handleSchedule(movie.movieId, chosen, override);
    });

    dateGroup.append(dateLbl, dateInput, assignBtn, dateHint);

    // Per-movie evening TV clash checkbox
    const pauseRow = el('label', 'onair-sched-pause-toggle');
    const pauseCheck = document.createElement('input');
    pauseCheck.type = 'checkbox';
    pauseCheck.checked = pauseValue;
    pauseCheck.addEventListener('change', () => {
      this.draftPauseEveningTv = pauseCheck.checked;
    });
    pauseRow.append(pauseCheck, el('span', '', 'Pause evening Library TV'));

    foot.append(dateGroup, pauseRow);
    drawer.appendChild(foot);

    return drawer;
  }

  private async runMovieSearch(query: string): Promise<void> {
    const trimmed = query.trim();
    if (!trimmed) {
      this.searchResults = [];
      const container = this.managedDialog?.element.querySelector<HTMLElement>('#onair-movie-search-results');
      if (container && this.data) this.populateSearchResults(container, this.data);
      return;
    }
    try {
      this.searchResults = await onAirApi.searchMovies(trimmed, 24);
      const container = this.managedDialog?.element.querySelector<HTMLElement>('#onair-movie-search-results');
      if (container && this.data) this.populateSearchResults(container, this.data);
    } catch {
      // Ignore transient errors.
    }
  }

  private populateSearchResults(container: HTMLElement, data: MoviesPlanResponse): void {
    container.replaceChildren();
    if (!this.searchQuery.trim()) {
      container.style.display = 'none';
      return;
    }

    container.style.display = '';
    container.appendChild(el('h2', 'onair-movie-sec-title', `Library Matches (${this.searchResults.length})`));

    if (this.searchResults.length === 0) {
      container.appendChild(el('div', 'onair-movie-empty', 'No matching movies found.'));
      return;
    }

    const grid = el('div', 'onair-movie-cards-grid');
    for (const movie of this.searchResults) {
      grid.appendChild(this.renderMovieCard(movie, data));
    }
    container.appendChild(grid);
  }

  private renderMovieCard(movie: LibraryMovieItem, data: MoviesPlanResponse): HTMLElement {
    const card = el('div', 'onair-movie-card');
    if (movie.isPlayed) card.classList.add('is-played');
    const isScheduling = this.schedulingMovie?.movieId === movie.movieId;
    if (isScheduling) card.classList.add('is-scheduling');

    card.appendChild(
      createPosterElement(movie.movieId, movie.imageTag, movie.title, 'onair-movie-card-poster', 140),
    );

    const body = el('div', 'onair-movie-card-body');
    const titleEl = el('div', 'onair-movie-card-title', movie.title);
    titleEl.title = movie.title;
    body.appendChild(titleEl);

    const metaParts: string[] = [];
    if (movie.productionYear) metaParts.push(String(movie.productionYear));
    if (movie.runtimeMinutes) metaParts.push(formatDuration(movie.runtimeMinutes));
    if (movie.isPlayed) metaParts.push('Watched');
    body.appendChild(el('div', 'onair-movie-card-sub', metaParts.join(' · ')));

    // Subtle planned dates indicator when scheduled ahead
    if (movie.scheduledDates && movie.scheduledDates.length > 0) {
      const datesRow = el('div', 'onair-movie-planned-dates');
      for (const iso of movie.scheduledDates.slice(0, 2)) {
        const badgeText =
          iso === data.todayDate
            ? 'Tonight'
            : iso === data.tomorrowDate
              ? 'Tomorrow'
              : formatWeekdayAndDate(iso, data.todayDate);
        datesRow.appendChild(el('span', 'onair-movie-date-pill', badgeText));
      }
      if (movie.scheduledDates.length > 2) {
        datesRow.appendChild(el('span', 'onair-movie-date-pill', `+${movie.scheduledDates.length - 2}`));
      }
      body.appendChild(datesRow);
    }

    const isTonight = data.tonight.some((m) => m.movieId === movie.movieId);
    const isTomorrow = data.tomorrow.some((m) => m.movieId === movie.movieId);
    const inWatchlist = data.watchlist.some((w) => w.movieId === movie.movieId);

    const btnRow = el('div', 'onair-movie-card-actions');

    const tonightBtn = el(
      'button',
      `onair-btn-xs ${isTonight ? 'onair-btn-accent-active' : 'onair-btn-primary'}`,
      isTonight ? 'Tonight ✓' : 'Tonight',
    );
    tonightBtn.type = 'button';
    tonightBtn.setAttribute('aria-pressed', String(isTonight));
    tonightBtn.addEventListener('click', () => {
      void (isTonight
        ? this.handleUnschedule(movie.movieId, data.todayDate)
        : this.handleSchedule(movie.movieId, data.todayDate));
    });

    const tmrBtn = el(
      'button',
      `onair-btn-xs ${isTomorrow ? 'onair-btn-accent-active' : 'onair-btn-quiet'}`,
      isTomorrow ? 'Tomorrow ✓' : 'Tomorrow',
    );
    tmrBtn.type = 'button';
    tmrBtn.setAttribute('aria-pressed', String(isTomorrow));
    tmrBtn.addEventListener('click', () => {
      void (isTomorrow
        ? this.handleUnschedule(movie.movieId, data.tomorrowDate)
        : this.handleSchedule(movie.movieId, data.tomorrowDate));
    });

    const planBtn = el(
      'button',
      `onair-btn-xs ${isScheduling ? 'onair-btn-primary' : 'onair-btn-quiet'}`,
      isScheduling ? 'Planning…' : 'Plan…',
    );
    planBtn.type = 'button';
    planBtn.setAttribute('aria-expanded', String(isScheduling));
    planBtn.title = 'Assign Next [Weekday], Closest free [Weekday], or any future date';
    planBtn.addEventListener('click', () => {
      if (isScheduling) {
        this.schedulingMovie = null;
      } else {
        this.schedulingMovie = movie;
        this.draftPauseEveningTv = null;
      }
      this.render();
      if (this.schedulingMovie) {
        this.managedDialog?.element
          .querySelector<HTMLElement>('.onair-movie-scheduler')
          ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });

    const wlBtn = el('button', 'onair-btn-xs onair-btn-quiet', inWatchlist ? '− List' : '+ List');
    wlBtn.type = 'button';
    wlBtn.title = inWatchlist ? 'Remove from Watchlist' : 'Add to Watchlist';
    wlBtn.setAttribute('aria-pressed', String(inWatchlist));
    wlBtn.addEventListener('click', () => {
      void (inWatchlist
        ? this.handleRemoveWatchlist(movie.movieId)
        : this.handleAddWatchlist(movie.movieId));
    });

    btnRow.append(tonightBtn, tmrBtn, planBtn, wlBtn);
    body.appendChild(btnRow);
    card.appendChild(body);
    return card;
  }

  private async handleSchedule(
    movieId: string,
    date: string,
    pauseEveningTvOverride?: boolean | null,
  ): Promise<void> {
    this.data = await onAirApi.scheduleMovie(movieId, date, pauseEveningTvOverride);
    if (this.searchQuery.trim()) {
      this.searchResults = await onAirApi.searchMovies(this.searchQuery.trim(), 24);
    }
    this.callbacks.onMoviesMutated();
    this.render();
  }

  private async handleUnschedule(movieId: string, date: string): Promise<void> {
    this.data = await onAirApi.unscheduleMovie(movieId, date);
    if (this.searchQuery.trim()) {
      this.searchResults = await onAirApi.searchMovies(this.searchQuery.trim(), 24);
    }
    this.callbacks.onMoviesMutated();
    this.render();
  }

  private async handleAddWatchlist(movieId: string): Promise<void> {
    this.data = await onAirApi.addToWatchlist(movieId);
    this.render();
  }

  private async handleRemoveWatchlist(movieId: string): Promise<void> {
    this.data = await onAirApi.removeFromWatchlist(movieId);
    this.render();
  }
}
