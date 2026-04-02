import {
  getDocumentState,
  getExternalChangeState,
  ignoreExternalChange,
  listDirectoryEntries,
  loadImageDataUrl,
  openExternalLink,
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
  type DirectoryEntryKind,
  type DirectoryEntrySnapshot,
  type DocumentSnapshot,
  type ExternalChangeSnapshot,
  type MenuAction
} from './bridge';
import { uiCopy } from './copy';
import { renderMarkdown } from './markdown';
import {
  isPathInsideDirectory,
  pathBaseName,
  pathDirectoryName,
  trimTrailingSeparators
} from './paths';

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

const IMAGE_DATA_URL_CACHE = new Map<string, string>();


interface DirectoryTreeNode {
  path: string;
  name: string;
  kind: DirectoryEntryKind;
  expanded: boolean;
  loading: boolean;
  children: DirectoryTreeNode[] | null;
}

interface DirectoryTreeState {
  collapsed: boolean;
  loading: boolean;
  rootPath: string | null;
  rootName: string;
  nodes: DirectoryTreeNode[];
}

interface AppModel {
  document: DocumentSnapshot;
  external: ExternalChangeSnapshot;
  tree: DirectoryTreeState;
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
        <aside id="tree-panel" class="tree-panel" hidden>
          <div class="tree-header">
            <div class="tree-heading">
              <p class="tree-label">${uiCopy.directoryTreeLabel}</p>
              <p id="tree-root-name" class="tree-root-name"></p>
            </div>
            <button id="tree-toggle" class="tree-toggle" type="button" aria-label="${uiCopy.collapseDirectoryTree}" title="${uiCopy.collapseDirectoryTree}">‹</button>
          </div>
          <div id="tree-content" class="tree-content"></div>
        </aside>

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
    treePanel: root.querySelector<HTMLElement>('#tree-panel')!,
    treeRootName: root.querySelector<HTMLElement>('#tree-root-name')!,
    treeToggle: root.querySelector<HTMLButtonElement>('#tree-toggle')!,
    treeContent: root.querySelector<HTMLElement>('#tree-content')!,
    previewOutput: root.querySelector<HTMLElement>('#preview-output')!,
    editorInput: root.querySelector<HTMLTextAreaElement>('#editor-input')!
  };
}

type AppElements = ReturnType<typeof getElements>;
type SetEditing = (nextValue: boolean) => void;

function createTreeState(): DirectoryTreeState {
  return {
    collapsed: false,
    loading: false,
    rootPath: null,
    rootName: '',
    nodes: []
  };
}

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

  return renderMarkdown(model.document.content, model.document.path);
}

function isEmptyDocument(document: DocumentSnapshot): boolean {
  return !document.path && !document.content;
}

async function hydratePreviewImages(elements: AppElements, previewToken: string): Promise<void> {
  const images = Array.from(
    elements.previewOutput.querySelectorAll<HTMLImageElement>('img[data-local-image]')
  );

  for (const image of images) {
    const localPath = image.dataset.localImage;
    if (!localPath) {
      continue;
    }

    try {
      const cachedDataUrl = IMAGE_DATA_URL_CACHE.get(localPath);
      const dataUrl = cachedDataUrl ?? (await loadImageDataUrl(localPath));
      IMAGE_DATA_URL_CACHE.set(localPath, dataUrl);

      if (elements.previewOutput.dataset.previewToken !== previewToken) {
        return;
      }

      image.src = dataUrl;
      image.removeAttribute('data-local-image');
    } catch {
      if (elements.previewOutput.dataset.previewToken !== previewToken) {
        return;
      }

      image.setAttribute('data-image-error', 'true');
    }
  }
}

function renderPreview(model: AppModel, elements: AppElements): void {
  const previewToken = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  elements.previewOutput.dataset.previewToken = previewToken;
  elements.previewOutput.innerHTML = previewHtml(model);
  void hydratePreviewImages(elements, previewToken);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPE_MAP[character]);
}

function buildAncestorChain(rootPath: string, targetDirectoryPath: string): string[] {
  const chain: string[] = [];
  let currentPath: string | null = trimTrailingSeparators(targetDirectoryPath);
  const normalizedRootPath = trimTrailingSeparators(rootPath);

  while (currentPath && currentPath !== normalizedRootPath) {
    chain.unshift(currentPath);
    currentPath = pathDirectoryName(currentPath);
  }

  return currentPath === normalizedRootPath ? chain : [];
}

