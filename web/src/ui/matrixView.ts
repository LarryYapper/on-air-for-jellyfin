import type { DragPayload, SlotCoord } from '../core/dragDrop';
import { pauseImagePreloading, resumeImagePreloading } from '../core/imagePreloader';
import { computeCellMetrics, computeDaySummary } from '../core/matrix';
import {
  ALL_DAY_PARTS,
  ALL_WEEKDAYS,
  DAY_PART_LABEL,
  formatDuration,
  formatShortDate,
  WEEKDAY_SHORT,
} from '../core/time';
import type { IsoWeekday, WeekCell, WeekGridEntry, WeekMovieEntry, WeekPlanResponse } from '../core/types';
import { createPosterElement, dayPartIcon, el, ICONS } from './dom';

const DRAG_MIME = 'application/x-onair-drag';
const DRAG_PRELOAD_PAUSE = 'onair-grid-drag';
let activeDragPayload: DragPayload | null = null;

// Hot-path cache: the single grid cell currently highlighted as a drop target. DOM classes are only
// mutated when the pointer enters a DIFFERENT cell, so 60Hz dragover events cause zero redundant writes.
let hoveredDropCell: HTMLElement | null = null;

function setHoveredDropCell(cell: HTMLElement | null): void {
  if (hoveredDropCell === cell) return;
  hoveredDropCell?.classList.remove('is-drop-target', 'is-drag-over');
  hoveredDropCell = cell;
  cell?.classList.add('is-drop-target', 'is-drag-over');
}

function setDraggingDialogClass(active: boolean): void {
  const openDialog = document.querySelector<HTMLElement>('dialog.onair-modal[open]');
  if (openDialog) {
    openDialog.classList.toggle('is-dragging-active', active);
  }
}

export interface MatrixViewCallbacks {
  selectedSeriesId: string | null;
  selectedDay: IsoWeekday | null;
  onSelectTile: (seriesId: string, weekday: IsoWeekday) => void;
  onRemoveSlot: (seriesId: string, slot: SlotCoord) => void;
  onDropOnCell: (payload: DragPayload, target: SlotCoord, forceDuplicate: boolean) => void;
  onOpenMovies?: () => void;
}

export function serializeDragPayload(dt: DataTransfer | null, payload: DragPayload): void {
  activeDragPayload = payload;
  // Keep the browser's connection pool + main thread free while dragging.
  pauseImagePreloading(DRAG_PRELOAD_PAUSE);
  setDraggingDialogClass(true);
  if (!dt) return;
  const raw = JSON.stringify(payload);
  try {
    dt.setData(DRAG_MIME, raw);
    dt.setData('text/plain', raw);
    dt.effectAllowed = 'copyMove';
  } catch {
    // Some synthetic/restricted DataTransfer instances ignore setData/effectAllowed.
  }
}

export function clearActiveDragPayload(): void {
  activeDragPayload = null;
  setHoveredDropCell(null);
  setDraggingDialogClass(false);
  resumeImagePreloading(DRAG_PRELOAD_PAUSE);
}

export function parseDragPayload(dt: DataTransfer | null): DragPayload | null {
  if (dt) {
    const raw = dt.getData(DRAG_MIME) || dt.getData('text/plain');
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as DragPayload;
        if (parsed && typeof parsed.seriesId === 'string' && typeof parsed.kind === 'string') {
          return parsed;
        }
      } catch {
        // Fall through to in-memory payload.
      }
    }
  }
  return activeDragPayload;
}

