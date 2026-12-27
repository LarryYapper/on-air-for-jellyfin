import { onAirApi } from '../api/client';
import type { JellyfinLibraryView } from '../core/types';
import { el } from './dom';

export interface LibraryFilterOptions {
  kind: 'movies' | 'tvshows';
  onChanged: () => void;
}

/**
 * Reusable "Libraries" filter button + popover for Browse Library (Movies & TV Shows).
 * Lets the user permanently exclude specific Jellyfin libraries (e.g. Kids, 4K duplicates, Home Videos)
 * from Browse Library across Web, Windows Desktop, and Android.
 */
export function createLibraryFilterButton(opts: LibraryFilterOptions): HTMLElement {
  const wrap = el('div', 'onair-lib-filter-wrap');

  const btn = el('button', 'onair-movie-filter-pill onair-lib-filter-btn', 'Libraries ▾');
  btn.type = 'button';
  btn.setAttribute('aria-expanded', 'false');
  btn.title = 'Choose which Jellyfin libraries appear in Browse Library (saved permanently)';

  const popover = el('div', 'onair-lib-filter-popover');
  popover.hidden = true;
  popover.setAttribute('role', 'region');
  popover.setAttribute('aria-label', 'Filter Jellyfin libraries');

  let allViews: JellyfinLibraryView[] = [];
  let loaded = false;
  let saving = false;

  const matchingViews = (): JellyfinLibraryView[] =>
    allViews.filter((v) => v.collectionType === opts.kind || v.collectionType === 'mixed');

  const updateButtonLabel = () => {
    const relevant = matchingViews();
    if (!loaded || relevant.length === 0) {
      btn.textContent = 'Libraries ▾';
      btn.classList.remove('is-active');
      return;
    }
    const includedCount = relevant.filter((v) => !v.excluded).length;
    const hasExcluded = includedCount < relevant.length;
    btn.textContent = hasExcluded ? `Libraries (${includedCount}/${relevant.length}) ▾` : 'Libraries ▾';
    btn.classList.toggle('is-active', hasExcluded);
  };

  const renderPopover = () => {
    popover.replaceChildren();
    const head = el('div', 'onair-lib-filter-head');
    head.append(
      el('strong', '', 'Jellyfin Libraries'),
      el('span', 'onair-lib-filter-sub', 'Saved permanently for Browse Library'),
    );
    popover.appendChild(head);

    const relevant = matchingViews();
    if (!loaded) {
      popover.appendChild(el('div', 'onair-lib-filter-empty', 'Loading libraries…'));
      return;
    }
    if (relevant.length === 0) {
      popover.appendChild(el('div', 'onair-lib-filter-empty', 'No libraries found.'));
      return;
    }

    const list = el('div', 'onair-lib-filter-list');
    for (const view of relevant) {
      const row = el('label', 'onair-lib-filter-row');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !view.excluded;
      cb.disabled = saving;
      cb.addEventListener('change', async () => {
        if (saving) return;
        saving = true;
        const nextExcludedIds = allViews
          .filter((v) => (v.id === view.id ? !cb.checked : v.excluded))
          .map((v) => v.id);
        // Optimistic update
        allViews = allViews.map((v) => (v.id === view.id ? { ...v, excluded: !cb.checked } : v));
        updateButtonLabel();
        renderPopover();
        try {
          allViews = await onAirApi.updateExcludedBrowseLibraries(nextExcludedIds);
          updateButtonLabel();
          opts.onChanged();
        } catch {
          // Revert on error
          allViews = await onAirApi.getLibraryViews(true).catch(() => allViews);
          updateButtonLabel();
        } finally {
          saving = false;
          renderPopover();
        }
      });

      const name = el('span', 'onair-lib-filter-name', view.name);
      row.append(cb, name);
      list.appendChild(row);
    }
    popover.appendChild(list);
  };

  const loadViews = async () => {
    try {
      allViews = await onAirApi.getLibraryViews();
      loaded = true;
      updateButtonLabel();
      if (!popover.hidden) renderPopover();
    } catch {
      loaded = true;
      if (!popover.hidden) renderPopover();
    }
  };

  // Pre-fetch silently so the badge count is immediately accurate
  void loadViews();

  const onDocPointer = (e: PointerEvent) => {
    if (popover.hidden) return;
    if (!wrap.contains(e.target as Node)) {
      popover.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onDocPointer);
    }
  };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = popover.hidden;
    popover.hidden = !opening;
    btn.setAttribute('aria-expanded', String(opening));
    if (opening) {
      renderPopover();
      if (!loaded) void loadViews();
      document.addEventListener('pointerdown', onDocPointer);
    } else {
      document.removeEventListener('pointerdown', onDocPointer);
    }
  });

  wrap.append(btn, popover);
  return wrap;
}
