import { partitionAndSortShows } from '../core/listSort';
import { computeShowWeeklyStats, getShowDaySlots } from '../core/matrix';
import { DAY_PART_LABEL, formatDuration, formatShortDate, WEEKDAY_SHORT } from '../core/time';
import type { IsoWeekday, TrackedShowView } from '../core/types';
import { createPosterElement, dayPartIcon, el } from './dom';

export interface ListViewCallbacks {
  selectedSeriesId: string | null;
  sessionAddedIds: ReadonlySet<string>;
  onSelectShow: (seriesId: string, day: IsoWeekday | null) => void;
  onMoveToWaiting: (seriesId: string) => void;
}

export function renderListView(
  shows: readonly TrackedShowView[],
  hideHiatus: boolean,
  callbacks: ListViewCallbacks,
): HTMLElement {
  const wrap = el('div', 'onair-list-view');
  const filtered = hideHiatus ? shows.filter((s) => !s.isHiatus) : shows;

  if (filtered.length === 0) {
    wrap.appendChild(
      el(
        'div',
        'onair-empty-state',
        shows.length === 0
          ? 'No TV shows tracked yet. Search your Jellyfin library above to add shows.'
          : 'All tracked shows are currently on hiatus (disable "Hide hiatus" to view them).',
      ),
    );
    return wrap;
  }

  const { recentlyAdded, alphabetical } = partitionAndSortShows(
    filtered,
    Date.now(),
    48,
    callbacks.sessionAddedIds,
  );

  if (recentlyAdded.length > 0) {
    wrap.appendChild(el('div', 'onair-list-group-label', 'Recently Added'));
    const recentList = el('div', 'onair-list-rows');
    for (const show of recentlyAdded) {
      recentList.appendChild(renderShowRow(show, callbacks, true));
    }
    wrap.appendChild(recentList);
  }

  if (alphabetical.length > 0) {
    if (recentlyAdded.length > 0) {
      wrap.appendChild(el('div', 'onair-list-group-label', 'A – Z'));
    }
    const alphaList = el('div', 'onair-list-rows');
    for (const show of alphabetical) {
      alphaList.appendChild(renderShowRow(show, callbacks, false));
    }
    wrap.appendChild(alphaList);
  }

  return wrap;
}

function renderShowRow(
  show: TrackedShowView,
  callbacks: ListViewCallbacks,
  isRecent: boolean,
): HTMLElement {
  const row = el('div', 'onair-list-row');
  if (show.seriesId === callbacks.selectedSeriesId) row.classList.add('is-selected');
  if (show.isHiatus) row.classList.add('is-hiatus');

  row.appendChild(
    createPosterElement(show.seriesId, show.imageTag, show.title, 'onair-list-poster', 96, 'auto', show.externalPosterUrl),
  );

  const info = el('div', 'onair-list-info');
  const titleLine = el('div', 'onair-list-title-line');
  titleLine.appendChild(el('span', 'onair-list-title', show.title));

  if (isRecent) {
    titleLine.appendChild(el('span', 'onair-tag is-new', 'New'));
  }

  if (show.mode === 'airing') {
    titleLine.appendChild(
      el('span', `onair-tag ${show.isHiatus ? 'is-hiatus' : 'is-airing'}`, show.isHiatus ? 'Hiatus' : 'Airing'),
    );
  } else {
    titleLine.appendChild(el('span', 'onair-tag is-library', 'Library'));
  }

  if (show.isEnded) {
    titleLine.appendChild(el('span', 'onair-tag is-ended', 'Ended'));
  }

  info.appendChild(titleLine);

  // Schedule summary chips
  const schedLine = el('div', 'onair-list-schedule');
  if (show.mode === 'airing' && show.weekdays.length === 0) {
    const offsetStr = show.airOffsetDays > 0 ? ` (+${show.airOffsetDays}d)` : '';
    const hint = show.isHiatus && show.nextAirDate
      ? `Next air: ${formatShortDate(show.nextAirDate)}`
      : `On air day${offsetStr} · ${DAY_PART_LABEL[show.preferredTimeOfDay]}`;
    schedLine.appendChild(el('span', 'onair-list-sched-chip', hint));
  } else if (show.weekdays.length === 0) {
    schedLine.appendChild(el('span', 'onair-list-sched-chip is-unassigned', 'Unassigned — drag onto Week grid or click to pick days'));
  } else {
    for (const day of show.weekdays) {
      const slots = getShowDaySlots(show, day);
      const chip = el('span', 'onair-list-sched-chip');
      chip.title = `${WEEKDAY_SHORT[day]} · ${slots.map((s) => DAY_PART_LABEL[s]).join(', ')}`;
      chip.appendChild(el('span', '', WEEKDAY_SHORT[day]));
      for (const s of slots) {
        chip.appendChild(dayPartIcon(s, 11));
      }
      schedLine.appendChild(chip);
    }
  }
  info.appendChild(schedLine);

  const stats = computeShowWeeklyStats(show);
  const right = el('div', 'onair-list-right');
  right.appendChild(
    el(
      'span',
      'onair-list-runtime',
      show.isHiatus ? '—' : `${stats.slotCount}× · ${formatDuration(stats.totalMinutes)}`,
    ),
  );

  const waitBtn = el('button', 'onair-btn-quiet onair-btn-xs', 'Waiting');
  waitBtn.type = 'button';
  waitBtn.title = 'Move to Waiting for next season';
  waitBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onMoveToWaiting(show.seriesId);
  });
  right.appendChild(waitBtn);

  row.append(info, right);
  row.addEventListener('click', () => {
    callbacks.onSelectShow(show.seriesId, show.weekdays[0] ?? null);
  });

  return row;
}
