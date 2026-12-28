/**
 * Pure input validation & normalization helpers for YouTube channel URLs/handles
 * and Instagram usernames. Shared by both frontend and backend so parsing rules
 * stay consistent and never accept arbitrary URLs or unsafe schemes.
 */

export type SupportedPlatform = 'youtube' | 'instagram';

export interface ParsedChannelInput {
  ok: true;
  platform: SupportedPlatform;
  normalizedHandle: string;
  canonicalUrl: string;
  displayLabel: string;
  inputType: 'url' | 'handle' | 'channel_id';
}

export interface ParsedChannelError {
  ok: false;
  error: string;
}

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
]);

const INSTAGRAM_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
]);

const YOUTUBE_HANDLE_RE = /^[a-zA-Z0-9._-]{3,30}$/;
const YOUTUBE_CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{22}$/;
const INSTAGRAM_USERNAME_RE = /^[a-zA-Z0-9._]{1,30}$/;

const RESERVED_IG_SEGMENTS = new Set([
  'p',
  'reel',
  'reels',
  'stories',
  'explore',
  'accounts',
  'direct',
  'about',
  'developer',
]);

const RESERVED_YT_SEGMENTS = new Set([
  'watch',
  'shorts',
  'feed',
  'results',
  'playlist',
  'live',
  'account',
  'studio',
]);

export function parseYouTubeInput(raw: string): ParsedChannelInput | ParsedChannelError {
  const value = raw.trim();
  if (!value) {
    return { ok: false, error: 'Enter a YouTube channel URL, @handle, or channel ID.' };
  }
  if (value.length > 240) {
    return { ok: false, error: 'YouTube input is too long.' };
  }

  // Raw @handle or plain handle
  if (!value.includes('/') && !value.includes(':')) {
    const stripped = value.startsWith('@') ? value.slice(1) : value;
    if (YOUTUBE_CHANNEL_ID_RE.test(stripped)) {
      return {
        ok: true,
        platform: 'youtube',
        normalizedHandle: stripped,
        canonicalUrl: `https://www.youtube.com/channel/${stripped}`,
        displayLabel: stripped,
        inputType: 'channel_id',
      };
    }
    if (YOUTUBE_HANDLE_RE.test(stripped)) {
      return {
        ok: true,
        platform: 'youtube',
        normalizedHandle: `@${stripped.toLowerCase()}`,
        canonicalUrl: `https://www.youtube.com/@${stripped}`,
        displayLabel: `@${stripped}`,
        inputType: 'handle',
      };
    }
    return {
      ok: false,
      error: 'Enter a valid YouTube @handle (3-30 letters, numbers, ., _, or -) or channel URL.',
    };
  }

  // Parse URL safely
  let parsed: URL;
  try {
    const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'Enter a valid YouTube channel URL or @handle.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http and https YouTube URLs are allowed.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    return { ok: false, error: 'URL must belong to youtube.com.' };
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) {
    return { ok: false, error: 'Include a channel @handle or /channel/ID path in the URL.' };
  }

  const first = segments[0];
  if (RESERVED_YT_SEGMENTS.has(first.toLowerCase())) {
    return { ok: false, error: 'Use a YouTube channel URL (e.g. youtube.com/@handle), not a video link.' };
  }

  if (first.startsWith('@')) {
    const handle = first.slice(1);
    if (!YOUTUBE_HANDLE_RE.test(handle)) {
      return { ok: false, error: 'The YouTube @handle in that URL is invalid.' };
    }
    return {
      ok: true,
      platform: 'youtube',
      normalizedHandle: `@${handle.toLowerCase()}`,
      canonicalUrl: `https://www.youtube.com/@${handle}`,
      displayLabel: `@${handle}`,
      inputType: 'url',
    };
  }

  if (first === 'channel' && segments[1] && YOUTUBE_CHANNEL_ID_RE.test(segments[1])) {
    return {
      ok: true,
      platform: 'youtube',
      normalizedHandle: segments[1],
      canonicalUrl: `https://www.youtube.com/channel/${segments[1]}`,
      displayLabel: segments[1],
      inputType: 'channel_id',
    };
  }

  if ((first === 'c' || first === 'user') && segments[1] && YOUTUBE_HANDLE_RE.test(segments[1])) {
    const name = segments[1];
    return {
      ok: true,
      platform: 'youtube',
      normalizedHandle: `${first}/${name.toLowerCase()}`,
      canonicalUrl: `https://www.youtube.com/${first}/${name}`,
      displayLabel: name,
      inputType: 'url',
    };
  }

  return {
    ok: false,
    error: 'Use a YouTube channel URL like youtube.com/@handle or youtube.com/channel/UC...',
  };
}

export function parseInstagramInput(raw: string): ParsedChannelInput | ParsedChannelError {
  const value = raw.trim();
  if (!value) {
    return { ok: false, error: 'Enter an Instagram username or profile URL.' };
  }
  if (value.length > 240) {
    return { ok: false, error: 'Instagram input is too long.' };
  }

  if (!value.includes('/') && !value.includes(':')) {
    const username = value.startsWith('@') ? value.slice(1) : value;
    if (
      !INSTAGRAM_USERNAME_RE.test(username) ||
      username.startsWith('.') ||
      username.endsWith('.') ||
      username.includes('..') ||
      RESERVED_IG_SEGMENTS.has(username.toLowerCase())
    ) {
      return {
        ok: false,
        error: 'Enter a valid Instagram username (1-30 letters, numbers, underscores, or dots).',
      };
    }
    return {
      ok: true,
      platform: 'instagram',
      normalizedHandle: `@${username.toLowerCase()}`,
      canonicalUrl: `https://www.instagram.com/${username.toLowerCase()}/`,
      displayLabel: `@${username.toLowerCase()}`,
      inputType: 'handle',
    };
  }

  let parsed: URL;
  try {
    const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'Enter a valid Instagram profile URL or username.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http and https Instagram URLs are allowed.' };
  }

  if (!INSTAGRAM_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: 'URL must belong to instagram.com.' };
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) {
    return { ok: false, error: 'Include an Instagram username in the URL.' };
  }

  const first = segments[0].replace(/^@/, '');
  if (
    RESERVED_IG_SEGMENTS.has(first.toLowerCase()) ||
    !INSTAGRAM_USERNAME_RE.test(first) ||
    first.startsWith('.') ||
    first.endsWith('.') ||
    first.includes('..')
  ) {
    return { ok: false, error: 'Use an Instagram profile URL (e.g. instagram.com/username).' };
  }

  return {
    ok: true,
    platform: 'instagram',
    normalizedHandle: `@${first.toLowerCase()}`,
    canonicalUrl: `https://www.instagram.com/${first.toLowerCase()}/`,
    displayLabel: `@${first.toLowerCase()}`,
    inputType: 'url',
  };
}

export function parseChannelInput(
  platform: SupportedPlatform,
  raw: string
): ParsedChannelInput | ParsedChannelError {
  return platform === 'youtube' ? parseYouTubeInput(raw) : parseInstagramInput(raw);
}

/**
 * Basic format check for client-generated or server-issued opaque tracking IDs.
 * Only URL-safe base64url strings of sufficient entropy are accepted.
 */
export function isValidTrackingIdFormat(value: unknown): value is string {
  return typeof value === 'string' && /^cp_[A-Za-z0-9_-]{32,96}$/.test(value);
}
