import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { message, open, save } from '@tauri-apps/plugin-dialog';

import { uiCopy } from './copy';

export type MenuAction = 'open' | 'save' | 'save_as' | 'export_pdf' | 'reload_from_disk' | 'close_window';
export type CloseDecision = 'save' | 'discard' | 'cancel';
export type DirectoryEntryKind = 'directory' | 'file';

export interface ExternalChangeSnapshot {
  has_pending_change: boolean;
  file_label: string | null;
  message: string;
}

export interface DocumentSnapshot {
  path: string | null;
  file_name: string | null;
  content: string;
  is_dirty: boolean;
}

export interface DirectoryEntrySnapshot {
  path: string;
  name: string;
  kind: DirectoryEntryKind;
}

interface MenuActionPayload {
  action: MenuAction;
}

const markdownFilters = [
  {
    name: 'Markdown',
    extensions: ['md', 'markdown', 'mdown', 'mkd']
  }
];

let closeRequestInFlight = false;

export async function getExternalChangeState(): Promise<ExternalChangeSnapshot> {
  return invoke<ExternalChangeSnapshot>('get_external_change_state');
}

export async function getDocumentState(): Promise<DocumentSnapshot> {
  return invoke<DocumentSnapshot>('get_document_state');
}

export async function listDirectoryEntries(path: string): Promise<DirectoryEntrySnapshot[]> {
  return invoke<DirectoryEntrySnapshot[]>('list_directory_entries', {
    payload: { path }
  });
}

export async function openExternalLink(url: string): Promise<void> {
  await invoke('open_external_link', {
    payload: { url }
  });
}

export async function loadImageDataUrl(path: string): Promise<string> {
  return invoke<string>('load_image_data_url', {
    payload: { path }
  });
}

export async function syncWindowState(payload: { hasDocument: boolean; title: string }): Promise<void> {
  await Promise.all([
    getCurrentWindow().setTitle(payload.title),
    invoke('sync_window_state', {
      payload: { hasDocument: payload.hasDocument }
    })
  ]);
}

export async function pickOpenDocumentPath(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    filters: markdownFilters
  });

  return typeof selected === 'string' ? selected : null;
}

export async function pickSaveDocumentPath(currentPath: string | null): Promise<string | null> {
  const selected = await save({
    filters: markdownFilters,
    defaultPath: currentPath ?? undefined
  });

  return typeof selected === 'string' ? selected : null;
}

export async function promptCloseDecision(fileLabel: string): Promise<CloseDecision> {
  const result = await message(uiCopy.closePromptMessage(fileLabel), {
    title: uiCopy.closePromptTitle,
    kind: 'warning',
    buttons: {
      yes: uiCopy.closePromptButtons.save,
      no: uiCopy.closePromptButtons.discard,
      cancel: uiCopy.closePromptButtons.cancel
    }
  });

  if (result === uiCopy.closePromptButtons.save) {
    return 'save';
  }

  if (result === uiCopy.closePromptButtons.discard) {
    return 'discard';
  }

  return 'cancel';
}

export async function openDocument(path: string): Promise<DocumentSnapshot> {
  return invoke<DocumentSnapshot>('open_document', {
    payload: { path }
  });
}

export async function saveDocument(path: string, content: string): Promise<DocumentSnapshot> {
  return invoke<DocumentSnapshot>('save_document', {
    payload: { path, content }
  });
}

export async function startChangeMonitor(path: string): Promise<ExternalChangeSnapshot> {
  return invoke<ExternalChangeSnapshot>('start_change_monitor', {
    payload: { path }
  });
}

export async function stopChangeMonitor(): Promise<ExternalChangeSnapshot> {
  return invoke<ExternalChangeSnapshot>('stop_change_monitor');
}

export async function listenForExternalChange(
  callback: (snapshot: ExternalChangeSnapshot) => void
): Promise<UnlistenFn> {
  return listen<ExternalChangeSnapshot>('external-change-detected', (event) => {
    callback(event.payload);
  });
}

export async function listenForMenuAction(
  callback: (action: MenuAction) => void
): Promise<UnlistenFn> {
  return listen<MenuActionPayload>('app-menu-action', (event) => {
    callback(event.payload.action);
  });
}

export async function requestApplicationExit(): Promise<void> {
  await invoke('exit_application');
}

export async function listenForCloseRequest(
  callback: () => Promise<boolean> | boolean
): Promise<UnlistenFn> {
  const appWindow = getCurrentWindow();

  return appWindow.onCloseRequested((event) => {
    event.preventDefault();

    if (closeRequestInFlight) {
      return;
    }

    closeRequestInFlight = true;

    void (async () => {
      try {
        const allowClose = await callback();
        if (!allowClose) {
          return;
        }

        await requestApplicationExit();
      } finally {
        closeRequestInFlight = false;
      }
    })();
  });
}

export async function reloadFromDisk(): Promise<DocumentSnapshot> {
  return invoke<DocumentSnapshot>('reload_from_disk');
}

export async function ignoreExternalChange(): Promise<ExternalChangeSnapshot> {
  return invoke<ExternalChangeSnapshot>('ignore_external_change');
}
