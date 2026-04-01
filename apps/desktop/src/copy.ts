export const uiCopy = {
  appName: 'zoymd',
  untitledDocument: 'Untitled',
  emptyPreviewHtml: '<p class="preview-empty">点击开始书写。</p>',
  editorPlaceholder: '在这里书写 Markdown',
  externalChangeLabel: '检测到外部修改',
  ignoreAction: '忽略',
  reloadAction: '重新载入',
  directoryTreeLabel: '目录',
  directoryTreeEmpty: '当前目录没有 Markdown 文件。',
  directoryTreeLoading: '正在载入目录…',
  collapseDirectoryTree: '收起目录',
  expandDirectoryTree: '展开目录',
  closePromptTitle: '未保存修改',
  closePromptButtons: {
    save: '保存',
    discard: '不保存',
    cancel: '取消'
  },
  closePromptMessage(fileLabel: string): string {
    return `关闭前要保存 ${fileLabel} 的修改吗？`;
  }
} as const;
