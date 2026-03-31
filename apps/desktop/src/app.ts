import {
  getDocumentState,
  getExternalChangeState,
  ignoreExternalChange,
  listenForCloseRequest,
  listenForExternalChange,
  listenForMenuAction,
  openDocument,
  pickOpenDocumentPath,
  pickSaveDocumentPath,
  promptCloseDecision,
  reloadFromDisk,
  saveDocument,
  startChangeMonitor,
  stopChangeMonitor,
  syncWindowState,
  type DocumentSnapshot,
  type ExternalChangeSnapshot,
  type MenuAction
} from './bridge';
import { uiCopy } from './copy';
import { renderMarkdown } from './markdown';

interface AppModel {
  document: DocumentSnapshot;
  external: ExternalChangeSnapshot;
}

function createShell(root: HTMLElement): void {
  root.innerHTML = `
    <main class="shell">
      <section id="external-prompt" class="prompt" hidden>
        <div class="prompt-copy">
          <p class="prompt-label">${uiCopy.externalChangeLabel}</p>
          <p id="prompt-message" class="prompt-message"></p>
        </div>
        <div class="prompt-actions">
          <button id="ignore-button" class="action action-ghost" data-action="ignore">${uiCopy.ignoreAction}</button>
          <button id="reload-button" class="action action-solid" data-action="reload">${uiCopy.reloadAction}</button>
        </div>
      </section>

      <section id="workspace" class="workspace">
        <div id="document-frame" class="document-frame">
          <article id="preview-output" class="preview-surface"></article>
          <textarea
            id="editor-input"
            class="editor-surface"
            spellcheck="false"
            placeholder="${uiCopy.editorPlaceholder}"
            hidden
          ></textarea>
        </div>
      </section>
    </main>
  `;
}

function getElements(root: HTMLElement) {
  return {
    workspace: root.querySelector<HTMLElement>('#workspace')!,
    documentFrame: root.querySelector<HTMLElement>('#document-frame')!,
    externalPrompt: root.querySelector<HTMLElement>('#external-prompt')!,
    promptMessage: root.querySelector<HTMLElement>('#prompt-message')!,
    reloadButton: root.querySelector<HTMLButtonElement>('#reload-button')!,
    ignoreButton: root.querySelector<HTMLButtonElement>('#ignore-button')!,
    previewOutput: root.querySelector<HTMLElement>('#preview-output')!,
    editorInput: root.querySelector<HTMLTextAreaElement>('#editor-input')!
  };
}

type AppElements = ReturnType<typeof getElements>;

type SetEditing = (nextValue: boolean) => void;

function currentDocumentLabel(model: AppModel): string {
  return model.document.file_name ?? model.document.path ?? uiCopy.untitledDocument;
}

function buildWindowTitle(model: AppModel): string {
  const baseTitle = currentDocumentLabel(model);
  return model.document.is_dirty ? `* ${baseTitle} - ${uiCopy.appName}` : `${baseTitle} - ${uiCopy.appName}`;
}

function previewHtml(model: AppModel): string {
  if (!model.document.content.trim()) {
    return uiCopy.emptyPreviewHtml;
  }

  return renderMarkdown(model.document.content);
}

function isEmptyDocument(document: DocumentSnapshot): boolean {
  return !document.path && !document.content;
}

function renderPreview(model: AppModel, elements: AppElements): void {
  elements.previewOutput.innerHTML = previewHtml(model);
}

async function syncShellState(model: AppModel): Promise<void> {
  await syncWindowState({
    hasDocument: Boolean(model.document.path),
    title: buildWindowTitle(model)
  });
}

function render(model: AppModel, elements: AppElements, isEditing: boolean): void {
  elements.externalPrompt.hidden = !model.external.has_pending_change;
  elements.promptMessage.textContent = model.external.message;
  elements.reloadButton.disabled = !model.external.has_pending_change;
  elements.ignoreButton.disabled = !model.external.has_pending_change;

  elements.workspace.dataset.mode = isEditing ? 'editing' : 'preview';
  elements.documentFrame.dataset.mode = isEditing ? 'editing' : 'preview';
  elements.documentFrame.dataset.empty = model.document.content.trim() ? 'false' : 'true';
  elements.previewOutput.hidden = isEditing;
  elements.editorInput.hidden = !isEditing;

  if (elements.editorInput.value !== model.document.content) {
    elements.editorInput.value = model.document.content;
  }

  renderPreview(model, elements);
  void syncShellState(model);
}

async function refreshExternalState(
  model: AppModel,
  elements: AppElements,
  isEditing: boolean
): Promise<void> {
  model.external = await getExternalChangeState();
  render(model, elements, isEditing);
}

async function restartMonitor(path: string | null): Promise<void> {
  if (!path) {
    return;
  }

  await startChangeMonitor(path).catch(() => undefined);
}

function closeEditor(elements: AppElements, setEditing: SetEditing, wasEditing: boolean): void {
  setEditing(false);

  if (wasEditing) {
    elements.editorInput.blur();
  }
}

async function applyDocumentTransition(
  model: AppModel,
  elements: AppElements,
  setEditing: SetEditing,
  nextDocument: DocumentSnapshot,
  wasEditing: boolean
): Promise<void> {
  model.document = nextDocument;
  await restartMonitor(model.document.path);
  closeEditor(elements, setEditing, wasEditing);
  await refreshExternalState(model, elements, false);
}

