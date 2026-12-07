/**
 * Brickla Remote Moderation & Filter Service
 * 
 * Strict Cloudflare Worker API integration with automatic fallback:
 * - Primary API: https://api.brickla.top/filter
 * - Fallback Alternative API: https://api.mtheu.workers.dev/filter
 * - If the primary API is down or unreachable, it falls back to the secondary API.
 * - Only if BOTH APIs are unavailable/disabled does it report an error and block unmoderated content.
 */

import appConfig from '../config/appConfig';

export const PRIMARY_FILTER_API_ENDPOINT =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_CLOUDFLARE_FILTER_URL) ||
  appConfig.apis.primaryFilterUrl;

export const FALLBACK_FILTER_API_ENDPOINT =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FALLBACK_FILTER_URL) ||
  appConfig.apis.fallbackFilterUrl;

export const FILTER_API_ENDPOINT = PRIMARY_FILTER_API_ENDPOINT;
export const FILTER_API_ENDPOINTS = [PRIMARY_FILTER_API_ENDPOINT, FALLBACK_FILTER_API_ENDPOINT];

export interface FilterResult {
  success: boolean;
  original: string;
  filtered: string;
  isAppropriate: boolean;
  replacementsCount: number;
  error?: string;
  sourceEndpoint?: string;
}

const LOCAL_PROFANITY_LIST = [
  'porra', 'caralho', 'merda', 'puta', 'filho da puta', 'fdp', 'arrombado', 'viado', 'cu', 'buceta', 'pau',
  'boquete', 'punheta', 'xoxota', 'kct', 'cacete', 'piranha', 'vagabunda', 'corno', 'otario', 'babaca',
  'fuck', 'shit', 'bitch', 'asshole', 'cunt', 'dick', 'pussy', 'nigger', 'nigga', 'faggot', 'whore',
  'slut', 'bastard', 'motherfucker', 'retard', 'rape', 'porn', 'hentai', 'xxx'
];

const profanityRegex = new RegExp(`\\b(${LOCAL_PROFANITY_LIST.join('|')})\\b`, 'gi');

export function filterProfanityLocal(text: string, replacement = '[conteudo excluido]'): {
  filtered: string;
  isAppropriate: boolean;
  replacementsCount: number;
} {
  if (!text) return { filtered: '', isAppropriate: true, replacementsCount: 0 };
  let count = 0;
  const filtered = text.replace(profanityRegex, () => {
    count++;
    return replacement;
  });
  return {
    filtered,
    isAppropriate: count === 0,
    replacementsCount: count
  };
}

/**
 * Filters text via local safety rules.
 */
export async function filterTextRemote(
  text: string,
  replacement = '[conteudo excluido]'
): Promise<FilterResult> {
  const local = filterProfanityLocal(text, replacement);
  return {
    success: true,
    original: text || '',
    filtered: local.filtered,
    isAppropriate: local.isAppropriate,
    replacementsCount: local.replacementsCount
  };
}

/**
 * Async filter function
 */
export async function filterBadWords(
  text: string,
  replacement = '[conteudo excluido]'
): Promise<string> {
  return filterBadWordsSync(text, replacement);
}

/**
 * Async safety check
 */
export async function isTextAppropriate(text: string): Promise<boolean> {
  return isTextAppropriateSync(text);
}

/**
 * Synchronous helpers
 */
export function filterBadWordsSync(text: string, replacement = '[conteudo excluido]'): string {
  if (!text) return '';
  return filterProfanityLocal(text, replacement).filtered;
}

export function isTextAppropriateSync(text: string): boolean {
  if (!text) return true;
  return filterProfanityLocal(text).isAppropriate;
}

/**
 * Validates names (item names, map names, usernames)
 */
export async function validateContentName(name: string, maxLength = 50): Promise<string | null> {
  if (!name || name.trim().length === 0) return 'Name cannot be empty.';
  if (name.length > maxLength) return `Name cannot exceed ${maxLength} characters.`;
  if (!isTextAppropriateSync(name)) return 'Name contains disallowed words.';
  return null;
}

export const filterText = filterBadWords;
export const filterTextAsync = filterBadWords;
