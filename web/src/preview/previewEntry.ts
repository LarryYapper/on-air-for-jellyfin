import { installMockJellyfinEnvironment } from './mockServer';

// 1. Install mock Jellyfin ApiClient + /OnAir/* fetch handlers BEFORE loading On Air.
installMockJellyfinEnvironment();

// 2. Load the real unmodified On Air client bundle entry point!
await import('../main');

// 3. Optional URL param for automated visual captures (?open=planner | ?open=settings | ?open=movies | ?open=movies-plan | ?open=waiting)
const params = new URLSearchParams(window.location.search);
const openMode = params.get('open');
if (
  openMode === 'planner' ||
  openMode === 'settings' ||
  openMode === 'movies' ||
  openMode === 'movies-plan' ||
  openMode === 'waiting'
) {
  const tryOpen = () => {
    if (openMode === 'movies' || openMode === 'movies-plan') {
      const movieBtn = document.querySelector<HTMLButtonElement>('button[title="Evening Movie Picker"]');
      if (movieBtn) {
        movieBtn.click();
        window.setTimeout(() => {
          if (openMode === 'movies-plan') {
            const planBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.onair-movie-card-actions button')).find(
              (b) => b.textContent?.includes('Plan'),
            );
            planBtn?.click();
          }
          window.setTimeout(() => {
            document.documentElement.dataset.previewReady = '1';
          }, 350);
        }, 320);
        return;
      }
      window.setTimeout(tryOpen, 100);
      return;
    }

    const trigger = document.getElementById('onair-header-trigger-btn');
    if (trigger) {
      trigger.click();
      window.setTimeout(() => {
        if (openMode === 'settings') {
          const settingsBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Planner Settings"]');
          settingsBtn?.click();
        } else if (openMode === 'waiting') {
          const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.onair-tab-btn'));
          const waitingTab = tabs.find((b) => b.textContent?.includes('Waiting'));
          waitingTab?.click();
        } else {
          const firstTile = document.querySelector<HTMLElement>('.onair-poster-tile');
          firstTile?.click();
        }
      }, 280);
    } else {
      window.setTimeout(tryOpen, 100);
    }
  };
  window.setTimeout(tryOpen, 220);
}
