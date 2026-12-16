# Todo Desk · 待办清单

在 Ubuntu 22.04 上用桌面小窗随手记事，用独立窗口安排一周的任务。两个界面读写同一份 `~/todo.txt`，关掉独立窗口后，小窗仍可单独使用。无需注册账号，可离线使用。

**独立应用 1.0 · 桌面小窗第 3 版**　已在 GNOME Shell 42.9 和 X11 上验证。Wayland 和其他 GNOME 大版本尚未验证。

本项目由 404notfoundebug 独立维护。桌面小窗基于 [Hamza-Djellal 的 Todo Widget](https://github.com/Hamza-Djellal/todo-widget) 改编，2026-12-15 至 2026-12-16 完成 GNOME 42 移植和独立应用开发。项目与原作者及 GNOME 项目没有隶属关系。

[GNU GPL 第 3 版](LICENSE) · [上游版权与许可声明](THIRD_PARTY_NOTICES.md) · [变更记录](CHANGELOG.md)

![左侧是独立应用的今天清单和任务详情，右侧是显示同一组样例任务的桌面小窗](docs/images/desktop.png)

[新建任务时设置计划](docs/images/plan.png) · [未来 7 天视图](docs/images/week.png) · [应用使用指南](docs/guide.md) · [小窗使用指南](widget/README.md)

## 先用样例试一试

在 Ubuntu 22.04 的 GNOME 桌面上打开终端。如果缺少依赖，可先安装以下软件包。通过 ZIP 获取源码时可以省去 `git`。

```bash
sudo apt install git python3 gjs gir1.2-gtk-4.0 gir1.2-adw-1 libglib2.0-bin
```

克隆仓库并启动样例。也可以从 GitHub 的 **Code → Download ZIP** 下载源码，解压后进入含有 `install.py` 的目录，直接运行最后一行。

```bash
git clone https://github.com/404notfoundebug/todo-desk.git
cd todo-desk
gjs app/main.js --sample
```

样例窗口使用独立的临时清单，不读取个人待办，也不安装扩展。试着按 **Ctrl + N** 新建「整理周报」，把计划开始设为明天 14:30，按 **Ctrl + S** 保存，再到「未来 7 天」查看。关闭样例后重新启动会生成新清单。

## 安装到桌面

1. 在项目根目录用自己的桌面账号运行安装器。**请勿给安装器加 sudo**。它会为当前用户安装应用、菜单图标和小窗，升级前自动备份原程序文件。

   ```bash
   python3 install.py
   ```

2. 在应用菜单搜索 **待办清单** 或 **Todo** 即可打开独立应用。只用独立窗口时，可以让小窗保持停用。
3. 要使用小窗，在 GNOME 42 的 X11 会话中按 **Alt + F2**，输入小写 `r` 并回车。桌面会短暂闪屏并重新加载扩展。也可以注销后重新登录。随后执行下列命令，确认状态为 `ENABLED`。

   ```bash
   gnome-extensions enable todo-widget-42@local
   gnome-extensions info todo-widget-42@local
   ```

小窗顶部的**窗口图标**位于文件按钮与清除按钮之间。点击它可在独立应用里打开当前项目、未分类或已完成列表。再次点击会复用已打开的窗口。

## 日常使用

| 操作 | 用法 |
| --- | --- |
| 快速记录 | 小窗默认用 **Super + Alt + T**，可在设置里修改。独立应用用 **Ctrl + N** 新建、**Ctrl + S** 保存 |
| 安排一天 | 「今天」先按时刻排列，再列出只设日期的任务。「未来 7 天」包含今天和之后六天 |
| 调整计划 | 新增和编辑时都可以设置、修改或清空日期和时刻。可改到明天、下周一，或从原时刻推迟 30 分钟，改期后可撤销 |
| 查找任务 | 按 **Ctrl + F** 搜索标题、项目、备注和步骤，结合状态、优先级、计划或截止条件筛选。手动排序时可拖动任务 |
| 跟进项目 | 用 `#工作` 或 `+学习` 分组，添加步骤、备注和关联文件、目录或网址。星标代表优先级 A |
| 完成与恢复 | 勾选的任务移入「已完成」，取消勾选即可恢复。勾完步骤后仍可自行决定何时完成整条任务 |

**计划开始**表示准备动手的时间，**截止日期**表示最晚要完成的日期。改期会保留截止日期。只选日期的任务在次日才归入「已过计划」。时间按本地时区解释，当前版本不发送定时提醒。

## 数据与备份

清单是 UTF-8 纯文本，单个文件上限为 2 MiB。默认路径为 `~/todo.txt`，可在小窗设置的「常规」中更换。两个界面会跟随同一设置。下方任务计划在 12 月 17 日下午开始，18 日截止。

```text
(A) 整理周报 #工作 plan:2026-12-17T14:30 due:2026-12-18
    - [x] 汇总本周进度
    - [ ] 整理下周安排
    - [资料] ~/文档/周报
去图书馆还书 +生活 plan:2026-12-19
x 归档上周报告 #工作
```

- 任务行以 `x ` 开头表示完成。缩进行属于上一条任务。关联资料只存路径或网址，清单备份不包含关联文件本身。
- 两端同时编辑时会检查文件变化。遇到冲突可核对磁盘内容与草稿，再决定是否另存为新任务。
- 在独立窗口的「备份与恢复」中可创建备份、预览差异或恢复整份清单。恢复前会再备份当前内容。小窗批量清除会永久删除当前范围内的已完成任务，请先备份并核对数量。

## 升级与回退

关闭独立应用，更新仓库或重新解压源码，在项目根目录再次运行 `python3 install.py`。若小窗代码有更新，按安装步骤重新加载 Shell。

撤销最近一次安装时，关闭独立应用，在项目根目录执行以下命令。每次回退一级，程序文件有手动修改时会停止。小窗版本变化后需要重新加载 Shell。

```bash
python3 install.py --undo
```

程序回退不会回滚待办内容。默认情况下，程序历史位于 `~/.local/state/todo-desk/install-history/`，任务备份位于 `~/.local/state/todo-desk/backups/`。

## 开发与测试

独立应用使用 GJS、GTK 4 和 libadwaita。测试环境为 GJS 1.72、GTK 4.6、libadwaita 1.1。安装器会从 XML 编译 GSettings 配置。

| 目录 | 内容 |
| --- | --- |
| [app/](app/) | 独立窗口、任务编辑器、列表、筛选、备份和样例 |
| [widget/](widget/) | GNOME Shell 扩展、偏好设置，以及两端共用的 [清单解析](widget/todo.js) 和 [文件读写](widget/storage.js) |
| [tests/](tests/) | 多时区日期、文件读写、并发保存和 GTK 界面测试 |

在项目根目录运行 `bash tests/run` 可以验证数据与并发操作。完整测试还需要 Xvfb、xauth 和 D-Bus，会在临时目录与独立显示环境中运行。

```bash
sudo apt install xvfb xauth dbus
bash tests/run --gui
```

## 来源与许可

Copyright © 2026 Todo Desk contributors（本项目新增和修改的部分）

感谢 [Todo Widget 第 6 版](https://github.com/Hamza-Djellal/todo-widget/tree/00184c1f60c06f04d5cdaf25a78be293548742a7) 的作者 Hamza-Djellal 及贡献者，以及 [Vitals Widget](https://github.com/stinmark/vitals-widget) 的作者 ctrln3rd（Austine）及贡献者。小窗使用独立标识 `todo-widget-42@local`。历史声明 `Copyright (C) 2024 ctrln3rd` 和原有许可条款保留在[上游声明](THIRD_PARTY_NOTICES.md)中。

本版本按 [GNU GPL 第 3 版](LICENSE)（GPL-3.0-only）分发。你可以按许可证条款修改和再分发本软件。在适用法律允许的范围内，本软件不提供任何担保。

在独立应用的右上菜单或小窗的「偏好设置 → 常规」中打开「关于与开源许可」，即可离线查阅许可全文和上游声明。
