import { invoke } from '@tauri-apps/api/core';
import type { MouseEvent } from 'react';
import type { TwinApi } from './api';

export const isMac = /Mac/.test(navigator.platform);
export const commandShortcut = isMac ? '⌘K' : 'Ctrl+K';
export const pageShortcut = (number: number) => isMac ? `⌘${number}` : `Alt+${number}`;

export async function saveJson(filename: string, value: unknown): Promise<string | null> {
  const content = JSON.stringify(value, null, 2);
  if ('__TAURI_INTERNALS__' in window) {
    return invoke<string | null>('save_json', { filename, content });
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export async function chooseDirectory(): Promise<string | null> {
  if (!('__TAURI_INTERNALS__' in window)) return null;
  return invoke<string | null>('choose_directory');
}

export function mediaLink(api: TwinApi, filename: string, onError: (message: string) => void) {
  return {
    href: api.mediaUrl(filename),
    target: '_blank',
    rel: 'noreferrer',
    onClick(event: MouseEvent<HTMLAnchorElement>) {
      if (!('__TAURI_INTERNALS__' in window)) return;
      event.preventDefault();
      void invoke('open_cached_media', { filename }).catch((reason) => onError(String(reason)));
    },
  };
}

export function externalLink(event: MouseEvent<HTMLAnchorElement>, onError: (message: string) => void) {
  if (!('__TAURI_INTERNALS__' in window)) return;
  event.preventDefault();
  void invoke('open_web_link', { url: event.currentTarget.href }).catch((reason) => onError(String(reason)));
}
