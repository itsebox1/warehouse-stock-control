import {platformUnlockAvailable,enrolPlatformPasskey,verifyPlatformPasskey} from './wsc-platform-passkey.js?v=2.0.30';

export function installPersonalUnlock(ctx) {
  const byId = id => document.getElementById(id);
  const dialog = byId('deviceDialog'), settings = byId('deviceSettings'), unlock = byId('deviceUnlock');
  const pin = byId('devicePin'), confirm = byId('deviceConfirm'), status = byId('deviceStatus');
  document.body.append(dialog);
  const windows = /Windows/i.test(navigator.userAgent);
  const apple = /iPhone|iPad|Macintosh/i.test(navigator.userAgent);
  const label = windows ? 'Windows Hello' : 'Face ID / Touch ID';
  let capable = false, controller, operation, options;
  const key = user => 'wscPersonalUnlock:' + user.uid;
  function read(user) {
    try {return JSON.parse(localStorage.getItem(key(user))) || {};} catch {return {};}
  }
  function refresh() {
    const user = ctx.auth.currentUser;
    settings.hidden = !capable;
    unlock.hidden = !(capable && user && ctx.pinStage() && read(user).enrolled);
    unlock.textContent = 'Unlock with ' + label;
  }
  if (windows || apple) platformUnlockAvailable().then(value => {capable=value;refresh();});
  function close() {
    controller?.abort();controller=null;options=null;pin.value='';byId('deviceAdminPin').value='';
    if (dialog.open) dialog.close();
  }
  byId('deviceClose').onclick = close;
  dialog.addEventListener('close', () => {if (!dialog.open) close();});
  async function call(user,device,operation,extra={},signal) {
    const generation=ctx.generation();
    const idToken=await user.getIdToken();
    const check=()=>{if (generation!==ctx.generation() || !ctx.belongsTo(user) || signal?.aborted) throw Error('Your session changed.');};
    check();
    const res=await fetch(window.WSC_ADMIN_URL,{method:'POST',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'wscPersonalUnlock',operation,device,idToken,...extra}),
      signal:signal || AbortSignal.timeout(30000)});
    const data=await res.json();check();
    if (!res.ok || data.success!==true) throw Error(data.error || 'WSC could not verify this device.');
    return data;
  }
  function mark(user,device,enrolled) {
    localStorage.setItem(key(user),JSON.stringify({device,enrolled}));refresh();
  }
  function configure(enrolled) {
    operation=enrolled?'remove':'register';options=null;
    pin.hidden=confirm.hidden=false;
    confirm.textContent=enrolled?'Remove device unlock':'Set up '+label;
    status.textContent=enrolled?'Device unlock is enabled. Enter your WSC PIN to remove it.':'Enter your WSC PIN to set up '+label+'.';
  }
  settings.onclick=async()=>{
    if (!ctx.hasAccess()) return;
    const user=ctx.auth.currentUser;
    close();controller=new AbortController();const {signal}=controller;
    dialog.showModal();pin.hidden=confirm.hidden=true;status.textContent='Checking this device…';
    try {
      const device=read(user).device || Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
      if (!read(user).device) mark(user,device,false);
      const info=await call(user,device,'info',{},signal);
      mark(user,device,!!info.enrolled);
      if (!info.approved) {status.textContent='For a device used only by you, give your WSC administrator this approval ID: '+info.device;return;}
      configure(info.enrolled);
    } catch(e){if(!signal.aborted)status.textContent=e.message;}
  };
  confirm.onclick=async()=>{
    if (!ctx.hasAccess() || !controller) return close();
    const user=ctx.auth.currentUser,device=read(user).device,{signal}=controller;
    confirm.disabled=true;
    try {
      if (operation==='finish-register') {
        const response=await enrolPlatformPasskey(options,signal);
        const result=await call(user,device,operation,{response},signal);
        mark(user,device,result.enrolled===true);configure(true);
      } else {
        const value=pin.value;pin.value='';
        if (!/^\d{4}$/.test(value)) throw Error('Enter your four-digit WSC PIN.');
        const result=await call(user,device,operation,{pin:value},signal);
        if(operation==='remove'){mark(user,device,false);configure(false);}
        else {options=result.options;operation='finish-register';pin.hidden=true;confirm.textContent='Continue with '+label;status.textContent='Confirm using your device.';}
      }
    } catch(e){if(!signal.aborted){configure(!!read(user).enrolled);status.textContent=e.message;}}
    finally{confirm.disabled=false;}
  };
  unlock.onclick=()=>ctx.run(async user=>{
    if (!ctx.pinStage()) return;
    const device=read(user).device, generation=ctx.generation();
    const {options}=await call(user,device,'unlock');
    const response=await verifyPlatformPasskey(options,AbortSignal.timeout(120000));
    if (ctx.generation()!==generation || !ctx.belongsTo(user) || !ctx.pinStage()) return;
    const {screenLock}=await call(user,device,'finish-unlock',{response});
    if (ctx.generation()===generation && ctx.pinStage() && screenLock?.state==='unlocked') ctx.apply(user,screenLock);
  });
  async function approve(operation) {
    if (!ctx.hasAccess()) return;
    const staff=byId('deviceStaff').value.trim(), device=byId('deviceApproval').value.trim();
    const adminPin=byId('deviceAdminPin'), message=byId('deviceAdminStatus');
    const secret=adminPin.value;adminPin.value='';
    if (!staff || !/^[0-9a-f]{64}$/.test(device) || !/^\d{4}$/.test(secret)) {
      message.textContent='Enter the staff email, device approval ID and your WSC PIN.';return;
    }
    const user=ctx.auth.currentUser;
    try {
      await call(user,device,operation,{staff,pin:secret});
      message.textContent=operation==='approve-device'?'Personal device approved.':'Approval removed.';
    } catch(e){message.textContent=e.message;}
  }
  byId('approvePersonal').onclick=()=>approve('approve-device');
  byId('revokePersonal').onclick=()=>approve('revoke-device');
  return {refresh,close};
}
