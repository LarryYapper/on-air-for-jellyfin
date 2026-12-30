import { getShowDaySlots } from '../core/matrix';
import { DAY_PART_SHORT, formatShortDate, WEEKDAY_SHORT } from '../core/time';
import type { TrackedShowView } from '../core/types';
import { createPosterElement, el } from './dom';

export interface WaitingViewCallbacks {
  onRestoreShow: (seriesId: string) => void;
  onRemoveShow: (seriesId: string) => void;
}

export function renderWaitingView(
  waitingShows: readonly TrackedShowView[],
  tmdbConfigured: boolean,
  callbacks: WaitingViewCallbacks,
): HTMLElement {
  const wrap = el('div', 'onair-waiting-view');

  if (waitingShows.length === 0) {
    wrap.appendChild(
      el(
        'div',
        'onair-empty-state',
        'No shows waiting for a new season. Click any show in your schedule and select "Waiting for season" to park it here while keeping its saved slots.',
      ),
    );
    return wrap;
  }

  const list = el('div', 'onair-waiting-list');
  for (const show of waitingShows) {
    const card = el('div', 'onair-waiting-card');
    if (show.hasNewSeasonAvailable) {
      card.classList.add('is-new-season');
    }

    card.appendChild(
      createPosterElement(show.seriesId, show.imageTag, show.title, 'onair-waiting-poster', 120, 'auto', show.externalPosterUrl),
    );

    const body = el('div', 'onair-waiting-body');
    const topLine = el('div', 'onair-waiting-topline');
    topLine.appendChild(el('span', 'onair-waiting-title', show.title));

    if (show.hasNewSeasonAvailable) {
      const label = show.newEpisodeCode
        ? `New season available! (${show.newEpisodeCode})`
        : 'New season available!';
      topLine.appendChild(el('span', 'onair-new-season-pill', label));
    } else if (show.nextAirDate) {
      const epStr = show.nextEpisodeCode ? ` (${show.nextEpisodeCode})` : '';
      topLine.appendChild(
        el('span', 'onair-returns-pill', `Returns ${formatShortDate(show.nextAirDate)}${epStr}`),
      );
    } else {
      topLine.appendChild(el('span', 'onair-waiting-muted-pill', 'Waiting for new episodes'));
    }
    if (show.waitingReason) {
      topLine.appendChild(el('span', 'onair-waiting-reason-pill', show.waitingReason));
    }
    body.appendChild(topLine);

    // Preserved cadence preview
    const savedLine = el('div', 'onair-waiting-saved');
    if (show.mode === 'airing' && show.weekdays.length === 0) {
      savedLine.textContent = `Saved cadence: Airing (On air day${show.airOffsetDays > 0 ? ` +${show.airOffsetDays}d` : ''} · ${show.preferredTimeOfDay})`;
    } else if (show.weekdays.length > 0) {
      const slotsDesc = show.weekdays
        .map((d) => `${WEEKDAY_SHORT[d]} ${getShowDaySlots(show, d).map((p) => DAY_PART_SHORT[p]).join('/')}`)
        .join(', ');
      savedLine.textContent = `Saved cadence: ${slotsDesc}`;
    } else {
      savedLine.textContent = 'Saved cadence: ready to schedule';
    }
    body.appendChild(savedLine);

    const actions = el('div', 'onair-waiting-actions');
    const restoreBtn = el(
      'button',
      show.hasNewSeasonAvailable ? 'onair-btn-success' : 'onair-btn-quiet',
      'Restore to schedule',
    );
    restoreBtn.type = 'button';
    restoreBtn.addEventListener('click', () => callbacks.onRestoreShow(show.seriesId));

    const removeBtn = el('button', 'onair-btn-danger-text', 'Remove');
    removeBtn.type = 'button';
    removeBtn.addEventListener('click', () => callbacks.onRemoveShow(show.seriesId));

    actions.append(restoreBtn, removeBtn);
    card.append(body, actions);
    list.appendChild(card);
  }

  wrap.appendChild(list);

  if (!tmdbConfigured) {
    wrap.appendChild(
      el(
        'div',
        'onair-waiting-footnote',
        'Checking your Jellyfin library for new episodes. An admin can optionally add a TMDB API key in Dashboard → Plugins → On Air to show upcoming return dates before files arrive.',
      ),
    );
  }

  return wrap;
}