function createTreeNodes(
  entries: DirectoryEntrySnapshot[],
  existingNodes: DirectoryTreeNode[] = []
): DirectoryTreeNode[] {
  const existingNodesByPath = new Map(existingNodes.map((node) => [node.path, node]));

  return entries.map((entry) => {
    const existingNode = existingNodesByPath.get(entry.path);
    if (existingNode && existingNode.kind === entry.kind) {
      return {
        path: entry.path,
        name: entry.name,
        kind: entry.kind,
        expanded: existingNode.expanded,
        loading: false,
        children: existingNode.children
      };
    }

    return {
      path: entry.path,
      name: entry.name,
      kind: entry.kind,
      expanded: false,
      loading: false,
      children: null
    };
  });
}

function findTreeNode(nodes: DirectoryTreeNode[], path: string): DirectoryTreeNode | null {
  for (const node of nodes) {
    if (node.path === path) {
      return node;
    }

    if (node.children) {
      const nestedNode = findTreeNode(node.children, path);
      if (nestedNode) {
        return nestedNode;
      }
    }
  }

  return null;
}

async function loadTreeNodes(
  path: string,
  existingNodes: DirectoryTreeNode[] = []
): Promise<DirectoryTreeNode[]> {
  try {
    const entries = await listDirectoryEntries(path);
    return createTreeNodes(entries, existingNodes);
  } catch {
    return [];
  }
}

async function loadNodeChildren(node: DirectoryTreeNode): Promise<void> {
  node.children = await loadTreeNodes(node.path, node.children ?? []);
  node.loading = false;
}

async function refreshExpandedTreeNodes(nodes: DirectoryTreeNode[]): Promise<void> {
  for (const node of nodes) {
    if (node.kind !== 'directory' || !node.expanded) {
      continue;
    }

    node.children = await loadTreeNodes(node.path, node.children ?? []);
    if (node.children.length > 0) {
      await refreshExpandedTreeNodes(node.children);
    }
  }
}

function renderTreeChildren(node: DirectoryTreeNode, activePath: string | null): string {
  if (node.loading) {
    return `<div class="tree-loading">${escapeHtml(uiCopy.directoryTreeLoading)}</div>`;
  }

  if (!node.children || node.children.length === 0) {
    return `<div class="tree-empty">${escapeHtml(uiCopy.directoryTreeEmpty)}</div>`;
  }

  return `<ul class="tree-list">${renderTreeNodes(node.children, activePath)}</ul>`;
}

function renderTreeNodes(nodes: DirectoryTreeNode[], activePath: string | null): string {
  return nodes
    .map((node) => {
      const isSelected = node.path === activePath;
      const isDirectory = node.kind === 'directory';
      const caret = isDirectory ? (node.expanded ? '▾' : '▸') : '•';
      const action = isDirectory ? 'toggle-node' : 'open-file';
      const children = isDirectory && node.expanded ? renderTreeChildren(node, activePath) : '';

      return `
        <li class="tree-item">
          <button
            class="tree-node${isSelected ? ' is-selected' : ''}"
            type="button"
            data-tree-action="${action}"
            data-tree-path="${escapeHtml(node.path)}"
          >
            <span class="tree-caret${isDirectory ? '' : ' tree-caret-empty'}" aria-hidden="true">${caret}</span>
            <span class="tree-node-label">${escapeHtml(node.name)}</span>
          </button>
          ${children}
        </li>
      `;
    })
    .join('');
}

function renderTree(model: AppModel, elements: AppElements): void {
  const { tree } = model;
  elements.treePanel.hidden = !tree.rootPath;

  if (!tree.rootPath) {
    elements.treeContent.innerHTML = '';
    return;
  }

  elements.treePanel.dataset.collapsed = tree.collapsed ? 'true' : 'false';
  elements.treeRootName.textContent = tree.rootName;
  elements.treeToggle.textContent = tree.collapsed ? '›' : '‹';

  const toggleLabel = tree.collapsed ? uiCopy.expandDirectoryTree : uiCopy.collapseDirectoryTree;
  elements.treeToggle.setAttribute('aria-label', toggleLabel);
  elements.treeToggle.title = toggleLabel;

  if (tree.collapsed) {
    elements.treeContent.innerHTML = '';
    return;
  }

  if (tree.loading) {
    elements.treeContent.innerHTML = `<p class="tree-empty">${escapeHtml(uiCopy.directoryTreeLoading)}</p>`;
    return;
  }

  if (tree.nodes.length === 0) {
    elements.treeContent.innerHTML = `<p class="tree-empty">${escapeHtml(uiCopy.directoryTreeEmpty)}</p>`;
    return;
  }

  elements.treeContent.innerHTML = `<ul class="tree-list">${renderTreeNodes(tree.nodes, model.document.path)}</ul>`;
}