export function renderMatrixView(
  plan: WeekPlanResponse,
  callbacks: MatrixViewCallbacks,
): HTMLElement {
  const wrapper = el('div', 'onair-matrix-wrap');
  const grid = el('div', 'onair-matrix-grid');

  // Column header row
  grid.appendChild(el('div', 'onair-matrix-corner'));
  for (const part of ALL_DAY_PARTS) {
    const colHead = el('div', 'onair-matrix-colhead');
    const budget = plan.preferences.slotBudgets[part];
    const nameEl = el('span', 'onair-matrix-colhead-name');
    nameEl.append(dayPartIcon(part, 13), el('span', '', DAY_PART_LABEL[part]));
    colHead.append(
      nameEl,
      el('span', 'onair-matrix-colhead-budget', formatDuration(budget)),
    );
    grid.appendChild(colHead);
  }

  // Index cells for O(1) lookup
  const cellIndex = new Map<string, WeekCell>();
  for (const cell of plan.cells) {
    cellIndex.set(`${cell.weekday}:${cell.dayPart}`, cell);
  }

  // 7 rows (Mon-Sun) x 3 columns (Morning/Afternoon/Evening)
  for (const day of ALL_WEEKDAYS) {
    const daySummary = computeDaySummary(day, plan.cells, plan.preferences.dailyBudgets);
    const rowHead = el('div', 'onair-matrix-rowhead');
    if (day === plan.currentIsoWeekday) {
      rowHead.classList.add('is-today');
    }

    const dayLabel = el('span', 'onair-day-pill', WEEKDAY_SHORT[day]);
    rowHead.appendChild(dayLabel);

    // Very small daily total directly under the weekday label
    if (daySummary.totalRuntimeMinutes > 0) {
      const totalBadge = el('span', `onair-day-total is-budget-${daySummary.status}`);
      if (daySummary.status === 'over') {
        totalBadge.appendChild(ICONS.warn());
      }
      totalBadge.append(document.createTextNode(formatDuration(daySummary.totalRuntimeMinutes)));

      const limitHint =
        daySummary.dailyBudgetMinutes > 0
          ? `${formatDuration(daySummary.totalRuntimeMinutes)} / ${formatDuration(daySummary.dailyBudgetMinutes)}${daySummary.isOverride ? ' custom' : ''} daily limit`
          : `${formatDuration(daySummary.totalRuntimeMinutes)} scheduled on ${WEEKDAY_SHORT[day]}`;
      totalBadge.title = limitHint;
      rowHead.appendChild(totalBadge);
    }

    grid.appendChild(rowHead);

    for (const part of ALL_DAY_PARTS) {
      const cell = cellIndex.get(`${day}:${part}`) ?? {
        weekday: day,
        dayPart: part,
        totalRuntimeMinutes: 0,
        budgetMinutes: plan.preferences.slotBudgets[part],
        entries: [],
      };
      grid.appendChild(renderCell(cell, plan, callbacks));
    }
  }

  wrapper.appendChild(grid);
  return wrapper;
}

function renderCell(
  cell: WeekCell,
  plan: WeekPlanResponse,
  callbacks: MatrixViewCallbacks,
): HTMLElement {
  const metrics = computeCellMetrics(cell, plan.preferences.hideHiatus);
  const cellEl = el('div', `onair-matrix-cell is-budget-${metrics.status}`);
  if (cell.weekday === plan.currentIsoWeekday) {
    cellEl.classList.add('is-today-row');
  }
  cellEl.dataset.weekday = String(cell.weekday);
  cellEl.dataset.dayPart = cell.dayPart;

  // Top-right runtime readout (excludes hiatus shows; non-color warning icon when over budget)
  if (metrics.totalRuntimeMinutes > 0) {
    const totalEl = el('span', 'onair-cell-runtime');
    if (metrics.status === 'over') {
      totalEl.appendChild(ICONS.warn());
    }
    totalEl.append(document.createTextNode(formatDuration(metrics.totalRuntimeMinutes)));
    totalEl.title = `${formatDuration(metrics.totalRuntimeMinutes)} / ${formatDuration(metrics.budgetMinutes)} slot budget`;
    cellEl.appendChild(totalEl);
  }

  // Poster tiles strip (recurring TV shows + subtle dated ochre movie tiles for current week)
  const tilesEl = el('div', 'onair-cell-tiles');
  const movieSlot = plan.preferences.defaultMovieDayPart ?? 'evening';
  const moviePauseActive = Boolean(cell.hasMoviePause && cell.dayPart === movieSlot);
  const pausedByTitles = (cell.scheduledMovies ?? [])
    .filter((m) => m.effectivePauseEveningTv)
    .map((m) => m.title);

  for (const entry of metrics.visibleEntries) {
    const isPausedByMovie = moviePauseActive && entry.mode === 'library' && !entry.isHiatus;
    tilesEl.appendChild(renderTile(entry, callbacks, isPausedByMovie, pausedByTitles));
  }
  if (cell.scheduledMovies && cell.scheduledMovies.length > 0) {
    for (const movie of cell.scheduledMovies) {
      tilesEl.appendChild(renderMovieTile(movie, callbacks));
    }
  }
  cellEl.appendChild(tilesEl);

  // Proportional segmented micro-bar along the bottom edge
  const barEl = el('div', 'onair-cell-microbar');
  if (metrics.segments.length > 0) {
    for (const seg of metrics.segments) {
      const segEl = el('span', `onair-microbar-seg is-${seg.mode}`);
      segEl.style.width = `${seg.widthPercent}%`;
      segEl.title = `${seg.title} · ${formatDuration(seg.minutes)}`;
      barEl.appendChild(segEl);
    }
  }
  cellEl.appendChild(barEl);

  // Drag-and-drop cell target handlers (matching effectAllowed strictly so Chromium/Edge/Firefox NEVER reject drops!)
  cellEl.addEventListener('dragenter', (e) => {
    e.preventDefault();
    setHoveredDropCell(cellEl);
  });

  cellEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (hoveredDropCell !== cellEl) {
      setHoveredDropCell(cellEl);
    }
    if (e.dataTransfer) {
      const allowed = e.dataTransfer.effectAllowed;
      const wantsCopy =
        activeDragPayload?.kind === 'add-from-search' ||
        activeDragPayload?.kind === 'duplicate' ||
        e.altKey ||
        e.ctrlKey;
      if (allowed === 'copy') {
        e.dataTransfer.dropEffect = 'copy';
      } else if (allowed === 'move') {
        e.dataTransfer.dropEffect = 'move';
      } else {
        e.dataTransfer.dropEffect = wantsCopy ? 'copy' : 'move';
      }
    }
  });

  cellEl.addEventListener('dragleave', (e) => {
    const next = e.relatedTarget as Node | null;
    if (next && cellEl.contains(next)) return;
    if (hoveredDropCell === cellEl) {
      setHoveredDropCell(null);
    }
  });

  cellEl.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = parseDragPayload(e.dataTransfer);
    clearActiveDragPayload();
    if (!payload) return;
    const forceDuplicate = payload.kind === 'duplicate' || e.altKey || e.ctrlKey;
    callbacks.onDropOnCell(
      payload,
      { weekday: cell.weekday, dayPart: cell.dayPart },
      forceDuplicate,
    );
  });

  return cellEl;
}

