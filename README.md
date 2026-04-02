# zoymd

极简、安全、稳定的 Markdown 桌面查看与编辑器。

## 初衷

zoymd 不是大而全的笔记软件。

它只做一件事：

- 以尽可能小的体积、依赖少
- 提供安静、可靠、省内存、省电的 Markdown 查看与编辑体验

我们的目标不是复刻 Obsidian。
我们的目标是把“轻量 Markdown 桌面应用”做到极致。

## 开发原则

- 安全稳定第一，功能第二
- 简洁优雅就是生产力
- 能不用的依赖就不用
- 能不用的权限就不用
- 能不用的界面元素就不用
- 能用 100 行解决的问题，不写 101 行
- 每次改动都要经过 `lint`、`dryrun`、`smoke`

## 技术栈

- 桌面壳：Tauri 2
- 系统层：Rust
- 前端：Vite + TypeScript
- UI：原生 DOM + CSS
- 目标平台：Windows / macOS / Linux

当前明确不做：

- React / Vue
- 数据库
- 云同步
- 插件系统
- 自动热刷新外部文件
- 重型富文本编辑器栈

## 当前产品边界

- 打开 Markdown 文件
- 保存 / 另存为
- 极简目录树，只显示文件夹和 Markdown 文件
- 单窗格预览式编辑
- 预览支持标题、表格、图片、链接、代码块等常用 Markdown 语法
- 外部文件变化提示 `Reload / Ignore`
- 原生菜单、快捷键、关闭保护
- 原生 `Export PDF...`，复用系统打印能力，并收稳页边距与图片打印

## 预览支持

- 标题、段落、引用、列表、分割线
- 粗体、斜体、行内代码、代码块、删除线、高亮
- 表格、图片、外部链接、本地 Markdown 链接

## 界面原则

- 页面只保留文档本身和必要操作
- 菜单保持克制，不做文件管理器
- 目录树只服务 Markdown 导航，不显示无关噪音
- PDF 导出走系统原生能力，不引入重型引擎

## 运行

在项目根目录执行：

```bash
npm run doctor
npm run lint
npm run dryrun
npm run smoke
npm run dev:desktop
npm run bundle:desktop
```

原生安装包按宿主系统构建：

- Linux：`npm run bundle:linux`
- macOS：`npm run bundle:macos`
- Windows：`npm run bundle:windows`

## 现在的取舍

如果“更像某个产品”会明显增加体积、依赖、内存或复杂度，就不做。

zoymd 优先追求：

- 更小
- 更稳
- 更省
- 更容易长期维护
