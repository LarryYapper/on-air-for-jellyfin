import { formatDuration } from '../core/time';
import type { TrackedShowView, UnassignedWatchingShow } from '../core/types';
import { createPosterElement, el, ICONS } from './dom';
import { clearActiveDragPayload, serializeDragPayload } from './matrixView';

export interface UnassignedPanelCallbacks {
  onClose: () => void;
  onSelectTrackedShow: (seriesId: string) => void;
  onQuickAddWatchingShow: (show: UnassignedWatchingShow) => void;
  onDismissUnassignedShow?: (seriesId: string, isTracked: boolean) => void;
}

function createDismissButton(title: string, onClick: () => void): HTMLButtonElement {
  const btn = el('button', 'onair-unassigned-dismiss-btn');
  btn.type = 'button';
  btn.draggable = false;
  btn.title = 'Skip — remove from Unassigned';
  btn.setAttribute('aria-label', `Skip ${title} (remove from Unassigned)`);
  btn.appendChild(ICONS.close(11));
  btn.addEventListener('mousedown', (e) => e.stopPropagation());
  btn.addEventListener('dragstart', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return btn;
}

/**
 * Right-hand docked shelf in the Week view displaying unassigned tracked shows
 * AND unscheduled Continue Watching / Next Up shows so the user can drag them directly
 * onto any (Weekday, Morning/Afternoon/Evening) cell while viewing the full week grid.
 */
export function renderUnassignedPanel(
  unassignedTracked: readonly TrackedShowView[],
  watchingUnassigned: readonly UnassignedWatchingShow[],
  callbacks: UnassignedPanelCallbacks,
): HTMLElement {
  const totalCount = unassignedTracked.length + watchingUnassigned.length;
  const aside = el('aside', 'onair-inspector onair-unassigned-panel');
  aside.setAttribute('aria-label', 'Unassigned shows ready to schedule');

  const head = el('div', 'onair-unassigned-head');
  const titleWrap = el('div', 'onair-unassigned-title-wrap');
  titleWrap.append(
    el('h2', 'onair-unassigned-title', `Unassigned (${totalCount})`),
    el('p', 'onair-unassigned-sub', 'Drag any show onto a day & time slot on the grid.'),
  );

  const closeBtn = el('button', 'onair-inspector-close');
  closeBtn.type = 'button';
  closeBtn.title = 'Hide unassigned column';
  closeBtn.setAttribute('aria-label', 'Hide unassigned shows column');
  closeBtn.appendChild(ICONS.close());
  closeBtn.addEventListener('click', () => callbacks.onClose());

  head.append(titleWrap, closeBtn);
  aside.appendChild(head);

  const body = el('div', 'onair-inspector-body onair-unassigned-body');

  if (totalCount === 0) {
    body.appendChild(
      el(
        'div',
        'onair-unassigned-empty',
        'All your watching and tracked shows are scheduled on the week grid. Search above to add more from your library.',
      ),
    );
    aside.appendChild(body);
    return aside;
  }

  if (unassignedTracked.length > 0) {
    const sec = el('div', 'onair-unassigned-group');
    if (watchingUnassigned.length > 0) {
      sec.appendChild(el('div', 'onair-inspector-label', `In Planner · No Days (${unassignedTracked.length})`));
    }
    const list = el('div', 'onair-unassigned-list');
    for (const show of unassignedTracked) {
      const card = el('div', 'onair-unassigned-card');
      card.draggable = true;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.dataset.seriesId = show.seriesId;
      card.title = `Drag ${show.title} onto any grid cell, or click to inspect`;

      card.appendChild(
        createPosterElement(show.seriesId, show.imageTag, show.title, 'onair-unassigned-poster', 96),
      );

      const meta = el('div', 'onair-unassigned-meta');
      meta.appendChild(el('div', 'onair-unassigned-name', show.title));
      const subParts = [formatDuration(show.effectiveRuntimeMinutes)];
      if (show.isEnded) subParts.push('Ended');
      else if (show.productionYear) subParts.push(String(show.productionYear));
      meta.appendChild(el('div', 'onair-unassigned-meta-sub', subParts.join(' · ')));
      card.appendChild(meta);

      const dragHint = el('span', 'onair-unassigned-drag-badge', '⋮⋮');
      dragHint.setAttribute('aria-hidden', 'true');
      card.appendChild(dragHint);

      card.appendChild(
        createDismissButton(show.title, () => {
          callbacks.onDismissUnassignedShow?.(show.seriesId, true);
        }),
      );

      card.addEventListener('dragstart', (e) => {
        card.classList.add('is-dragging');
        serializeDragPayload(e.dataTransfer, {
          kind: 'duplicate',
          seriesId: show.seriesId,
          sourceOrigin: 'unassigned',
        });
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('is-dragging');
        clearActiveDragPayload();
      });
      card.addEventListener('click', () => callbacks.onSelectTrackedShow(show.seriesId));
      card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          callbacks.onSelectTrackedShow(show.seriesId);
        }
      });

      list.appendChild(card);
    }
    sec.appendChild(list);
    body.appendChild(sec);
  }

  if (watchingUnassigned.length > 0) {
    const sec = el('div', 'onair-unassigned-group');
    sec.appendChild(
      el('div', 'onair-inspector-label', `Continue Watching & Next Up (${watchingUnassigned.length})`),
    );
    const list = el('div', 'onair-unassigned-list');
    for (const show of watchingUnassigned) {
      const card = el('div', 'onair-unassigned-card');
      card.draggable = true;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.dataset.seriesId = show.seriesId;
      card.title = `Drag ${show.title} onto any grid cell, or click to add`;

      card.appendChild(
        createPosterElement(show.seriesId, show.imageTag, show.title, 'onair-unassigned-poster', 96),
      );

      const meta = el('div', 'onair-unassigned-meta');
      meta.appendChild(el('div', 'onair-unassigned-name', show.title));

      const subParts: string[] = [formatDuration(show.defaultRuntimeMinutes)];
      if (show.source === 'continueWatching') {
        subParts.push(show.resumePercent ? `In progress ${show.resumePercent}%` : 'Continue Watching');
      } else if (show.nextEpisodeCode) {
        subParts.push(show.nextEpisodeCode);
      } else {
        subParts.push('Next Up');
      }
      if (show.isEnded) subParts.push('Ended');
      meta.appendChild(el('div', 'onair-unassigned-meta-sub', subParts.join(' · ')));
      card.appendChild(meta);

      const dragHint = el('span', 'onair-unassigned-drag-badge', '⋮⋮');
      dragHint.setAttribute('aria-hidden', 'true');
      card.appendChild(dragHint);

      card.appendChild(
        createDismissButton(show.title, () => {
          callbacks.onDismissUnassignedShow?.(show.seriesId, false);
        }),
      );

      card.addEventListener('dragstart', (e) => {
        card.classList.add('is-dragging');
        serializeDragPayload(e.dataTransfer, {
          kind: 'add-from-search',
          seriesId: show.seriesId,
          modeHint: 'library',
          sourceOrigin: 'unassigned',
        });
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('is-dragging');
        clearActiveDragPayload();
      });
      card.addEventListener('click', () => callbacks.onQuickAddWatchingShow(show));
      card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          callbacks.onQuickAddWatchingShow(show);
        }
      });

      list.appendChild(card);
    }
    sec.appendChild(list);
    body.appendChild(sec);
  }

  aside.appendChild(body);
  return aside;
}
