# Todo Desk · 上游版权与许可声明

Todo Desk 由 404notfoundebug 独立维护。本项目与 Todo Widget、Vitals Widget 及 GNOME 项目没有隶属或官方合作关系。下列项目的名称用于说明来源和兼容性。

Copyright © 2026 Todo Desk contributors（本项目新增和修改的部分）

本版本整体按 GNU General Public License 第 3 版（GPL-3.0-only）分发。在许可条款下，你可以运行、研究、修改和再分发本软件。在适用法律允许的范围内，本软件不提供任何担保。完整条款见随附的 LICENSE，尤其是第 15、16 条。上游对原有代码授予的许可继续有效。

此版本的完整源码和安装脚本随包提供。项目主页为 <https://github.com/404notfoundebug/todo-desk>。

## Todo Widget

原作者为 Hamza-Djellal 及项目贡献者。移植基于 Todo Widget 第 6 版仓库内的 extension.zip，其仓库随附 GNU GPL 第 3 版全文。

- 源码版本 <https://github.com/Hamza-Djellal/todo-widget/tree/00184c1f60c06f04d5cdaf25a78be293548742a7>
- 许可原文 <https://github.com/Hamza-Djellal/todo-widget/blob/00184c1f60c06f04d5cdaf25a78be293548742a7/LICENSE>

2026-12-15 至 2026-12-16，Todo Desk 贡献者将小窗及设置移植到 GNOME 42，调整桌面布局、本地存储和中文界面，增加计划时间、已完成视图、编辑冲突处理以及独立窗口入口。独立应用复用小窗的清单解析和存储代码。移植后的 JavaScript 源码可直接编辑，安装时从 XML 生成 GSettings 配置。

2026-12-25，Todo Desk 贡献者修改小窗的任务编辑器、清单解析、时间显示和样式，加入起止日期和优先级选择，并在独立应用中新增外观切换、周视图、月历与日期范围编辑。

2026-12-26，Todo Desk 贡献者修改快速添加快捷键的交互、编辑器、共享清单格式和小窗样式，新增屏幕中央的快速输入框、中文离线解析、提醒调度及 GNOME 通知，并在独立应用中加入已有提醒的编辑功能。同日完成的第 6 版小窗调整了输入框的实时模糊、圆角裁剪和重绘方式，并增加日期、时刻、项目、优先级与提醒选择控件。

2026-12-26，Todo Desk 贡献者在第 7 版中将桌面小窗改为任务列表预览，移除小窗内的编辑、拖动排序和清除操作，调整右键菜单和偏好设置，并让小窗与快速添加框共用实时模糊和深浅色外观。

2026-12-26，Todo Desk 贡献者在第 8 版中为桌面预览增加固定标题和打开独立应用的按钮，调整按钮的按压反馈和窗口唤回行为。

## Vitals Widget

Todo Widget 的原作者在项目说明中致谢 ctrln3rd（Austine）及 Vitals Widget 贡献者，并说明早期版本在该项目基础上改编。下方保留 Todo Widget 早期许可文件中的原始声明。该文件与 Vitals Widget 相应历史版本的许可文件内容一致。

- Todo Widget 历史声明 <https://github.com/Hamza-Djellal/todo-widget/blob/075ea5a6ce9751c9c2bfe33ac0c3bf92bf93c1e2/LICENSE>
- Vitals Widget 历史声明 <https://github.com/stinmark/vitals-widget/blob/13e2e5d93f1dac7d5fab879951f3b259717056f4/LICENSE>

```text
GNU GENERAL PUBLIC LICENSE
Version 3, 29 June 2007

Copyright (C) 2024 ctrln3rd

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.

---

Full license text available at: https://www.gnu.org/licenses/gpl-3.0.en.html
```

Vitals Widget 的后续版本使用 Copyright (C) 2025 Austine 署名，延续第 3 版或后续版本的许可。该版本仅用于说明署名沿革。

<https://github.com/stinmark/vitals-widget/blob/cf0839aacec633961f0f86f34bfad075682049de/LICENSE>