async function persistDocument(
  model: AppModel,
  elements: AppElements,
  requestedPath: string | null,
  isEditing: boolean
): Promise<boolean> {
  let path = requestedPath ?? model.document.path;

  if (!path) {
    path = await pickSaveDocumentPath(model.document.path);
  }

  if (!path) {
    return false;
  }

  await stopChangeMonitor();

  try {
    model.document = await saveDocument(path, elements.editorInput.value);
    await restartMonitor(model.document.path);
    await refreshExternalState(model, elements, isEditing);
    return true;
  } catch {
    await restartMonitor(model.document.path).catch(() => undefined);
    return false;
  }
}

async function confirmDocumentReplacement(
  model: AppModel,
  elements: AppElements,
  isEditing: boolean
): Promise<boolean> {
  if (!model.document.is_dirty) {
    return true;
  }

  const decision = await promptCloseDecision(currentDocumentLabel(model));
  if (decision === 'cancel') {
    return false;
  }

  if (decision === 'save') {
    return handleSaveRequest(model, elements, isEditing);
  }

  return true;
}

async function handleOpenRequest(
  model: AppModel,
  elements: AppElements,
  setEditing: SetEditing,
  isEditing: boolean
): Promise<void> {
  const canReplaceDocument = await confirmDocumentReplacement(model, elements, isEditing);
  if (!canReplaceDocument) {
    return;
  }

  const path = await pickOpenDocumentPath();
  if (!path) {
    return;
  }

  const nextDocument = await openDocument(path);
  await applyDocumentTransition(model, elements, setEditing, nextDocument, isEditing);
}

async function handleSaveRequest(
  model: AppModel,
  elements: AppElements,
  isEditing: boolean
): Promise<boolean> {
  return persistDocument(model, elements, model.document.path, isEditing);
}

async function handleSaveAsRequest(
  model: AppModel,
  elements: AppElements,
  isEditing: boolean
): Promise<boolean> {
  const requestedPath = await pickSaveDocumentPath(model.document.path);
  if (!requestedPath) {
    return false;
  }

  return persistDocument(model, elements, requestedPath, isEditing);
}

async function handleReloadFromDiskRequest(
  model: AppModel,
  elements: AppElements,
  isEditing: boolean,
  setEditing: SetEditing
): Promise<void> {
  if (!model.document.path || model.document.is_dirty) {
    return;
  }

  const nextDocument = await reloadFromDisk();
  await applyDocumentTransition(model, elements, setEditing, nextDocument, isEditing);
}

async function resolveCloseRequest(model: AppModel, elements: AppElements): Promise<boolean> {
  if (!model.document.is_dirty) {
    return true;
  }

  const decision = await promptCloseDecision(currentDocumentLabel(model));
  if (decision === 'save') {
    return handleSaveRequest(model, elements, elements.editorInput === document.activeElement);
  }

  return decision === 'discard';
}

async function handleMenuAction(
  action: MenuAction,
  model: AppModel,
  elements: AppElements,
  setEditing: SetEditing,
  isEditing: () => boolean
): Promise<void> {
  switch (action) {
    case 'open':
      await handleOpenRequest(model, elements, setEditing, isEditing());
      return;
    case 'save':
      await handleSaveRequest(model, elements, isEditing());
      return;
    case 'save_as':
      await handleSaveAsRequest(model, elements, isEditing());
      return;
    case 'reload_from_disk':
      await handleReloadFromDiskRequest(model, elements, isEditing(), setEditing);
      return;
    default:
      return;
  }
}

export async function renderApp(root: HTMLElement): Promise<void> {
  const [documentState, externalState] = await Promise.all([
    getDocumentState(),
    getExternalChangeState()
  ]);

  const model: AppModel = {
    document: documentState,
    external: externalState
  };

  createShell(root);
  const elements = getElements(root);
  let editing = isEmptyDocument(model.document);

  const setEditing = (nextValue: boolean): void => {
    editing = nextValue;
    render(model, elements, editing);

    if (editing) {
      const length = elements.editorInput.value.length;
      elements.editorInput.focus();
      elements.editorInput.setSelectionRange(length, length);
    }
  };

  const toggleEditing = (): void => {
    if (editing) {
      closeEditor(elements, setEditing, true);
      return;
    }

    if (model.external.has_pending_change) {
      return;
    }

    setEditing(true);
  };

  render(model, elements, editing);

  const unlistenExternal = await listenForExternalChange((snapshot) => {
    model.external = snapshot;
    render(model, elements, editing);
  });

  const unlistenMenu = await listenForMenuAction((action) => {
    void handleMenuAction(action, model, elements, setEditing, () => editing);
  });

  const unlistenClose = await listenForCloseRequest(() => resolveCloseRequest(model, elements));

  await restartMonitor(model.document.path);

  root.addEventListener(
    'click',
    async (event) => {
      const actionButton = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-action]');
      if (actionButton) {
        if (actionButton.dataset.action === 'reload' && model.external.has_pending_change) {
          await handleReloadFromDiskRequest(model, elements, editing, setEditing);
          return;
        }

        if (actionButton.dataset.action === 'ignore' && model.external.has_pending_change) {
          model.external = await ignoreExternalChange();
          render(model, elements, editing);
        }
        return;
      }

      if (!editing && !model.external.has_pending_change) {
        const previewTarget = (event.target as HTMLElement).closest('#preview-output');
        if (previewTarget) {
          toggleEditing();
        }
      }
    },
    { passive: true }
  );

  elements.editorInput.addEventListener('input', () => {
    model.document.content = elements.editorInput.value;
    model.document.is_dirty = true;
    renderPreview(model, elements);
  });

  elements.editorInput.addEventListener('blur', () => {
    if (editing) {
      setEditing(false);
    }
  });

  elements.editorInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditing(false);
    }
  });

  window.addEventListener('beforeunload', () => {
    void stopChangeMonitor();
    void unlistenExternal();
    void unlistenMenu();
    void unlistenClose();
  });
}
