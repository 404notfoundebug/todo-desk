# Todo Widget · GNOME 42 第 8 版

这是适用于 Ubuntu 22.04 的桌面待办小组件。在 GNOME Shell 42.9、GJS 1.72、GTK 4.6、libadwaita 1.1 和 X11 上测试。清单保存在本地，使用时无需联网。

此移植版由 [Todo Desk](https://github.com/404notfoundebug/todo-desk) 独立维护，与原项目没有隶属关系。右键打开「偏好设置」，在「常规」中打开「关于与开源许可」即可离线查看版权信息和 GPL 第 3 版全文。

## 桌面预览

小窗默认显示「待办事项」和未完成任务。查看已完成任务时，标题切换为「已完成事项」。通过快捷键添加任务，使用独立应用编辑、排序或删除任务。两个界面共用本地清单，文件变化会自动同步。

| 操作 | 方法 |
| --- | --- |
| 查看安排 | 任务下方显示开始、截止和可选的时刻。悬停查看完整日期和提醒。点击长备注可展开或收起 |
| 完成或恢复 | 勾选完成。右键选「查看已完成」，取消勾选即可恢复。选「查看全部待办」返回 |
| 打开独立应用 | 点右上角「打开 App ↗」打开或唤回独立窗口。也可以右键选「打开待办清单」 |
| 移动或固定 | 拖动任务文字或空白处可移动整个小窗。右键选「锁定位置」可防止误拖 |
| 切换雾透 | 右键打开「偏好设置 → 外观 → 预设主题」，选择「雾透」。小窗随快速添加框和独立应用切换深浅色，原有自定义颜色仍会保留 |
| 调整布局 | 「常规」可调位置、宽度和置顶。「外观」可以设置字号、圆角和内边距 |

## 桌面快速添加

按设置中的快速添加快捷键，在当前屏幕中央输入任务。新装时默认为 **Super + Alt + T**，升级时保留已设置的组合键，例如 **Alt + T**。

输入 `明天下午3点 测试二维码定位 #研发 !A 提前10分钟提醒`，输入框会离线识别出标题「测试二维码定位」、明天 15:00、研发项目、优先级 A 和 14:50 提醒。还可加上 `截止下周五`。点标签直接选择或清除。计划时间和项目支持组合选择，点「完成」返回，按回车创建任务。Shift + 回车可添加备注，Esc 可返回或取消。在已完成视图新增时会自动切回全部待办。

提醒按开始时刻计算，改期会保留提前量。独立 App 关闭时仍由启用的小窗发送 GNOME 通知，已完成和已删除的任务不会提醒。锁屏、休眠、勿扰或停用扩展可能影响通知显示。独立 App 可调整或取消已有提醒。清除开始时刻并保存会同时清除提醒。

## 清单格式与兼容性

默认使用 `~/todo.txt`，文件不存在时会在首次加载时创建。可在「常规」选择另一份本地 UTF-8 文本文件。以下为示例，安装不会写入这些内容。

```text
(A) 整理项目周报 #工作 plan:2026-12-17T14:30 due:2026-12-18 remind:10m
    汇总进度和下周计划
复习笔记 +学习 plan:2026-12-18
买咖啡豆 #生活
x 备份文档 #工作 plan:2026-12-15T10:00
```

- 标题行的 `plan:YYYY-MM-DD` 或 `plan:YYYY-MM-DDTHH:MM` 记录本地计划时间，24 小时制。日期和时刻独立于 `due:` 截止日期。备注行用空格缩进。
- 标题前的 `x ` 表示已完成。仍支持 `(A)` 至 `(Z)`、`due:today`、`due:tomorrow` 和 `due:2026-12-31`。
- 旧任务没有计划时间时保持原样。若回退至第 1 版，计划字段会显示为标题中的普通文本。
- 其他程序修改文件时会自动刷新。两端共享写入互斥和内容校验。勾选时遇到文件冲突，请核对最新清单后重试。
- 单个文件上限为 2 MiB。长列表首次显示 100 条，点击「显示更多」继续。添加新任务后自动滚到末尾，可向上查看更多早期任务。
- 桌面位置按主显示器工作区保存。验证环境为 X11，未验证 Wayland 和 GNOME 的其他大版本。

有开始时刻时，`remind:10m` 表示提前 10 分钟，`remind:0m` 表示准时。防重复通知的摘要和过期时间保存在本机 `~/.local/state/todo-desk/reminders.json`。

## 安装、升级和回退

先保存旧版小窗和独立应用里的草稿。在项目根目录中运行安装脚本，同时安装独立 App 和小窗。安装会保留已有设置和清单，并备份程序文件。

```bash
python3 install.py
```

X11 下可按 **Alt + F2**，输入小写 **r** 后回车，或注销再登录。Shell 会短暂闪屏并重新加载桌面扩展。之后可执行以下命令。

```bash
gnome-extensions enable todo-widget-42@local
gnome-extensions info todo-widget-42@local
```

设置页也可以通过 `gnome-extensions prefs todo-widget-42@local` 打开。若已启用但看不到小窗，先最小化前台窗口或使用快捷键。

若要回退，在项目根目录运行 `python3 install.py --undo`，再按上方说明重载 Shell。回退保留清单和数据备份。

## 停用或卸载

```bash
gnome-extensions disable todo-widget-42@local
gnome-extensions uninstall todo-widget-42@local
```

卸载保留清单文件。扩展标识为 `todo-widget-42@local`，设置路径为 `/org/gnome/shell/extensions/todowidget42/`。

## 来源与源码

基于 [Hamza-Djellal 的 Todo Widget](https://github.com/Hamza-Djellal/todo-widget/tree/00184c1f60c06f04d5cdaf25a78be293548742a7) 仓库所附 JavaScript 版本。原项目沿用了 [vitals-widget](https://github.com/austinemk/vitals-widget) 的部分设计。2026-12-15 本地移植至 GNOME 42，调整设置界面、桌面层级、输入区域、滚动布局、文件同步及中文支持。2026-12-16 新增已完成分类和计划日期、时刻编辑，改进清除确认和滚动定位。版本号与标识独立于 [GNOME 扩展站原版](https://extensions.gnome.org/extension/10091/todo-widget/)。

第 3 版新增独立窗口入口、两端同时保存时的保护及冲突草稿。2026-12-25 第 4 版加入日期范围显示、截止日期编辑与优先级选择。2026-12-26 第 5 版加入居中输入框、中文离线识别和本地提醒，第 6 版改为点选标签并修复毛玻璃边缘和按钮重绘。第 7 版将桌面小窗改为雾透列表，编辑操作移至独立应用。第 8 版在列表上方加入标题和打开独立应用的按钮。完整源码按 [GNU GPL 第 3 版](LICENSE) 分发，在适用法律允许的范围内不提供担保。小窗随附的 THIRD_PARTY_NOTICES.md 保存了上游的版权声明和原始许可信息，包括 Copyright (C) 2024 ctrln3rd。

如需单独打包小窗，在源码的 widget 目录执行下列命令。独立 App 要通过上层目录的安装脚本另行安装。

```bash
glib-compile-schemas --strict --dry-run schemas
gnome-extensions pack --extra-source=glass.js --extra-source=quick.js --extra-source=spotlight.js --extra-source=quickPicker.js --extra-source=choices.js --extra-source=reminders.js --extra-source=desktop.js --extra-source=storage.js --extra-source=todo.js --extra-source=legal.js --extra-source=LICENSE --extra-source=../THIRD_PARTY_NOTICES.md --extra-source=README.md --schema=schemas/org.gnome.shell.extensions.todowidget42.gschema.xml .
```
