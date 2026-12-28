import { onAirApi, playJellyfinItem } from '../api/client';
import {
  pauseImagePreloading,
  preloadMoviesPlanArtwork,
  resumeImagePreloading,
} from '../core/imagePreloader';
import {
  addDaysIso,
  collectOccupiedMovieDates,
  formatShortDateWithYear,
  formatWeekdayAndDate,
  getIsoWeekdayFromIsoDate,
  getTvEveningLoadForDate,
  resolveClosestFreeWeekday,
  resolveNextWeekday,
} from '../core/movieSchedule';
import {
  applyOptimisticMoveMovie,
  applyOptimisticScheduleMovie,
  applyOptimisticSetMoviePlayed,
  applyOptimisticUnscheduleMovie,
  applyOptimisticWatchlistToggle,
  findNextFreeEvenings,
} from '../core/optimistic';
import { ALL_WEEKDAYS, formatDuration, formatShortDate, WEEKDAY_SHORT } from '../core/time';
import type {
  IsoWeekday,
  LibraryMovieItem,
  MovieSortBy,
  MoviesPlanResponse,
  ScheduledMovieView,
} from '../core/types';
import { createManagedDialog, type ManagedDialog } from './dialogUtils';
import { createClearableSearchBar, createModeSwitcher, createPosterElement, el, ICONS } from './dom';
import { createLibraryFilterButton } from './libraryFilter';

export interface MovieModalCallbacks {
  onMoviesMutated: () => void;
  onSwitchToTvPlanner: () => void;
}

type WeekdayAssignMode = 'closestFree' | 'next';
type ShelfMode = 'watchlist' | 'browse';

export interface MovieDragPayload {
  kind: 'schedule' | 'move';
  movieId: string;
  fromDate?: string;
}

const MOVIE_DRAG_MIME = 'application/x-onair-movie';
const MOVIE_DRAG_PRELOAD_PAUSE = 'onair-movie-drag';
const BROWSE_PAGE_SIZE = 48;

let activeMovieDragPayload: MovieDragPayload | null = null;
let hoveredMovieDayCol: HTMLElement | null = null;

function setHoveredMovieDayCol(col: HTMLElement | null): void {
  if (hoveredMovieDayCol === col) return;
  hoveredMovieDayCol?.classList.remove('is-drop-target', 'is-drag-over');
  hoveredMovieDayCol = col;
  col?.classList.add('is-drop-target', 'is-drag-over');
}

function setDraggingDialogClass(active: boolean): void {
  const openDialog = document.querySelector<HTMLElement>('dialog.onair-modal[open]');
  if (openDialog) {
    openDialog.classList.toggle('is-dragging-active', active);
  }
}

function serializeMovieDragPayload(dt: DataTransfer | null, payload: MovieDragPayload): void {
  activeMovieDragPayload = payload;
  pauseImagePreloading(MOVIE_DRAG_PRELOAD_PAUSE);
  setDraggingDialogClass(true);
  if (!dt) return;
  const raw = JSON.stringify(payload);
  try {
    dt.setData(MOVIE_DRAG_MIME, raw);
    dt.setData('text/plain', raw);
    dt.effectAllowed = 'copyMove';
  } catch {
    // Fallback to in-memory activeMovieDragPayload.
  }
}

function parseMovieDragPayload(dt: DataTransfer | null): MovieDragPayload | null {
  if (dt) {
    const raw = dt.getData(MOVIE_DRAG_MIME) || dt.getData('text/plain');
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<MovieDragPayload>;
        if (parsed && typeof parsed.movieId === 'string') {
          return {
            kind: parsed.kind === 'move' ? 'move' : 'schedule',
            movieId: parsed.movieId,
            fromDate: typeof parsed.fromDate === 'string' ? parsed.fromDate : undefined,
          };
        }
      } catch {
        // Legacy raw movieId string fallback.
        return { kind: 'schedule', movieId: raw };
      }
    }
  }
  return activeMovieDragPayload;
}

function clearActiveMovieDrag(): void {
  activeMovieDragPayload = null;
  setHoveredMovieDayCol(null);
  setDraggingDialogClass(false);
  resumeImagePreloading(MOVIE_DRAG_PRELOAD_PAUSE);
}

function formatAddedRelative(isoUtc?: string | null): string | null {
  if (!isoUtc) return null;
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) return null;
  const diffDays = Math.floor((Date.now() - dt.getTime()) / 86_400_000);
  if (diffDays <= 0) return 'Added today';
  if (diffDays === 1) return 'Added yesterday';
  if (diffDays < 14) return `Added ${diffDays}d ago`;
  const short = dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `Added ${short}`;
}

export class MovieModalController {
  private managedDialog: ManagedDialog | null = null;
  private data: MoviesPlanResponse | null = null;
  private searchQuery = '';
  private searchResults: LibraryMovieItem[] = [];
  private browseMovies: LibraryMovieItem[] = [];
  private browseLoaded = false;
  private browseLoading = false;
  private browseHasMore = false;
  private browseUnwatchedOnly = true;
  private browseSortBy: MovieSortBy = 'dateAdded';
  private shelfMode: ShelfMode = 'watchlist';
  private weekOffset = 0;
  private selectedMovie: LibraryMovieItem | null = null;
  private selectedTargetDate: string | null = null;
  private weekdayMode: WeekdayAssignMode = 'closestFree';
  private customDateValue = '';
  private draftPauseEveningTv: boolean | null = null;
  private searchTimer: number | null = null;
  private searchAbort: AbortController | null = null;
  private mutationSeq = 0;
  private mutationChain: Promise<void> = Promise.resolve();
  private transientNotice: string | null = null;
  private noticeTimer: number | null = null;
  private savedShelfScrollTop = 0;
  private savedRailScrollTop = 0;
  private readonly callbacks: MovieModalCallbacks;

  constructor(callbacks: MovieModalCallbacks) {
    this.callbacks = callbacks;
  }

  public async open(): Promise<void> {
    this.draftPauseEveningTv = null;
    this.mountDialog();

    // Instant 0ms SWR render from cached MoviesPlan with zero spinner flash;
    // only revalidate silently in background when cache is missing, stale, or >60s old.
    const cached = onAirApi.peekMoviesPlan();
    const isFresh = onAirApi.isMoviesPlanFresh(60_000);
    const openSeq = this.mutationSeq;
    if (cached) {
      this.data = cached;
      if (cached.watchlist.length === 0 && !this.browseLoaded && !this.searchQuery.trim()) {
        this.shelfMode = 'browse';
        void this.ensureBrowseLoaded();
      }
      this.render();
      this.restoreSavedScroll();
      if (isFresh) {
        return;
      }
    } else {
      this.renderLoading();
    }

    try {
      const fresh = await onAirApi.getMoviesPlan();
      preloadMoviesPlanArtwork(fresh);
      if (this.managedDialog && this.mutationSeq === openSeq) {
        this.data = fresh;
        // If user has an empty watchlist, auto-load library browse quietly so the modal is never barren.
        if (fresh.watchlist.length === 0 && !this.browseLoaded && !this.searchQuery.trim()) {
          this.shelfMode = 'browse';
          void this.ensureBrowseLoaded();
        }
        this.render();
        if (!cached) this.restoreSavedScroll();
      }
    } catch {
      if (!this.data) {
        this.renderError('Could not load your Movie Watchlist.');
      }
    }
  }

  private captureScrollPositions(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const shelf = dialog.querySelector<HTMLElement>('.onair-movie-shelf-scroll');
    if (shelf) this.savedShelfScrollTop = shelf.scrollTop;
    const rail = dialog.querySelector<HTMLElement>('.onair-inspector-body');
    if (rail) this.savedRailScrollTop = rail.scrollTop;
  }

