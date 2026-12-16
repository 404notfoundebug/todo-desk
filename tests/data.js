// SPDX-License-Identifier: GPL-3.0-only
const {GLib,Gio}=imports.gi;
const D=imports.data, M=imports.model;
const join=(...p)=>GLib.build_filenamev(p);
const tmp=GLib.dir_make_tmp('todo-desk-check-XXXXXX');
const loop=new GLib.MainLoop(null,false);
let count=0, failed=false;
function ok(value,caption) { if(!value) throw new Error(caption); count++; }
async function reject(fn,caption) {
    let rejected=false;
    try {await fn();} catch(e){rejected=true;}
    ok(rejected,caption);
}
const bytes=path=>GLib.file_get_contents(path)[1];
const read=path=>new TextDecoder().decode(bytes(path));
const write=(path,data)=>GLib.file_set_contents(path,data);
const wait=ms=>new Promise(resolve=>GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
    resolve();return GLib.SOURCE_REMOVE;
}));
async function run() {
    const file=join(tmp,'自定义 目录','任务.txt');
    const a=new D.DeskFile(file,true), b=new D.DeskFile(file,true);
    ok(await a.read(),'initial missing file');
    ok(!GLib.file_test(file,GLib.FileTest.EXISTS),'read does not create file');
    await a.write('','标题 #工作\n');
    ok(await b.read() && b.text==='标题 #工作\n','create/read other client');
    const legacy='\uFEFF(A) 标题 +工作 due:today\r\n\t备注第一行\r\n\t- [ ] 检查\r\n';
    write(file,legacy);
    ok(await a.read() && a.text===legacy.slice(1).replace(/\r\n/g,'\n'),'BOM and CRLF');
    const hash=()=>GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256,bytes(file));
    const original=hash();
    ok(!await a.read() && original===hash(),'read-only no changes');
    const name=await a.backup();
    ok(a.backups().length===1 && a.backups()[0]===name,'list backup');
    ok(original===hash() && await a.preview(name)===a.text,'backup exact');
    const localBackup=Gio.File.new_for_path(join(a.backupDir,name));
    const mode=localBackup.query_info('unix::mode',0,null).get_attribute_uint32('unix::mode');
    ok((mode&0o077)===0,'private backup');
    const edited=a.text.replace('[ ]','[x]');
    await a.write(a.text,edited);
    const expected=new TextEncoder().encode(legacy.replace('[ ]','[x]'));
    const actual=bytes(file);
    ok(actual.length===expected.length && expected.every((v,i)=>actual[i]===v),'BOM and CRLF after update');
    const before=hash();
    await reject(()=>b.write(b.text,'过期快照\n'),'stale guard');
    ok(before===hash(),'no overwrite on conflict');
    await b.read();
    ok(b.text===edited,'reload after stale snapshot');
    let signals=0;
    b.watch(()=>signals++);
    const second=await b.backup('恢复前');
    const preview=await b.preview(name);
    ok(D.diff(b.text,preview).includes('- [x] 检查') && D.diff(b.text,preview).includes('- [ ] 检查'),'restore diff');
    await b.write(b.text,preview);
    await wait(280);
    ok(signals>0,'file monitor');
    ok(hash()===original && await b.preview(second)===edited,'restore and pre-restore backup');
    await reject(()=>b.preview('../任务.txt'),'private backup list only');
    b.close();
    const doc=join(tmp,'报告 分析.txt');
    write(doc,'本地资料');
    ok((await D.destination(doc)).uri===Gio.File.new_for_path(doc).get_uri(),'local document uri');
    ok((await D.destination(tmp)).mime==='inode/directory','folder link');
    ok((await D.destination('https://example.org/文档')).web,'web link without opening');
    await reject(()=>D.destination(join(tmp,'missing')),'broken link');
    const shortcut=join(tmp,'打开.desktop');
    write(shortcut,'[Desktop Entry]\nType=Application\n');
    await reject(()=>D.destination(shortcut),'no .desktop launch');
    Gio.File.new_for_path(doc).set_attribute_uint32('unix::mode',0o700,0,null);
    await reject(()=>D.destination(doc),'never open executable');
    const sl=Gio.File.new_for_path(join(tmp,'fake.txt'));
    sl.make_symbolic_link(doc,null);
    await reject(()=>D.destination(sl.get_path()),'no executable target via symlink');
    const bad=new D.DeskFile(join(tmp,'错误.txt'),true);
    write(bad.path,new Uint8Array([255,248,200,10]));
    await reject(()=>bad.read(),'invalid UTF-8');
    write(bad.path,new Uint8Array([97,0,98]));
    await reject(()=>bad.read(),'NUL');
    write(bad.path,'a'.repeat(2*1024*1024+1));
    await reject(()=>bad.read(),'2 MiB guard read');
    await reject(()=>b.write(b.text,'b'.repeat(2*1024*1024+1)),'2 MiB guard write');
    const c=new D.DeskFile(join(tmp,'raced.txt'),true);
    await c.read();write(c.path,'别处建立的内容\n');
    await reject(()=>c.write('','我的草稿\n'),'file created after first read');
    ok(read(c.path)==='别处建立的内容\n','preserve concurrently created file');
    const originalPath=Gio.File.new_for_path(file);
    originalPath.move(Gio.File.new_for_path(join(tmp,'原件.txt')),0,null,null);
    await reject(()=>b.read(),'moved file not recreated');
    ok(!originalPath.query_exists(null),'no recreation');
    for (let i=0;i<32;i++) {
        // Both instances have the same snapshot and enter save in the same turn.
        const name=join(tmp,'两端同时保存.txt');
        write(name,'原任务 '+i);
        const first=new D.DeskFile(name,true), second=new D.DeskFile(name,true);
        await Promise.all([first.read(),second.read()]);
        const outcomes=await Promise.allSettled([
            first.write(first.text,'App 编辑 '+i),second.write(second.text,'小窗编辑 '+i)]);
        ok(outcomes.filter(v=>v.status==='fulfilled').length===1,'only one concurrent save succeeds');
        const winner=outcomes[0].status==='fulfilled'?first:second;
        ok(read(name)===winner.text,'winning edit kept');
        const other=winner===first?second:first;
        await other.read();
        ok(other.text===winner.text,'loser can reload');
    }
    a.close();
    print('PASS ' + count + ' file and resource checks');
}
run().catch(e=>{logError(e);failed=true;}).finally(()=>loop.quit());
loop.run();
if(failed) imports.system.exit(1);
