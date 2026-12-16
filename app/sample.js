// SPDX-License-Identifier: GPL-3.0-only
// A separate home for sample tasks and attachments, never the live task file.
const {GLib} = imports.gi;
const T = imports.todo;
const join = (...p) => GLib.build_filenamev(p);

function makeSample(dir, now = new Date()) {
    const plan = (offset, at = '') => ' plan:' + T.dayKey(offset,now) + (at?'T'+at:'');
    const due = n => ' due:' + T.dayKey(n,now);
    const folder = join(dir,'测试资料');
    GLib.mkdir_with_parents(folder,0o700);
    GLib.file_set_contents(join(folder,'测试记录.txt'),'本文件为演示资料。\n');
    const text = [
        '(A) 核对导航测试结果 #研发' + plan(0,'09:30') + due(2),
        '    核对新旧版本的轨迹，记录需要复测的场景。',
        '    - [x] 整理两组测试数据',
        '    - [ ] 对照关键位置的偏差',
        '    - [ ] 补充测试结论',
        '    - [资料] ' + folder,
        '和设计同事确认界面细节 #工作' + plan(0,'11:00'),
        '    带上窗口截图和使用说明。',
        '整理相机标定记录 #研发' + plan(0,'14:30'),
        '    - [x] 检查场景编号',
        '    - [x] 整理图片',
        '    - [ ] 汇总结果',
        '(A) 发送版本验收清单 #工作' + plan(0,'17:00') + due(0),
        '下班后取快递 #生活' + plan(0,'18:30'),
        '复习坐标变换的笔记 +学习' + plan(0),
        '    - [资料] https://www.gnome.org/',
        '备份本周的报告 #工作' + plan(0),
        '更新项目说明 #工作' + plan(1,'10:00'),
        '(B) 整理实验数据 #研发' + plan(2,'15:00'),
        '去图书馆还书 #生活' + plan(5),
        '查看上次测试记录 #研发' + plan(-1,'16:00') + due(-1),
        '预约下次讨论 #工作',
        '购买移动硬盘',
        'x 整理桌面文档 #工作' + plan(-1),
        'x 归档旧版本 #研发',
    ].join('\n') + '\n';
    const path = join(dir,'样例清单.txt');
    GLib.file_set_contents(path,text);
    return path;
}
