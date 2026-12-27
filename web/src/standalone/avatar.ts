import { el } from '../ui/dom';
import { buildUserAvatarUrl } from './connection';
import { getUserInitials } from './storage';

/**
 * Renders a circular Jellyfin user avatar synced from `/Users/{id}/Images/Primary`,
 * automatically falling back to a crisp warm obsidian/terracotta initials badge.
 */
export function createUserAvatarElement(
  baseUrl: string,
  userId: string,
  username: string,
  primaryImageTag?: string | null,
  sizeClass = 'is-sm',
): HTMLElement {
  const wrap = el('span', `onair-user-avatar ${sizeClass}`);
  wrap.setAttribute('aria-hidden', 'true');

  const initials = getUserInitials(username);
  const avatarUrl = buildUserAvatarUrl(baseUrl, userId, primaryImageTag, sizeClass === 'is-lg' ? 160 : 120);

  if (avatarUrl) {
    const img = document.createElement('img');
    img.src = avatarUrl;
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('error', () => {
      wrap.replaceChildren(el('span', 'onair-user-avatar-initials', initials));
    });
    wrap.appendChild(img);
  } else {
    wrap.appendChild(el('span', 'onair-user-avatar-initials', initials));
  }

  return wrap;
}