function renderMovieTile(
  movie: WeekMovieEntry,
  callbacks: MatrixViewCallbacks,
): HTMLElement {
  const tile = el('button', 'onair-poster-tile is-movie');
  tile.type = 'button';
  if (movie.isPlayed) tile.classList.add('is-played');

  const behaviorNote = movie.effectivePauseEveningTv
    ? 'Pauses evening Library TV on Home'
    : 'Coexists with evening TV';
  const tipParts = [
    movie.title,
    `Movie · ${formatShortDate(movie.date)}`,
    formatDuration(movie.runtimeMinutes),
    behaviorNote,
    'Click to manage in Evening Movies',
  ];
  tile.title = tipParts.join(' · ');
  tile.setAttribute(
    'aria-label',
    `${movie.title}, movie on ${formatShortDate(movie.date)}, ${formatDuration(movie.runtimeMinutes)}, ${behaviorNote}`,
  );

  const poster = createPosterElement(
    movie.movieId,
    movie.imageTag,
    movie.title,
    'onair-tile-img',
    160,
  );
  tile.appendChild(poster);

  const badge = el('span', 'onair-tile-movie-badge');
  badge.setAttribute('aria-hidden', 'true');
  badge.appendChild(ICONS.film());
  tile.appendChild(badge);

  tile.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onOpenMovies?.();
  });

  return tile;
}