function syncSelectedTreeNode(elements: AppElements, activePath: string | null): void {
  if (!activePath) {
    return;
  }

  const activeNode = Array.from(
    elements.treeContent.querySelectorAll<HTMLElement>('[data-tree-path]')
  ).find((node) => node.dataset.treePath === activePath);

  activeNode?.scrollIntoView({ block: 'nearest' });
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

  renderTree(model, elements);
  syncSelectedTreeNode(elements, model.document.path);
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

function resolveTreeRootPath(model: AppModel): string | null {
  const documentDirectoryPath = pathDirectoryName(model.document.path);
  if (!documentDirectoryPath) {
    return null;
  }

  if (model.tree.rootPath && isPathInsideDirectory(model.document.path!, model.tree.rootPath)) {
    return model.tree.rootPath;
  }

  return documentDirectoryPath;
}

async function expandTreeToCurrentDocument(
  model: AppModel,
  elements: AppElements,
  isEditing: boolean
): Promise<void> {
  if (!model.tree.rootPath || !model.document.path) {
    return;
  }

  const documentDirectoryPath = pathDirectoryName(model.document.path);
  if (!documentDirectoryPath || !isPathInsideDirectory(documentDirectoryPath, model.tree.rootPath)) {
    return;
  }

  for (const ancestorPath of buildAncestorChain(model.tree.rootPath, documentDirectoryPath)) {
    const node = findTreeNode(model.tree.nodes, ancestorPath);
    if (!node || node.kind !== 'directory') {
      return;
    }

    if (node.children === null) {
      node.loading = true;
      render(model, elements, isEditing);
      await loadNodeChildren(node);
    }

    node.expanded = true;
  }

  render(model, elements, isEditing);
}

async function syncDirectoryTree(
  model: AppModel,
  elements: AppElements,
  isEditing: boolean,
  forceReload = false
): Promise<void> {
  const nextRootPath = resolveTreeRootPath(model);
  if (!nextRootPath) {
    model.tree = createTreeState();
    render(model, elements, isEditing);
    return;
  }

  const rootChanged = model.tree.rootPath !== nextRootPath;
  if (rootChanged) {
    model.tree = {
      collapsed: false,
      loading: true,
      rootPath: nextRootPath,
      rootName: pathBaseName(nextRootPath),
      nodes: []
    };
    render(model, elements, isEditing);
    model.tree.nodes = await loadTreeNodes(nextRootPath);
    model.tree.loading = false;
  } else if (forceReload) {
    model.tree.loading = true;
    render(model, elements, isEditing);
    model.tree.nodes = await loadTreeNodes(nextRootPath, model.tree.nodes);
    await refreshExpandedTreeNodes(model.tree.nodes);
    model.tree.loading = false;
  } else if (model.tree.nodes.length === 0) {
    model.tree.loading = true;
    render(model, elements, isEditing);
    model.tree.nodes = await loadTreeNodes(nextRootPath, model.tree.nodes);
    model.tree.loading = false;
  }

  model.tree.rootName = pathBaseName(nextRootPath);
  await expandTreeToCurrentDocument(model, elements, isEditing);
  render(model, elements, isEditing);
}

async function toggleTreeNode(
  model: AppModel,
  elements: AppElements,
  nodePath: string,
  isEditing: boolean
): Promise<void> {
  const node = findTreeNode(model.tree.nodes, nodePath);
  if (!node || node.kind !== 'directory') {
    return;
  }

  node.expanded = !node.expanded;
  if (node.expanded && node.children === null) {
    node.loading = true;
    render(model, elements, isEditing);
    await loadNodeChildren(node);
  }

  render(model, elements, isEditing);
}

function closeEditor(elements: AppElements, setEditing: SetEditing, wasEditing: boolean): void {
  setEditing(false);

  if (wasEditing) {
    elements.editorInput.blur();
  }
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function waitForImageToSettle(image: HTMLImageElement): Promise<void> {
  if (image.complete && image.naturalWidth > 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const finish = (): void => {
      image.removeEventListener('load', finish);
      image.removeEventListener('error', finish);
      window.clearTimeout(timeoutId);
      resolve();
    };

    const timeoutId = window.setTimeout(finish, 2000);
    image.addEventListener('load', finish, { once: true });
    image.addEventListener('error', finish, { once: true });
  });
}

async function waitForPreviewToSettle(elements: AppElements, previewToken: string): Promise<void> {
  const startedAt = Date.now();

  while (
    elements.previewOutput.dataset.previewToken === previewToken &&
    elements.previewOutput.querySelector('img[data-local-image]') &&
    Date.now() - startedAt < 2000
  ) {
    await wait(40);
  }

  if (elements.previewOutput.dataset.previewToken !== previewToken) {
    return;
  }

  const images = Array.from(elements.previewOutput.querySelectorAll<HTMLImageElement>('img'));
  await Promise.all(images.map((image) => waitForImageToSettle(image)));
}

async function handleExportPdfRequest(
  model: AppModel,
  elements: AppElements,
  setEditing: SetEditing,
  isEditing: boolean
): Promise<void> {
  if (!model.document.path && !model.document.content.trim()) {
    return;
  }

  if (isEditing) {
    closeEditor(elements, setEditing, true);
  }

  await nextAnimationFrame();
  const previewToken = elements.previewOutput.dataset.previewToken ?? '';
  await waitForPreviewToSettle(elements, previewToken);
  await nextAnimationFrame();
  window.print();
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
  await syncDirectoryTree(model, elements, wasEditing);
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
    await syncDirectoryTree(model, elements, isEditing);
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

async function handleOpenPathRequest(
  path: string,
  model: AppModel,
  elements: AppElements,
  setEditing: SetEditing,
  isEditing: boolean
): Promise<void> {
  if (path === model.document.path) {
    return;
  }

  const canReplaceDocument = await confirmDocumentReplacement(model, elements, isEditing);
  if (!canReplaceDocument) {
    return;
  }

  const nextDocument = await openDocument(path);
  await applyDocumentTransition(model, elements, setEditing, nextDocument, isEditing);
}

async function handleOpenRequest(
  model: AppModel,
  elements: AppElements,
  setEditing: SetEditing,
  isEditing: boolean
): Promise<void> {
  const path = await pickOpenDocumentPath();
  if (!path) {
    return;
  }

  await handleOpenPathRequest(path, model, elements, setEditing, isEditing);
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
    case 'export_pdf':
      await handleExportPdfRequest(model, elements, setEditing, isEditing());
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
    external: externalState,
    tree: createTreeState()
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
  await syncDirectoryTree(model, elements, editing);

  const unlistenExternal = await listenForExternalChange((snapshot) => {
    model.external = snapshot;
    render(model, elements, editing);
  });

  const unlistenMenu = await listenForMenuAction((action) => {
    void handleMenuAction(action, model, elements, setEditing, () => editing);
  });

  const unlistenClose = await listenForCloseRequest(() => resolveCloseRequest(model, elements));

  await restartMonitor(model.document.path);

  elements.previewOutput.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const documentLink = target.closest<HTMLAnchorElement>('a[data-document-link]');
    if (documentLink) {
      event.preventDefault();
      const path = documentLink.dataset.documentLink;
      if (path) {
        void handleOpenPathRequest(path, model, elements, setEditing, editing);
      }
      return;
    }

    const externalLink = target.closest<HTMLAnchorElement>('a[data-external-link]');
    if (externalLink) {
      event.preventDefault();
      const url = externalLink.dataset.externalLink;
      if (url) {
        void openExternalLink(url);
      }
      return;
    }

    if (target.closest('a[href]')) {
      return;
    }

    if (!editing && !model.external.has_pending_change) {
      toggleEditing();
    }
  });

  root.addEventListener(
    'click',
    async (event) => {
      const target = event.target as HTMLElement;

      if (target.closest('#tree-toggle')) {
        model.tree.collapsed = !model.tree.collapsed;
        render(model, elements, editing);
        return;
      }

      const treeNode = target.closest<HTMLElement>('[data-tree-action]');
      if (treeNode) {
        const treeAction = treeNode.dataset.treeAction;
        const treePath = treeNode.dataset.treePath;

        if (treeAction === 'toggle-node' && treePath) {
          await toggleTreeNode(model, elements, treePath, editing);
          return;
        }

        if (treeAction === 'open-file' && treePath) {
          await handleOpenPathRequest(treePath, model, elements, setEditing, editing);
          return;
        }
      }

      const actionButton = target.closest<HTMLButtonElement>('[data-action]');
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

  window.addEventListener('focus', () => {
    if (model.tree.rootPath) {
      void syncDirectoryTree(model, elements, editing, true);
    }
  });

  window.addEventListener('beforeunload', () => {
    void stopChangeMonitor();
    void unlistenExternal();
    void unlistenMenu();
    void unlistenClose();
  });
}
