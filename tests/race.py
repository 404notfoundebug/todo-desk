#!/usr/bin/python3
"""Try replacing the same snapshot from two independent GJS instances."""
from pathlib import Path
import subprocess
import tempfile
import time
import os
root=Path(__file__).resolve().parents[1]
worker=r'''
const {GLib}=imports.gi;
const loop=new GLib.MainLoop(null,false);
const dir=ARGV[0], side=ARGV[1], file=new imports.storage.TaskFile(dir+'/tasks.txt');
let failed=false;
async function run(){
    for(let i=0;i<24;i++){
        await file.read();
        GLib.file_set_contents(dir+'/'+side+i+'.ready','');
        const end=GLib.get_monotonic_time()+5000000;
        while(!GLib.file_test(dir+'/go'+i,GLib.FileTest.EXISTS)){
            if(GLib.get_monotonic_time()>end)throw new Error('timed out');
            GLib.usleep(200);
        }
        let result;
        try{result=(await file.save(side+i))?'saved':'error';}
        catch(error){result=error.message.includes('changed outside')?'conflict':'error';}
        GLib.file_set_contents(dir+'/'+side+i+'.result',result);
    }
}
run().catch(e=>{logError(e);failed=true;}).finally(()=>loop.quit());
loop.run();
if(failed)imports.system.exit(1);
'''
def wait_for(files):
    start=time.monotonic()
    while not all(file.exists() for file in files):
        if time.monotonic()-start>6: raise TimeoutError(files)
        time.sleep(.0005)
with tempfile.TemporaryDirectory() as folder:
    folder=Path(folder)
    target=folder/'tasks.txt'
    target.write_text('original')
    procs=[subprocess.Popen(['gjs','-I',str(root/'widget'),'-c',worker,str(folder),identity],
                            env={**os.environ,'GIO_USE_VFS':'local'}) for identity in ('app','widget')]
    try:
        for i in range(24):
            bases=[side+str(i) for side in ('app','widget')]
            wait_for([folder/(name+'.ready') for name in bases])
            (folder/f'go{i}').touch()
            paths=[folder/(name+'.result') for name in bases]
            wait_for(paths)
            outcomes=[file.read_text() for file in paths]
            assert sorted(outcomes)==['conflict','saved'], outcomes
            assert target.read_text()==bases[outcomes.index('saved')]
        for proc in procs: assert proc.wait(timeout=3)==0
    finally:
        for proc in procs:
            if proc.poll() is None:
                proc.terminate()
                proc.wait()
print('PASS 24 two-process races')