function renderTile(
  entry: WeekGridEntry,
  callbacks: MatrixViewCallbacks,
  isPausedByMovie = false,
  pausedByTitles: readonly string[] = [],
): HTMLElement {
  const tile = el('div', 'onair-poster-tile');
  tile.draggable = true;
  tile.tabIndex = 0;
  tile.setAttribute('role', 'button');
  tile.classList.add(entry.mode === 'airing' ? 'is-airing' : 'is-library');
  if (entry.isHiatus) tile.classList.add('is-hiatus');
  if (isPausedByMovie) tile.classList.add('is-movie-paused');

  const isSelected = callbacks.selectedSeriesId === entry.seriesId;
  if (isSelected) {
    tile.classList.add('is-selected');
    if (callbacks.selectedDay === entry.weekday) {
      tile.classList.add('is-selected-primary');
    }
  }

  // Tooltip & accessible name
  const tipParts = [entry.title, formatDuration(entry.effectiveRuntimeMinutes)];
  if (entry.isHiatus) {
    tipParts.push(
      entry.nextAirDate
        ? `On hiatus · Next: ${formatShortDate(entry.nextAirDate)}`
        : 'On hiatus · Next date TBA',
    );
  } else if (entry.mode === 'airing' && entry.episodeCode) {
    tipParts.push(entry.episodeCode);
  }
  if (isPausedByMovie) {
    tipParts.push(
      pausedByTitles.length > 0
        ? `Paused this week for Movie Night (${pausedByTitles.join(', ')})`
        : 'Paused this week for Movie Night',
    );
  }
  tile.title = tipParts.join(' · ');
  tile.setAttribute(
    'aria-label',
    `${entry.title}, ${WEEKDAY_SHORT[entry.weekday]} ${DAY_PART_LABEL[entry.dayPart]}, ${formatDuration(entry.effectiveRuntimeMinutes)}${entry.isHiatus ? ', on hiatus' : ''}`,
  );

  const poster = createPosterElement(
    entry.seriesId,
    entry.imageTag,
    entry.title,
    'onair-tile-img',
    160,
    'auto',
    entry.externalPosterUrl,
  );
  tile.appendChild(poster);

  // Airing live dot OR hiatus pause badge (bottom-left)
  if (entry.isHiatus) {
    const pauseBadge = el('span', 'onair-tile-hiatus-badge');
    pauseBadge.setAttribute('aria-hidden', 'true');
    pauseBadge.appendChild(ICONS.pause());
    tile.appendChild(pauseBadge);
  } else if (entry.mode === 'airing') {
    const dot = el('span', 'onair-tile-airing-dot');
    dot.setAttribute('aria-hidden', 'true');
    tile.appendChild(dot);
  }

  // Top-right '×' button — removes only this single slot
  const removeBtn = el('button', 'onair-tile-remove-btn');
  removeBtn.type = 'button';
  removeBtn.title = 'Remove this slot';
  removeBtn.setAttribute(
    'aria-label',
    `Remove ${entry.title} from ${WEEKDAY_SHORT[entry.weekday]} ${DAY_PART_LABEL[entry.dayPart]}`,
  );
  removeBtn.appendChild(ICONS.close());
  removeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onRemoveSlot(entry.seriesId, { weekday: entry.weekday, dayPart: entry.dayPart });
  });
  tile.appendChild(removeBtn);

  // Bottom-right '+' drag handle — drag onto any cell to duplicate (no modifier key needed!)
  const dupHandle = el('span', 'onair-tile-dup-handle');
  dupHandle.draggable = true;
  dupHandle.title = 'Drag to duplicate into another slot';
  dupHandle.setAttribute('aria-hidden', 'true');
  dupHandle.appendChild(ICONS.plus());
  dupHandle.addEventListener('click', (e) => e.stopPropagation());
  dupHandle.addEventListener('dragstart', (e) => {
    e.stopPropagation();
    tile.classList.add('is-dragging');
    serializeDragPayload(e.dataTransfer, {
      kind: 'duplicate',
      seriesId: entry.seriesId,
      source: { weekday: entry.weekday, dayPart: entry.dayPart },
    });
    if (e.dataTransfer) {
      e.dataTransfer.setDragImage(tile, 20, 29);
    }
  });
  dupHandle.addEventListener('dragend', () => {
    tile.classList.remove('is-dragging');
    clearActiveDragPayload();
  });
  tile.appendChild(dupHandle);

  // Dragging tile itself moves this slot (or duplicates if Alt/Ctrl held)
  tile.addEventListener('dragstart', (e) => {
    tile.classList.add('is-dragging');
    serializeDragPayload(e.dataTransfer, {
      kind: 'move',
      seriesId: entry.seriesId,
      source: { weekday: entry.weekday, dayPart: entry.dayPart },
    });
  });
  tile.addEventListener('dragend', () => {
    tile.classList.remove('is-dragging');
    clearActiveDragPayload();
  });

  // Click or keyboard activation opens quiet docked inspector highlighting this day
  tile.addEventListener('click', () => {
    callbacks.onSelectTile(entry.seriesId, entry.weekday);
  });
  tile.addEventListener('keydown', (e) => {
    if (e.target !== tile) return;
    if (e.key === 'Enter') {
      callbacks.onSelectTile(entry.seriesId, entry.weekday);
    } else if (e.key === ' ') {
      e.preventDefault();
    }
  });
  tile.addEventListener('keyup', (e) => {
    if (e.target !== tile) return;
    if (e.key === ' ') {
      callbacks.onSelectTile(entry.seriesId, entry.weekday);
    }
  });

  return tile;
}