  private restoreSavedScroll(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const shelf = dialog.querySelector<HTMLElement>('.onair-movie-shelf-scroll');
    if (shelf && this.savedShelfScrollTop > 0) shelf.scrollTop = this.savedShelfScrollTop;
    const rail = dialog.querySelector<HTMLElement>('.onair-inspector-body');
    if (rail && this.savedRailScrollTop > 0) rail.scrollTop = this.savedRailScrollTop;
  }

  public close(): void {
    this.captureScrollPositions();
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    this.searchAbort?.abort();
    this.searchAbort = null;
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    const dlg = this.managedDialog;
    this.managedDialog = null;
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
        if (this.selectedMovie) {
          this.selectedMovie = null;
          this.render();
          return true;
        }
        if (this.selectedTargetDate) {
          this.selectedTargetDate = null;
          this.render();
          return true;
        }
        return false;
      },
      onClosed: () => {
        if (this.managedDialog === managed) {
          this.managedDialog = null;
        }
        this.selectedMovie = null;
        this.selectedTargetDate = null;
      },
    });

    this.managedDialog = managed;
    managed.open();
  }

  private renderLoading(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const title = el('h1', 'onair-visually-hidden', 'On Air Evening Movies');
    title.id = 'onair-movie-title';
    dialog.replaceChildren(title, el('div', 'onair-modal-loading', 'Loading Evening Movies...'));
  }

  private renderError(msg: string): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const title = el('h1', 'onair-visually-hidden', 'On Air Evening Movies');
    title.id = 'onair-movie-title';
    const box = el('div', 'onair-modal-loading', msg);
    const btn = el('button', 'onair-btn-quiet', 'Close');
    btn.type = 'button';
    btn.addEventListener('click', () => this.close());
    box.appendChild(btn);
    dialog.replaceChildren(title, box);
  }

  private showNotice(msg: string): void {
    this.transientNotice = msg;
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => {
      this.transientNotice = null;
      this.managedDialog?.element.querySelector('.onair-inline-toast')?.remove();
    }, 3200);
    this.render();
  }

  private defaultPauseSetting(data: MoviesPlanResponse): boolean {
    return (data.defaultMovieEveningBehavior ?? 'pauseEveningTv') === 'pauseEveningTv';
  }

  private allScheduled(data: MoviesPlanResponse): ScheduledMovieView[] {
    return [...data.tonight, ...data.tomorrow, ...data.upcoming];
  }

  private findMovieMeta(movieId: string, data: MoviesPlanResponse): LibraryMovieItem | null {
    const fromWatchlist = data.watchlist.find((m) => m.movieId === movieId);
    if (fromWatchlist) return fromWatchlist;
    const fromSearch = this.searchResults.find((m) => m.movieId === movieId);
    if (fromSearch) return fromSearch;
    const fromBrowse = this.browseMovies.find((m) => m.movieId === movieId);
    if (fromBrowse) return fromBrowse;
    if (this.selectedMovie?.movieId === movieId) return this.selectedMovie;
    const fromSched = this.allScheduled(data).find((m) => m.movieId === movieId);
    if (fromSched) {
      return {
        movieId: fromSched.movieId,
        title: fromSched.title,
        name: fromSched.title,
        productionYear: fromSched.productionYear,
        runtimeMinutes: fromSched.runtimeMinutes,
        imageTag: fromSched.imageTag,
        isPlayed: fromSched.isPlayed,
        inWatchlist: false,
        scheduledDates: this.allScheduled(data)
          .filter((x) => x.movieId === movieId)
          .map((x) => x.date),
      };
    }
    return null;
  }

  private async ensureBrowseLoaded(mode: 'initial' | 'reset' | 'more' = 'initial'): Promise<void> {
    if (this.browseLoading) return;
    if (mode === 'initial' && this.browseLoaded) return;
    this.browseLoading = true;
    const isReset = mode === 'reset';
    const skip = isReset ? 0 : this.browseMovies.length;
    if (isReset) {
      this.browseMovies = [];
      this.browseHasMore = false;
    }
    if (this.managedDialog && this.shelfMode === 'browse' && !this.searchQuery.trim()) {
      this.renderShelfOnly();
    }
    try {
      const page = await onAirApi.searchMovies('', BROWSE_PAGE_SIZE, {
        unwatchedOnly: this.browseUnwatchedOnly,
        excludePlanned: this.browseUnwatchedOnly,
        sortBy: this.browseSortBy,
        skip,
      });
      if (isReset) {
        this.browseMovies = page;
      } else {
        const seen = new Set(this.browseMovies.map((m) => m.movieId));
        const fresh = page.filter((m) => !seen.has(m.movieId));
        this.browseMovies = [...this.browseMovies, ...fresh];
      }
      this.browseHasMore = page.length === BROWSE_PAGE_SIZE;
      this.browseLoaded = true;
      if (this.data) {
        preloadMoviesPlanArtwork(this.data, page);
      }
    } catch {
      // Non-fatal.
    } finally {
      this.browseLoading = false;
      if (this.managedDialog && this.shelfMode === 'browse' && !this.searchQuery.trim()) {
        this.renderShelfOnly();
      }
    }
  }

  private render(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog || !this.data) return;
    const data = this.data;

    const prevShelfScroll = dialog.querySelector<HTMLElement>('.onair-movie-shelf-scroll')?.scrollTop ?? 0;
    const prevRailScroll = dialog.querySelector<HTMLElement>('.onair-inspector-body')?.scrollTop ?? 0;

    // Refresh selectedMovie metadata from latest plan if active
    if (this.selectedMovie) {
      const updated = this.findMovieMeta(this.selectedMovie.movieId, data);
      if (updated) this.selectedMovie = updated;
    }

    // 1. Unified single-row header (matches Weekly TV Planner exactly)
    const header = el('header', 'onair-modal-header');

    const brand = el('div', 'onair-modal-brand');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    const title = el('h1', 'onair-modal-title', 'On Air');
    title.id = 'onair-movie-title';
    brand.append(lamp, title);

    const modeSwitcher = createModeSwitcher('movies', {
      onSelectTv: () => {
        this.close();
        this.callbacks.onSwitchToTvPlanner();
      },
    });

    const { root: searchRoot } = createClearableSearchBar({
      className: 'onair-movie-search',
      placeholder: 'Search movie library…',
      ariaLabel: 'Search Jellyfin movie library',
      value: this.searchQuery,
      onInput: (val) => {
        this.searchQuery = val;
        if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
        this.searchTimer = window.setTimeout(() => {
          void this.runMovieSearch(this.searchQuery);
        }, 100);
      },
      onClear: () => {
        this.searchQuery = '';
        this.searchResults = [];
        if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
        this.searchAbort?.abort();
        this.renderShelfOnly();
      },
    });

    const actions = el('div', 'onair-modal-header-actions');

    const closeBtn = el('button', 'onair-header-icon-btn');
    closeBtn.type = 'button';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', 'Close Evening Movies');
    closeBtn.appendChild(ICONS.close());
    closeBtn.addEventListener('click', () => this.close());

    actions.append(closeBtn);
    header.append(brand, modeSwitcher, searchRoot, actions);

    // 2. Clean 2-Pane Workspace: Left (Upcoming 7-Day Strip + Unified Movie Shelf) | Right (Docked Scheduler Rail)
    const workspace = el('div', 'onair-planner-workspace onair-movie-workspace');

    const mainPane = el('div', 'onair-movie-main');
    mainPane.appendChild(this.renderCalendarStrip(data));

    const shelfContainer = el('div', 'onair-movie-shelf');
    shelfContainer.id = 'onair-movie-shelf';
    this.populateShelf(shelfContainer, data);
    mainPane.appendChild(shelfContainer);

    workspace.append(mainPane, this.renderRightRail(data));

    const nodes: HTMLElement[] = [header, workspace];
    if (this.transientNotice) {
      const toast = el('div', 'onair-inline-toast', this.transientNotice);
      toast.setAttribute('role', 'status');
      nodes.push(toast);
    }

    dialog.replaceChildren(...nodes);

    const nextShelf = dialog.querySelector<HTMLElement>('.onair-movie-shelf-scroll');
    if (nextShelf && prevShelfScroll > 0) nextShelf.scrollTop = prevShelfScroll;
    const nextRail = dialog.querySelector<HTMLElement>('.onair-inspector-body');
    if (nextRail && prevRailScroll > 0) nextRail.scrollTop = prevRailScroll;
  }

  private renderShelfOnly(): void {
    const shelf = this.managedDialog?.element.querySelector<HTMLElement>('#onair-movie-shelf');
    if (shelf && this.data) {
      const prevScroll = shelf.querySelector<HTMLElement>('.onair-movie-shelf-scroll')?.scrollTop ?? 0;
      this.populateShelf(shelf, this.data);
      const nextScroll = shelf.querySelector<HTMLElement>('.onair-movie-shelf-scroll');
      if (nextScroll && prevScroll > 0) {
        nextScroll.scrollTop = prevScroll;
      }
    }
  }

  // ---------- Left Top: 7-Day Visual Movie Calendar Strip (Navigable Indefinitely!) ----------
  private renderCalendarStrip(data: MoviesPlanResponse): HTMLElement {
    const sec = el('section', 'onair-movie-cal-section');
    const startIso = addDaysIso(data.todayDate, this.weekOffset * 7);
    const endIso = addDaysIso(startIso, 6);

    const bar = el('div', 'onair-movie-cal-bar');
    const rangeLabel = this.weekOffset === 0
      ? 'Next 7 Evenings'
      : `${formatShortDateWithYear(startIso, data.todayDate)} – ${formatShortDateWithYear(endIso, data.todayDate)}`;
    bar.appendChild(el('span', 'onair-movie-cal-heading', rangeLabel));

    const nav = el('div', 'onair-movie-cal-nav');
    const prevBtn = el('button', 'onair-cal-nav-btn');
    prevBtn.type = 'button';
    prevBtn.disabled = this.weekOffset <= 0;
    prevBtn.title = 'Previous 7 evenings';
    prevBtn.setAttribute('aria-label', 'Previous 7 evenings');
    prevBtn.appendChild(ICONS.chevronLeft(13));
    prevBtn.addEventListener('click', () => {
      if (this.weekOffset > 0) {
        this.weekOffset--;
        this.render();
      }
    });

    const todayBtn = el('button', 'onair-cal-nav-today', 'This week');
    todayBtn.type = 'button';
    todayBtn.disabled = this.weekOffset === 0;
    todayBtn.addEventListener('click', () => {
      this.weekOffset = 0;
      this.render();
    });

    const nextBtn = el('button', 'onair-cal-nav-btn');
    nextBtn.type = 'button';
    nextBtn.title = 'Next 7 evenings';
    nextBtn.setAttribute('aria-label', 'Next 7 evenings');
    nextBtn.appendChild(ICONS.chevronRight(13));
    nextBtn.addEventListener('click', () => {
      this.weekOffset++;
      this.render();
    });

    nav.append(prevBtn, todayBtn, nextBtn);
    bar.appendChild(nav);
    sec.appendChild(bar);

    const allSched = this.allScheduled(data);
    const schedByDate = new Map<string, ScheduledMovieView[]>();
    for (const sm of allSched) {
      const list = schedByDate.get(sm.date) ?? [];
      list.push(sm);
      schedByDate.set(sm.date, list);
    }

    const grid = el('div', 'onair-movie-cal-grid');
    const visibleDates = new Set<string>();

    for (let i = 0; i < 7; i++) {
      const iso = addDaysIso(startIso, i);
      visibleDates.add(iso);
      const weekday = getIsoWeekdayFromIsoDate(iso);
      const movies = schedByDate.get(iso) ?? [];
      const load = getTvEveningLoadForDate(iso, data.weekdayTvEveningLoads);
      const tvCount = load ? load.libraryShowCount + load.airingShowCount : 0;

      const dayCol = el('div', 'onair-movie-cal-day');
      dayCol.dataset.date = iso;
      if (iso === data.todayDate) dayCol.classList.add('is-today');
      if (this.selectedTargetDate === iso) dayCol.classList.add('is-target');
      if (movies.length > 0) dayCol.classList.add('has-movie');

      // Day header
      const dayHead = el('div', 'onair-movie-cal-day-head');
      const dayTitle = iso === data.todayDate
        ? 'Tonight'
        : iso === data.tomorrowDate
          ? 'Tomorrow'
          : WEEKDAY_SHORT[weekday];
      dayHead.append(
        el('span', 'onair-movie-cal-day-name', dayTitle),
        el('span', 'onair-movie-cal-day-date', formatShortDate(iso)),
      );
      dayCol.appendChild(dayHead);

      // Subtle TV evening load pill
      const tvBadge = el(
        'div',
        `onair-movie-cal-tv ${tvCount === 0 ? 'is-free' : 'has-tv'}`,
        tvCount === 0 ? 'Free' : `${tvCount} TV`,
      );
      if (tvCount > 0 && load) {
        tvBadge.title = `Evening TV: ${load.showTitles.join(', ')} (${formatDuration(load.totalRuntimeMinutes)})`;
      } else {
        tvBadge.title = 'No evening TV shows scheduled';
      }
      dayCol.appendChild(tvBadge);

      // Scheduled movie tile(s) OR clean clickable/droppable empty slot
      const slotBody = el('div', 'onair-movie-cal-slot');
      if (movies.length > 0) {
        for (const m of movies) {
          const item = el('div', 'onair-movie-cal-item');
          item.draggable = true;
          item.dataset.movieId = m.movieId;
          item.dataset.date = m.date;
          if (m.isPlayed) item.classList.add('is-played');
          if (this.selectedMovie?.movieId === m.movieId) item.classList.add('is-selected');
          item.title = `${m.title} (${formatDuration(m.runtimeMinutes)}) — drag to another evening to replan, or click to adjust`;

          item.addEventListener('dragstart', (e) => {
            item.classList.add('is-dragging');
            serializeMovieDragPayload(e.dataTransfer, {
              kind: 'move',
              movieId: m.movieId,
              fromDate: m.date,
            });
          });
          item.addEventListener('dragend', () => {
            item.classList.remove('is-dragging');
            clearActiveMovieDrag();
          });

          item.appendChild(
            createPosterElement(m.movieId, m.imageTag, m.title, 'onair-movie-cal-poster', 120),
          );

          const watchedBtn = el(
            'button',
            `onair-movie-cal-watched${m.isPlayed ? ' is-played' : ''}`,
          );
          watchedBtn.type = 'button';
          watchedBtn.draggable = false;
          watchedBtn.title = m.isPlayed ? `Mark ${m.title} as unwatched` : `Mark ${m.title} as watched`;
          watchedBtn.setAttribute(
            'aria-label',
            m.isPlayed ? `Mark ${m.title} as unwatched` : `Mark ${m.title} as watched`,
          );
          watchedBtn.setAttribute('aria-pressed', String(m.isPlayed));
          watchedBtn.appendChild(ICONS.check());
          watchedBtn.addEventListener('mousedown', (e) => e.stopPropagation());
          watchedBtn.addEventListener('dragstart', (e) => {
            e.preventDefault();
            e.stopPropagation();
          });
          watchedBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            void this.handleToggleMoviePlayed(m.movieId, !m.isPlayed);
          });
          item.appendChild(watchedBtn);

          const rmBtn = el('button', 'onair-movie-cal-rm');
          rmBtn.type = 'button';
          rmBtn.draggable = false;
          rmBtn.title = `Remove ${m.title}`;
          rmBtn.setAttribute('aria-label', `Remove ${m.title} from ${dayTitle}`);
          rmBtn.appendChild(ICONS.close(10));
          rmBtn.addEventListener('mousedown', (e) => e.stopPropagation());
          rmBtn.addEventListener('dragstart', (e) => {
            e.preventDefault();
            e.stopPropagation();
          });
          rmBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            void this.handleUnschedule(m.movieId, m.date);
          });
          item.appendChild(rmBtn);

          if ((m.eveningTvShowCount ?? 0) > 0) {
            const effectivePause = m.effectivePauseEveningTv ?? this.defaultPauseSetting(data);
            const clashDot = el(
              'button',
              `onair-movie-cal-clash ${effectivePause ? 'is-paused' : 'is-coexist'}`,
              effectivePause ? 'TV paused' : '+ TV',
            );
            clashDot.type = 'button';
            clashDot.draggable = false;
            clashDot.title = effectivePause
              ? 'Pauses evening Library TV on Home. Click to show both.'
              : 'Shows alongside evening TV on Home. Click to pause Library TV.';
            clashDot.addEventListener('dragstart', (e) => {
              e.preventDefault();
              e.stopPropagation();
            });
            clashDot.addEventListener('click', (e) => {
              e.stopPropagation();
              const nextPause = !effectivePause;
              const override = nextPause === this.defaultPauseSetting(data) ? null : nextPause;
              void this.handleSchedule(m.movieId, m.date, override);
            });
            item.appendChild(clashDot);
          }

          item.addEventListener('click', (e) => {
            e.stopPropagation();
            const found = this.findMovieMeta(m.movieId, data);
            if (found) {
              this.selectedMovie = found;
              this.selectedTargetDate = m.date;
              this.render();
            }
          });

          slotBody.appendChild(item);
        }
      } else {
        const emptyBtn = el('button', 'onair-movie-cal-empty');
        emptyBtn.type = 'button';
        emptyBtn.title = `Plan a movie for ${formatWeekdayAndDate(iso, data.todayDate)}`;
        emptyBtn.append(
          ICONS.plus(12),
          el('span', '', this.selectedTargetDate === iso ? 'Selected' : 'Plan'),
        );
        emptyBtn.addEventListener('click', () => {
          if (this.selectedMovie) {
            void this.handleSchedule(this.selectedMovie.movieId, iso);
          } else {
            this.selectedTargetDate = this.selectedTargetDate === iso ? null : iso;
            this.render();
          }
        });
        slotBody.appendChild(emptyBtn);
      }
      dayCol.appendChild(slotBody);

      // Drag-and-drop dropzone onto any evening column (hot-path cached to avoid 60Hz DOM writes)
      dayCol.addEventListener('dragenter', (e) => {
        e.preventDefault();
        setHoveredMovieDayCol(dayCol);
      });
      dayCol.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (hoveredMovieDayCol !== dayCol) {
          setHoveredMovieDayCol(dayCol);
        }
        if (e.dataTransfer) {
          const allowed = e.dataTransfer.effectAllowed;
          const wantsMove = activeMovieDragPayload?.kind === 'move';
          if (allowed === 'copy') {
            e.dataTransfer.dropEffect = 'copy';
          } else if (allowed === 'move') {
            e.dataTransfer.dropEffect = 'move';
          } else {
            e.dataTransfer.dropEffect = wantsMove ? 'move' : 'copy';
          }
        }
      });
      dayCol.addEventListener('dragleave', (e) => {
        const next = e.relatedTarget as Node | null;
        if (next && dayCol.contains(next)) return;
        if (hoveredMovieDayCol === dayCol) {
          setHoveredMovieDayCol(null);
        }
      });
      dayCol.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const payload = parseMovieDragPayload(e.dataTransfer);
        clearActiveMovieDrag();
        if (!payload?.movieId) return;
        if (payload.kind === 'move' && payload.fromDate) {
          if (payload.fromDate !== iso) {
            void this.handleReplanMovie(payload.movieId, payload.fromDate, iso);
          }
          return;
        }
        void this.handleSchedule(payload.movieId, iso);
      });

      grid.appendChild(dayCol);
    }
    sec.appendChild(grid);

    // Compact single-line strip for scheduled movies outside the currently visible 7-day window
    const outsideMovies = allSched.filter((m) => !visibleDates.has(m.date));
    if (outsideMovies.length > 0) {
      const laterBar = el('div', 'onair-movie-later-bar');
      laterBar.appendChild(el('span', 'onair-movie-later-label', 'Also planned:'));
      for (const m of outsideMovies.slice(0, 6)) {
        const chip = el('div', 'onair-movie-later-chip');
        const jumpBtn = el('button', 'onair-movie-later-jump');
        jumpBtn.type = 'button';
        jumpBtn.textContent = `${formatWeekdayAndDate(m.date, data.todayDate)} · ${m.title}`;
        jumpBtn.addEventListener('click', () => {
          const found = this.findMovieMeta(m.movieId, data);
          if (found) this.selectedMovie = found;
          this.selectedTargetDate = m.date;
          this.render();
        });
        const rmBtn = el('button', 'onair-movie-later-rm');
        rmBtn.type = 'button';
        rmBtn.setAttribute('aria-label', `Remove ${m.title} from ${m.date}`);
        rmBtn.appendChild(ICONS.close(10));
        rmBtn.addEventListener('click', () => void this.handleUnschedule(m.movieId, m.date));
        chip.append(jumpBtn, rmBtn);
        laterBar.appendChild(chip);
      }
      if (outsideMovies.length > 6) {
        laterBar.appendChild(el('span', 'onair-movie-later-more', `+${outsideMovies.length - 6} more`));
      }
      sec.appendChild(laterBar);
    }

    return sec;
  }

  // ---------- Left Bottom: Unified Watchlist / Browse / Search Shelf (Zero Duplicate Lists!) ----------
  private populateShelf(container: HTMLElement, data: MoviesPlanResponse): void {
    container.replaceChildren();
    const isSearching = this.searchQuery.trim().length > 0;

    const head = el('div', 'onair-movie-shelf-head');

    const renderFilterSortControls = (): HTMLElement => {
      const controls = el('div', 'onair-movie-shelf-controls');

      const unwatchedBtn = el(
        'button',
        `onair-movie-filter-pill ${this.browseUnwatchedOnly ? 'is-active' : ''}`,
        this.browseUnwatchedOnly ? 'Unwatched only ✓' : 'Unwatched only',
      );
      unwatchedBtn.type = 'button';
      unwatchedBtn.setAttribute('aria-pressed', String(this.browseUnwatchedOnly));
      unwatchedBtn.title = this.browseUnwatchedOnly
        ? 'Showing unwatched movies only. Click to include watched movies.'
        : 'Showing all movies. Click to hide watched movies.';
      unwatchedBtn.addEventListener('click', () => {
        this.browseUnwatchedOnly = !this.browseUnwatchedOnly;
        if (isSearching) {
          void this.runMovieSearch(this.searchQuery);
        } else {
          this.browseLoaded = false;
          this.populateShelf(container, data);
          void this.ensureBrowseLoaded('reset');
        }
      });

      const libFilterBtn = createLibraryFilterButton({
        kind: 'movies',
        onChanged: () => {
          if (isSearching) {
            void this.runMovieSearch(this.searchQuery);
          } else {
            this.browseLoaded = false;
            void this.ensureBrowseLoaded('reset');
          }
        },
      });

      const sortSel = document.createElement('select');
      sortSel.className = 'onair-movie-sort-select';
      sortSel.setAttribute('aria-label', 'Sort movies by');
      for (const opt of [
        { value: 'dateAdded' as MovieSortBy, label: 'Latest added' },
        { value: 'name' as MovieSortBy, label: 'A – Z' },
        { value: 'year' as MovieSortBy, label: 'Release year' },
        { value: 'runtime' as MovieSortBy, label: 'Shortest first' },
      ]) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        o.selected = this.browseSortBy === opt.value;
        sortSel.appendChild(o);
      }
      sortSel.addEventListener('change', () => {
        this.browseSortBy = sortSel.value as MovieSortBy;
        if (isSearching) {
          void this.runMovieSearch(this.searchQuery);
        } else {
          this.browseLoaded = false;
          this.populateShelf(container, data);
          void this.ensureBrowseLoaded('reset');
        }
      });

      controls.append(unwatchedBtn, libFilterBtn, sortSel);
      return controls;
    };

    if (isSearching) {
      head.appendChild(
        el('div', 'onair-movie-shelf-search-title', `Library Matches (${this.searchResults.length})`),
      );
      const right = el('div', 'onair-movie-shelf-right');
      right.appendChild(renderFilterSortControls());
      const clearLink = el('button', 'onair-btn-quiet onair-btn-xs', 'Back to Watchlist');
      clearLink.type = 'button';
      clearLink.addEventListener('click', () => {
        this.searchQuery = '';
        this.searchResults = [];
        this.render();
      });
      right.appendChild(clearLink);
      head.appendChild(right);
    } else {
      const tabs = el('div', 'onair-movie-shelf-tabs');
      tabs.setAttribute('role', 'tablist');

      const wlTab = el('button', 'onair-tab-btn', `Watchlist (${data.watchlist.length})`);
      wlTab.type = 'button';
      wlTab.setAttribute('role', 'tab');
      wlTab.setAttribute('aria-selected', String(this.shelfMode === 'watchlist'));
      wlTab.classList.toggle('is-active', this.shelfMode === 'watchlist');
      wlTab.addEventListener('click', () => {
        this.shelfMode = 'watchlist';
        this.populateShelf(container, data);
      });

      const browseTab = el('button', 'onair-tab-btn', 'Browse Library');
      browseTab.type = 'button';
      browseTab.setAttribute('role', 'tab');
      browseTab.setAttribute('aria-selected', String(this.shelfMode === 'browse'));
      browseTab.classList.toggle('is-active', this.shelfMode === 'browse');
      browseTab.addEventListener('click', () => {
        this.shelfMode = 'browse';
        void this.ensureBrowseLoaded();
        this.populateShelf(container, data);
      });

      tabs.append(wlTab, browseTab);
      head.appendChild(tabs);

      const right = el('div', 'onair-movie-shelf-right');
      if (this.shelfMode === 'browse') {
        right.appendChild(renderFilterSortControls());
      } else if (this.selectedTargetDate) {
        right.appendChild(
          el(
            'span',
            'onair-movie-target-pill',
            `Assigning to ${this.formatDateFriendly(this.selectedTargetDate, data)}`,
          ),
        );
      } else {
        right.appendChild(el('span', 'onair-movie-shelf-hint', 'Drag onto an evening above or click to plan'));
      }
      head.appendChild(right);
    }

    container.appendChild(head);

    const scroll = el('div', 'onair-movie-shelf-scroll');
    const plannedIds = this.browseUnwatchedOnly
      ? new Set<string>([
          ...data.watchlist.map((w) => w.movieId),
          ...this.allScheduled(data).map((s) => s.movieId),
        ])
      : null;

    const items = isSearching
      ? this.searchResults
      : this.shelfMode === 'watchlist'
        ? data.watchlist
        : this.browseMovies.filter(
            (m) => !this.browseUnwatchedOnly || (!m.isPlayed && !plannedIds?.has(m.movieId)),
          );

    if (!isSearching && this.shelfMode === 'browse' && this.browseLoading && items.length === 0) {
      scroll.appendChild(el('div', 'onair-movie-empty', 'Loading library movies…'));
    } else if (items.length === 0) {
      const msg = isSearching
        ? (this.browseUnwatchedOnly
            ? 'No matching unwatched movies found. Toggle off "Unwatched only" to include watched films.'
            : 'No matching movies found in your library.')
        : this.shelfMode === 'watchlist'
          ? 'Your watchlist is empty. Search above or switch to Browse Library to bookmark movies.'
          : (this.browseUnwatchedOnly
              ? 'No unwatched movies found in your library. Toggle off "Unwatched only" to browse watched films.'
              : 'No movies found in your Jellyfin library.');
      scroll.appendChild(el('div', 'onair-movie-empty', msg));
    } else {
      const grid = el('div', 'onair-movie-grid');
      const showAddedDate = (isSearching || this.shelfMode === 'browse') && this.browseSortBy === 'dateAdded';
      for (const movie of items) {
        grid.appendChild(this.renderCleanMovieCard(movie, data, showAddedDate));
      }
      scroll.appendChild(grid);

      if (!isSearching && this.shelfMode === 'browse' && this.browseHasMore) {
        const moreWrap = el('div', 'onair-movie-load-more-wrap');
        const moreBtn = el(
          'button',
          'onair-btn-quiet onair-movie-load-more',
          this.browseLoading ? 'Loading…' : 'Load more movies',
        );
        moreBtn.type = 'button';
        moreBtn.disabled = this.browseLoading;
        moreBtn.addEventListener('click', () => {
          void this.ensureBrowseLoaded('more');
        });
        moreWrap.appendChild(moreBtn);
        scroll.appendChild(moreWrap);
      }
    }

    container.appendChild(scroll);
  }

  private renderCleanMovieCard(
    movie: LibraryMovieItem,
    data: MoviesPlanResponse,
    showAddedDate = false,
  ): HTMLElement {
    const isSelected = this.selectedMovie?.movieId === movie.movieId;
    const inWatchlist = data.watchlist.some((w) => w.movieId === movie.movieId);
    const plannedDates = this.allScheduled(data)
      .filter((m) => m.movieId === movie.movieId)
      .map((m) => m.date);

    const card = el('div', 'onair-mcard');
    card.draggable = true;
    card.tabIndex = 0;
    card.dataset.movieId = movie.movieId;
    card.setAttribute('role', 'button');
    if (movie.isPlayed) card.classList.add('is-played');
    if (isSelected) card.classList.add('is-selected');

    card.addEventListener('dragstart', (e) => {
      card.classList.add('is-dragging');
      serializeMovieDragPayload(e.dataTransfer, {
        kind: 'schedule',
        movieId: movie.movieId,
      });
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('is-dragging');
      clearActiveMovieDrag();
    });

    card.addEventListener('click', () => {
      this.selectedMovie = movie;
      this.draftPauseEveningTv = null;
      this.render();
    });
    card.addEventListener('keydown', (e) => {
      if (e.target !== card) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.selectedMovie = movie;
        this.draftPauseEveningTv = null;
        this.render();
      }
    });

    card.appendChild(
      createPosterElement(movie.movieId, movie.imageTag, movie.title, 'onair-mcard-poster', 140),
    );

    const body = el('div', 'onair-mcard-body');

    const topRow = el('div', 'onair-mcard-top');
    const titleEl = el('div', 'onair-mcard-title', movie.title);
    titleEl.title = movie.title;

    const topActions = el('div', 'onair-mcard-top-actions');

    const watchedBtn = el('button', `onair-mcard-watched ${movie.isPlayed ? 'is-played' : ''}`);
    watchedBtn.type = 'button';
    watchedBtn.draggable = false;
    watchedBtn.title = movie.isPlayed ? 'Mark as unwatched' : 'Mark as watched';
    watchedBtn.setAttribute(
      'aria-label',
      movie.isPlayed ? `Mark ${movie.title} as unwatched` : `Mark ${movie.title} as watched`,
    );
    watchedBtn.setAttribute('aria-pressed', String(movie.isPlayed));
    watchedBtn.appendChild(ICONS.check());
    watchedBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    watchedBtn.addEventListener('dragstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    watchedBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.handleToggleMoviePlayed(movie.movieId, !movie.isPlayed);
    });

    const bmBtn = el('button', `onair-mcard-bm ${inWatchlist ? 'is-saved' : ''}`);
    bmBtn.type = 'button';
    bmBtn.draggable = false;
    bmBtn.title = inWatchlist ? 'Remove from Watchlist' : 'Save to Watchlist';
    bmBtn.setAttribute('aria-label', inWatchlist ? `Remove ${movie.title} from Watchlist` : `Save ${movie.title} to Watchlist`);
    bmBtn.setAttribute('aria-pressed', String(inWatchlist));
    bmBtn.appendChild(ICONS.bookmark(inWatchlist, 13));
    bmBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    bmBtn.addEventListener('dragstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    bmBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void (inWatchlist
        ? this.handleRemoveWatchlist(movie)
        : this.handleAddWatchlist(movie));
    });

    topActions.append(watchedBtn, bmBtn);
    topRow.append(titleEl, topActions);

    const metaParts: string[] = [];
    if (movie.productionYear) metaParts.push(String(movie.productionYear));
    if (movie.runtimeMinutes) metaParts.push(formatDuration(movie.runtimeMinutes));
    const addedStr = showAddedDate ? formatAddedRelative(movie.dateCreatedUtc) : null;
    if (addedStr) metaParts.push(addedStr);
    else if (movie.isPlayed) metaParts.push('Watched');
    const subEl = el('div', 'onair-mcard-sub', metaParts.join(' · '));

    const footRow = el('div', 'onair-mcard-foot');
    if (plannedDates.length > 0) {
      const label = this.formatDateFriendly(plannedDates[0], data);
      footRow.appendChild(
        el(
          'span',
          'onair-movie-date-pill',
          plannedDates.length > 1 ? `${label} +${plannedDates.length - 1}` : label,
        ),
      );
    }

    const targetIso = this.selectedTargetDate ?? data.todayDate;
    const alreadyOnTarget = plannedDates.includes(targetIso);
    const quickLabel = alreadyOnTarget
      ? `${this.formatDateFriendly(targetIso, data)} ✓`
      : this.selectedTargetDate
        ? `Assign ${formatShortDate(targetIso)}`
        : 'Tonight';

    const watchBtn = el('button', 'onair-mcard-watch');
    watchBtn.type = 'button';
    watchBtn.draggable = false;
    watchBtn.title = `Watch ${movie.title} now`;
    watchBtn.setAttribute('aria-label', `Watch ${movie.title} now`);
    watchBtn.append(ICONS.playFilled(), el('span', '', 'Watch'));
    watchBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    watchBtn.addEventListener('dragstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    watchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
      playJellyfinItem(movie.movieId);
    });

    const quickBtn = el(
      'button',
      `onair-mcard-quick ${alreadyOnTarget ? 'is-active' : ''}`,
      quickLabel,
    );
    quickBtn.type = 'button';
    quickBtn.draggable = false;
    quickBtn.addEventListener('dragstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    quickBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void (alreadyOnTarget
        ? this.handleUnschedule(movie.movieId, targetIso)
        : this.handleSchedule(movie.movieId, targetIso));
    });
    const footActions = el('div', 'onair-mcard-foot-actions');
    footActions.append(watchBtn, quickBtn);
    footRow.appendChild(footActions);

    body.append(topRow, subEl, footRow);
    card.appendChild(body);
    return card;
  }

  // ---------- Right Docked Scheduler Rail (Exact Same Architectural Language as TV Inspector!) ----------
  private renderRightRail(data: MoviesPlanResponse): HTMLElement {
    const aside = el('aside', 'onair-inspector onair-movie-rail');
    const occupied = collectOccupiedMovieDates(data);
    const freeEvenings = findNextFreeEvenings(data.todayDate, occupied, data.weekdayTvEveningLoads, 3);

    if (!this.selectedMovie) {
      aside.setAttribute('aria-label', 'Movie evening planner helper');
      const head = el('div', 'onair-unassigned-head');
      const titleWrap = el('div', 'onair-unassigned-title-wrap');
      titleWrap.append(
        el('h2', 'onair-unassigned-title', 'Plan a Movie Night'),
        el('p', 'onair-unassigned-sub', 'Click any movie to schedule, or drag a poster onto an evening.'),
      );
      head.appendChild(titleWrap);
      aside.appendChild(head);

      const body = el('div', 'onair-inspector-body');

      if (this.selectedTargetDate) {
        const targetCard = el('div', 'onair-movie-rail-target');
        targetCard.append(
          el('div', 'onair-inspector-label', 'Selected evening'),
          el('div', 'onair-movie-rail-target-date', this.formatDateFriendly(this.selectedTargetDate, data)),
          el('div', 'onair-inspector-hint', 'Click the Assign button on any movie card to pin it here.'),
        );
        const clearTarget = el('button', 'onair-btn-quiet onair-btn-xs', 'Clear selection');
        clearTarget.type = 'button';
        clearTarget.addEventListener('click', () => {
          this.selectedTargetDate = null;
          this.render();
        });
        targetCard.appendChild(clearTarget);
        body.appendChild(targetCard);
      }

      if (freeEvenings.length > 0) {
        const freeSec = el('div', 'onair-inspector-section');
        freeSec.appendChild(el('div', 'onair-inspector-label', 'Next open evenings'));
        const freeList = el('div', 'onair-movie-free-list');
        for (const ev of freeEvenings) {
          const btn = el('button', 'onair-movie-free-row');
          btn.type = 'button';
          btn.classList.toggle('is-active', this.selectedTargetDate === ev.date);
          btn.append(
            el('span', 'onair-movie-free-date', this.formatDateFriendly(ev.date, data)),
            el(
              'span',
              `onair-movie-cal-tv ${ev.tvCount === 0 ? 'is-free' : 'has-tv'}`,
              ev.tvCount === 0 ? 'Clear' : `${ev.tvCount} TV`,
            ),
          );
          btn.addEventListener('click', () => {
            this.selectedTargetDate = this.selectedTargetDate === ev.date ? null : ev.date;
            this.render();
          });
          freeList.appendChild(btn);
        }
        freeSec.appendChild(freeList);
        body.appendChild(freeSec);
      }

      const clashInfo = el('div', 'onair-inspector-section');
      clashInfo.append(
        el('div', 'onair-inspector-label', 'Evening TV clash rule'),
        el(
          'div',
          'onair-inspector-hint',
          this.defaultPauseSetting(data)
            ? 'Default: Movie Nights pause recurring evening Library TV on Home (overrideable per movie).'
            : 'Default: Movies appear alongside evening TV on Home (overrideable per movie).',
        ),
      );
      body.appendChild(clashInfo);

      aside.appendChild(body);
      return aside;
    }

    // Selected movie detail & smart scheduler rail
    const movie = this.selectedMovie;
    aside.setAttribute('aria-label', `Schedule ${movie.title}`);
    const defaultPause = this.defaultPauseSetting(data);
    const pauseValue = this.draftPauseEveningTv ?? defaultPause;
    const inWatchlist = data.watchlist.some((w) => w.movieId === movie.movieId);
    const movieSchedules = this.allScheduled(data).filter((m) => m.movieId === movie.movieId);

    const head = el('div', 'onair-inspector-head');
    head.appendChild(
      createPosterElement(movie.movieId, movie.imageTag, movie.title, 'onair-inspector-poster', 140),
    );
    const info = el('div', 'onair-inspector-title-wrap');
    const titleEl = el('h2', 'onair-inspector-title', movie.title);
    titleEl.title = movie.title;
    const metaBits: string[] = [];
    if (movie.productionYear) metaBits.push(String(movie.productionYear));
    if (movie.runtimeMinutes) metaBits.push(formatDuration(movie.runtimeMinutes));
    info.append(titleEl, el('div', 'onair-inspector-sub', metaBits.join(' · ')));

    const closeBtn = el('button', 'onair-inspector-close');
    closeBtn.type = 'button';
    closeBtn.title = 'Close movie planner';
    closeBtn.setAttribute('aria-label', 'Close movie planner');
    closeBtn.appendChild(ICONS.close());
    closeBtn.addEventListener('click', () => {
      this.selectedMovie = null;
      this.render();
    });

    head.append(info, closeBtn);
    aside.appendChild(head);

    const body = el('div', 'onair-inspector-body');

    const scheduleWithPause = (iso: string) => {
      const override = pauseValue === defaultPause ? null : pauseValue;
      void this.handleSchedule(movie.movieId, iso, override);
    };

    // 1. Quick Pick (Tonight / Tomorrow / Next Free)
    const quickSec = el('div', 'onair-inspector-section');
    quickSec.appendChild(el('div', 'onair-inspector-label', 'Quick schedule'));
    const quickRow = el('div', 'onair-movie-quick-grid');

    const isTonight = movieSchedules.some((s) => s.date === data.todayDate);
    const tonightBtn = el('button', `onair-movie-qbtn ${isTonight ? 'is-active' : ''}`, isTonight ? 'Tonight ✓' : 'Tonight');
    tonightBtn.type = 'button';
    tonightBtn.addEventListener('click', () => {
      if (isTonight) void this.handleUnschedule(movie.movieId, data.todayDate);
      else scheduleWithPause(data.todayDate);
    });

    const isTomorrow = movieSchedules.some((s) => s.date === data.tomorrowDate);
    const tmrBtn = el('button', `onair-movie-qbtn ${isTomorrow ? 'is-active' : ''}`, isTomorrow ? 'Tomorrow ✓' : 'Tomorrow');
    tmrBtn.type = 'button';
    tmrBtn.addEventListener('click', () => {
      if (isTomorrow) void this.handleUnschedule(movie.movieId, data.tomorrowDate);
      else scheduleWithPause(data.tomorrowDate);
    });

    quickRow.append(tonightBtn, tmrBtn);
    quickSec.appendChild(quickRow);

    if (freeEvenings[0]) {
      const nextFree = freeEvenings[0];
      const freeBtn = el('button', 'onair-movie-nextfree-btn');
      freeBtn.type = 'button';
      freeBtn.append(
        el('span', 'onair-movie-nextfree-lbl', 'Next free evening'),
        el('span', 'onair-movie-nextfree-date', this.formatDateFriendly(nextFree.date, data)),
      );
      freeBtn.addEventListener('click', () => scheduleWithPause(nextFree.date));
      quickSec.appendChild(freeBtn);
    }
    body.appendChild(quickSec);

    // 2. Smart Weekday Picker (Closest free vs Next)
    const wdSec = el('div', 'onair-inspector-section');
    const wdHead = el('div', 'onair-movie-rail-row');
    wdHead.appendChild(el('div', 'onair-inspector-label', 'Pick weekday'));
    const modeSeg = el('div', 'onair-sched-mode-seg');
    const freeModeBtn = el('button', 'onair-sched-mode-btn', 'Closest free');
    freeModeBtn.type = 'button';
    freeModeBtn.classList.toggle('is-active', this.weekdayMode === 'closestFree');
    freeModeBtn.addEventListener('click', () => {
      this.weekdayMode = 'closestFree';
      this.render();
    });
    const nextModeBtn = el('button', 'onair-sched-mode-btn', 'Next');
    nextModeBtn.type = 'button';
    nextModeBtn.classList.toggle('is-active', this.weekdayMode === 'next');
    nextModeBtn.addEventListener('click', () => {
      this.weekdayMode = 'next';
      this.render();
    });
    modeSeg.append(freeModeBtn, nextModeBtn);
    wdHead.appendChild(modeSeg);
    wdSec.appendChild(wdHead);

    const wdGrid = el('div', 'onair-movie-wd-grid');
    for (const day of ALL_WEEKDAYS) {
      const targetDate = this.weekdayMode === 'closestFree'
        ? resolveClosestFreeWeekday(data.todayDate, day, occupied)
        : resolveNextWeekday(data.todayDate, day);
      const isDateOccupied = occupied.has(targetDate);
      const load = getTvEveningLoadForDate(targetDate, data.weekdayTvEveningLoads);
      const tvCount = load ? load.libraryShowCount + load.airingShowCount : 0;

      const btn = el('button', 'onair-movie-wd-btn');
      btn.type = 'button';
      if (isDateOccupied) btn.classList.add('is-occupied');
      btn.title = `${this.weekdayMode === 'closestFree' ? 'Closest free' : 'Next'} ${WEEKDAY_SHORT[day]}: ${targetDate}${tvCount > 0 ? ` · ${tvCount} TV` : ' · Clear evening'}`;
      btn.append(
        el('span', 'onair-movie-wd-name', WEEKDAY_SHORT[day]),
        el('span', 'onair-movie-wd-date', formatShortDate(targetDate)),
        el('span', `onair-movie-wd-dot ${tvCount === 0 ? 'is-free' : 'has-tv'}`),
      );
      btn.addEventListener('click', () => scheduleWithPause(targetDate));
      wdGrid.appendChild(btn);
    }
    wdSec.appendChild(wdGrid);
    body.appendChild(wdSec);

    // 3. Any Future Date + TV Clash rule
    const customSec = el('div', 'onair-inspector-section');
    customSec.appendChild(el('label', 'onair-inspector-label', 'Any future date'));
    const dateRow = el('div', 'onair-movie-custom-row');
    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.className = 'onair-input onair-sched-date-input';
    dateInput.setAttribute('aria-label', 'Choose any future date for movie');
    dateInput.min = data.todayDate;
    const defaultCustom = this.customDateValue && this.customDateValue >= data.todayDate
      ? this.customDateValue
      : (freeEvenings[0]?.date ?? resolveClosestFreeWeekday(data.todayDate, 5 as IsoWeekday, occupied));
    dateInput.value = defaultCustom;
    this.customDateValue = defaultCustom;

    const assignBtn = el('button', 'onair-btn-primary onair-btn-xs', 'Assign');
    assignBtn.type = 'button';
    assignBtn.addEventListener('click', () => {
      if (dateInput.value.trim()) scheduleWithPause(dateInput.value.trim());
    });
    dateRow.append(dateInput, assignBtn);
    customSec.appendChild(dateRow);

    const dateHint = el('div', 'onair-inspector-hint');
    const updateDateHint = (iso: string) => {
      const load = getTvEveningLoadForDate(iso, data.weekdayTvEveningLoads);
      const count = load ? load.libraryShowCount + load.airingShowCount : 0;
      const parts: string[] = [];
      if (occupied.has(iso)) parts.push('Has movie');
      parts.push(count > 0 && load ? `${count} TV (${formatDuration(load.totalRuntimeMinutes)})` : 'Clear evening');
      dateHint.textContent = parts.join(' · ');
    };
    updateDateHint(defaultCustom);
    dateInput.addEventListener('change', () => {
      this.customDateValue = dateInput.value;
      updateDateHint(dateInput.value);
    });
    customSec.appendChild(dateHint);

    const pauseRow = el('label', 'onair-sched-pause-toggle');
    const pauseCheck = document.createElement('input');
    pauseCheck.type = 'checkbox';
    pauseCheck.checked = pauseValue;
    pauseCheck.addEventListener('change', () => {
      this.draftPauseEveningTv = pauseCheck.checked;
    });
    pauseRow.append(pauseCheck, el('span', '', 'Pause evening Library TV'));
    customSec.appendChild(pauseRow);
    body.appendChild(customSec);

    // 4. Active Scheduled Dates for this movie
    if (movieSchedules.length > 0) {
      const plannedSec = el('div', 'onair-inspector-section');
      plannedSec.appendChild(el('div', 'onair-inspector-label', 'Scheduled dates'));
      const list = el('div', 'onair-movie-planned-list');
      for (const sm of movieSchedules) {
        const row = el('div', 'onair-movie-planned-row');
        row.appendChild(el('span', 'onair-movie-planned-date', this.formatDateFriendly(sm.date, data)));
        const rm = el('button', 'onair-day-row-remove');
        rm.type = 'button';
        rm.title = `Unschedule ${sm.date}`;
        rm.setAttribute('aria-label', `Remove ${movie.title} from ${sm.date}`);
        rm.appendChild(ICONS.close(12));
        rm.addEventListener('click', () => void this.handleUnschedule(movie.movieId, sm.date));
        row.appendChild(rm);
        list.appendChild(row);
      }
      plannedSec.appendChild(list);
      body.appendChild(plannedSec);
    }

    aside.appendChild(body);

    // Footer: Mark Watched + Watchlist toggle
    const footer = el('div', 'onair-inspector-footer onair-movie-rail-footer');

    const watchedBtn = el(
      'button',
      `onair-btn-quiet onair-movie-rail-watched${movie.isPlayed ? ' is-played' : ''}`,
    );
    watchedBtn.type = 'button';
    watchedBtn.setAttribute('aria-pressed', String(movie.isPlayed));
    watchedBtn.append(
      ICONS.check(),
      el('span', '', movie.isPlayed ? 'Watched' : 'Mark Watched'),
    );
    watchedBtn.addEventListener('click', () => {
      void this.handleToggleMoviePlayed(movie.movieId, !movie.isPlayed);
    });

    const wlBtn = el('button', 'onair-btn-quiet');
    wlBtn.type = 'button';
    wlBtn.append(
      ICONS.bookmark(inWatchlist, 13),
      el('span', '', inWatchlist ? 'In Watchlist' : 'Watchlist'),
    );
    wlBtn.addEventListener('click', () => {
      void (inWatchlist ? this.handleRemoveWatchlist(movie) : this.handleAddWatchlist(movie));
    });
    footer.append(watchedBtn, wlBtn);
    aside.appendChild(footer);

    return aside;
  }

  private formatDateFriendly(iso: string, data: MoviesPlanResponse): string {
    if (iso === data.todayDate) return 'Tonight';
    if (iso === data.tomorrowDate) return 'Tomorrow';
    return formatWeekdayAndDate(iso, data.todayDate);
  }

  private async runMovieSearch(query: string): Promise<void> {
    const trimmed = query.trim();
    this.searchAbort?.abort();
    if (!trimmed) {
      this.searchResults = [];
      this.renderShelfOnly();
      return;
    }
    const ctrl = new AbortController();
    this.searchAbort = ctrl;
    try {
      this.searchResults = await onAirApi.searchMovies(trimmed, 36, {
        unwatchedOnly: this.browseUnwatchedOnly,
        excludePlanned: false,
        sortBy: this.browseSortBy,
        signal: ctrl.signal,
      });
      if (!ctrl.signal.aborted) {
        this.renderShelfOnly();
      }
    } catch {
      // Ignore aborted / transient errors.
    }
  }

  private enqueueMovieMutation(
    applyOptimistic: (current: MoviesPlanResponse) => MoviesPlanResponse,
    commitServer: () => Promise<MoviesPlanResponse>,
    notifyHome: boolean,
    errorMessage: string,
  ): Promise<void> {
    if (!this.data) return Promise.resolve();
    const rollback = this.data;
    const seq = ++this.mutationSeq;

    // 0ms immediate local update
    this.data = applyOptimistic(this.data);
    this.render();

    const job = this.mutationChain.then(async () => {
      try {
        const fresh = await commitServer();
        if (notifyHome) this.callbacks.onMoviesMutated();
        if (this.managedDialog && this.mutationSeq === seq) {
          this.data = fresh;
          this.render();
        }
      } catch {
        if (this.managedDialog && this.mutationSeq === seq) {
          this.data = rollback;
          this.showNotice(errorMessage);
        }
      }
    });

    this.mutationChain = job.catch(() => {});
    return job;
  }

  private handleSchedule(
    movieId: string,
    date: string,
    pauseEveningTvOverride?: boolean | null,
  ): Promise<void> {
    if (!this.data) return Promise.resolve();
    const meta = this.findMovieMeta(movieId, this.data);
    return this.enqueueMovieMutation(
      (cur) =>
        meta
          ? applyOptimisticScheduleMovie(cur, meta, date, pauseEveningTvOverride)
          : cur,
      () => onAirApi.scheduleMovie(movieId, date, pauseEveningTvOverride),
      true,
      'Could not schedule movie. Please try again.',
    );
  }

  private handleUnschedule(movieId: string, date: string): Promise<void> {
    return this.enqueueMovieMutation(
      (cur) => applyOptimisticUnscheduleMovie(cur, movieId, date),
      () => onAirApi.unscheduleMovie(movieId, date),
      true,
      'Could not unschedule movie.',
    );
  }

  private handleReplanMovie(movieId: string, fromDate: string, toDate: string): Promise<void> {
    if (!this.data || fromDate === toDate) return Promise.resolve();
    const existing = this.allScheduled(this.data).find(
      (m) => m.movieId === movieId && m.date === fromDate,
    );
    const prevOverride = existing?.pauseEveningTvOverride;
    if (this.selectedTargetDate === fromDate) {
      this.selectedTargetDate = toDate;
    }

    return this.enqueueMovieMutation(
      (cur) => applyOptimisticMoveMovie(cur, movieId, fromDate, toDate),
      async () => {
        await onAirApi.unscheduleMovie(movieId, fromDate);
        return await onAirApi.scheduleMovie(movieId, toDate, prevOverride);
      },
      true,
      'Could not move movie to the new evening.',
    );
  }

  private handleToggleMoviePlayed(movieId: string, played: boolean): Promise<void> {
    const prevBrowse = this.browseMovies;
    const prevSearch = this.searchResults;
    const prevSelected = this.selectedMovie;

    this.browseMovies = this.browseMovies.map((m) =>
      m.movieId === movieId ? { ...m, isPlayed: played } : m,
    );
    this.searchResults = this.searchResults.map((m) =>
      m.movieId === movieId ? { ...m, isPlayed: played } : m,
    );
    if (this.selectedMovie?.movieId === movieId) {
      this.selectedMovie = { ...this.selectedMovie, isPlayed: played };
    }

    return this.enqueueMovieMutation(
      (cur) => applyOptimisticSetMoviePlayed(cur, movieId, played),
      async () => {
        try {
          return await onAirApi.setMoviePlayed(movieId, played);
        } catch (err) {
          this.browseMovies = prevBrowse;
          this.searchResults = prevSearch;
          this.selectedMovie = prevSelected;
          throw err;
        }
      },
      true,
      'Could not update watched status.',
    );
  }

  private handleAddWatchlist(movie: LibraryMovieItem): Promise<void> {
    return this.enqueueMovieMutation(
      (cur) => applyOptimisticWatchlistToggle(cur, movie, true),
      () => onAirApi.addToWatchlist(movie.movieId),
      false,
      'Could not update watchlist.',
    );
  }

  private handleRemoveWatchlist(movie: LibraryMovieItem): Promise<void> {
    return this.enqueueMovieMutation(
      (cur) => applyOptimisticWatchlistToggle(cur, movie, false),
      () => onAirApi.removeFromWatchlist(movie.movieId),
      false,
      'Could not update watchlist.',
    );
  }
}
