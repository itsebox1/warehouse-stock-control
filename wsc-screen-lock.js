import {installPersonalUnlock} from './wsc-personal-unlock.js?v=2.0.30';
import { authenticateWscAccount, verifyWscDay } from "./wsc-authenticator.js?v=2.0.11";

const idleLimit = 10 * 60 * 1000;
const ukDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit"
});

function todayInLondon() {
  return ukDate.format(Date.now()).split("/").reverse().join("-");
}

function createIdleDialog(onWake) {
  const dialog=document.createElement('dialog');dialog.id='wscIdleDialog';
  dialog.style.cssText='position:fixed;inset:0;width:100vw;max-width:none;height:100dvh;max-height:none;margin:0;padding:0;border:0;background:white;';
  dialog.addEventListener('cancel',e=>e.preventDefault());
  const splash=document.createElement('button');splash.type='button';
  splash.style.cssText='width:100%;height:100%;margin:0;border:0;border-radius:0;background:white;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#244b72;';
  const style=document.createElement('style');
  style.textContent=`
    #wscIdleDialog .wsc-idle-saver{position:relative;overflow:hidden;background:#071421!important;color:#b9cbdc!important;}
    #wscIdleDialog .wsc-idle-brand{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;max-width:76vw;pointer-events:none;animation:wscIdleDrift 47s ease-in-out infinite alternate;}
    #wscIdleDialog .wsc-idle-brand img{width:min(68vw,500px);height:auto;opacity:.72;}
    #wscIdleDialog .wsc-idle-spot{position:absolute;border-radius:50%;pointer-events:none;background:radial-gradient(circle,rgba(58,133,170,.24),rgba(30,80,125,.08) 55%,transparent 72%);animation:wscIdleGlow 19s ease-in-out infinite;opacity:0;}
    @keyframes wscIdleGlow{0%,100%{opacity:0;transform:translate(-5vw,3vh) scale(.75)}50%{opacity:1;transform:translate(5vw,-4vh) scale(1.2)}}
    @keyframes wscIdleDrift{0%{transform:translate(-8vw,-12vh)}35%{transform:translate(7vw,-4vh)}70%{transform:translate(-4vw,11vh)}100%{transform:translate(8vw,7vh)}}
    @media(prefers-reduced-motion:reduce){#wscIdleDialog .wsc-idle-spot{animation:none;opacity:.12}#wscIdleDialog .wsc-idle-brand{animation:none;opacity:.65}}
  `;
  dialog.setAttribute('aria-label', 'Warehouse Stock Control locked');
  dialog.append(style);splash.className='wsc-idle-saver';
  for(let i=0;i<7;i++){
    const spot=document.createElement('span');spot.className='wsc-idle-spot';spot.setAttribute('aria-hidden','true');
    spot.style.cssText='left:'+((i*31+7)%88)+'%;top:'+((i*23+9)%85)+'%;width:'+ (16+i%3*7)+'vmax;height:'+(16+i%3*7)+'vmax;animation-delay:-'+(i*4)+'s;animation-duration:'+(19+i*3)+'s;';splash.append(spot);
  }
  const brand=document.createElement('span');brand.className='wsc-idle-brand';
  const logo=document.createElement('img');logo.src='its-europe-splash.png';logo.alt='ITS Europe';
  const text=document.createElement('span');text.textContent='Tap or click to unlock';text.style.marginTop='24px';brand.append(logo,text);splash.append(brand);dialog.append(splash);
  splash.addEventListener("click", () => onWake(dialog), {once:true});
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function installWscScreenLock(auth, app) {
  const byId = id => document.getElementById(id);
  const screen = byId("pinLockScreen");
  const screenHome = screen.parentNode;
  const screenNext = screen.nextSibling;
  const pin = byId("pinInput");
  const confirmation = byId("pinConfirm");
  const action = byId("pinUnlockButton");
  const forgot = byId("forgotPinButton");
  const switchUser = byId("changeUserButton");
  const login = byId("loginButton");
  const message = byId("pinMessage");
  const setup = byId("dailySetup");

  // An old device-wide PIN must never be used to create a staff member's PIN.
  localStorage.removeItem("wscDevicePin");
  sessionStorage.removeItem("wscPinUnlockedAt");

  let uid = null;
  let generation = 0;
  let unlocked = false;
  let lastActivity = 0;
  let verifiedDay = "";
  let dialog = null;
  let activeRequest = false;
  let signingIn = false;
  let switching = false;
  let view = "retry";
  let account = null;
  let freshUntil = 0;
  let lastActiveHome = false;
  let checkedOn = "";

  const belongsTo = user => !!user && user.uid === uid && auth.currentUser?.uid === uid && !switching;
  function hasAccess() {
    return unlocked && belongsTo(auth.currentUser) && !dialog &&
      Date.now() - lastActivity >= 0 && Date.now() - lastActivity < idleLimit &&
      verifiedDay === todayInLondon();
  }
  window.wscHasUnlockedSession = hasAccess;
  window.getCurrentStaffEmail = () => hasAccess() ? auth.currentUser.email : null;
  window.getCurrentStaffToken = async () => {
    if (!hasAccess()) throw new Error("Please unlock WSC first.");
    const user = auth.currentUser;
    const idToken = await user.getIdToken();
    if (!belongsTo(user) || !hasAccess()) throw new Error("Please unlock WSC first.");
    return idToken;
  };

  const deviceUnlock = installPersonalUnlock({
    auth, hasAccess, run, apply, belongsTo,
    pinStage: () => view === 'pin' && !unlocked,
    generation: () => generation
  });

  function paint(next, description = "") {
    view = next;
    const editing = next === "setPin" || next === "resetPin";
    const needsPin = editing || next === "pin";
    const captions = {
      daily: "Verify your account to start today’s WSC session.",
      setPin: "Choose your personal four-digit PIN.",
      resetPin: "Choose a new four-digit PIN.",
      pin: "Enter your four-digit PIN to unlock WSC.",
      retry: "Connect to WSC to check your sign-in."
    };
    const actions = {daily:"Verify account", setPin:"Save PIN", resetPin:"Save new PIN", pin:"Unlock", retry:"Try again"};
    byId("pinAccount").textContent = auth.currentUser?.email || "";
    byId("pinLockText").textContent = captions[next];
    action.textContent = actions[next];
    pin.style.display = needsPin ? "block" : "none";
    pin.value = confirmation.value = "";
    confirmation.hidden = byId("pinConfirmLabel").hidden = !editing;
    confirmation.style.display = editing ? "block" : "none";
    forgot.hidden = next !== "pin";
    setup.hidden = !account?.admin || account.enabled !== false || account.requiresMfa;
    byId("dailySetupNote").hidden = setup.hidden;
    message.textContent = description;
    deviceUnlock.refresh();
  }

  function setBusy(busy) {
    activeRequest = busy;
    byId("deviceUnlock").disabled = busy;
    action.disabled = pin.disabled = confirmation.disabled = forgot.disabled = setup.disabled = busy;
    switchUser.disabled = switching;
  }

  async function run(task) {
    const user = auth.currentUser;
    if (activeRequest || !belongsTo(user)) return;
    const version = generation;
    setBusy(true);
    message.textContent = "Checking…";
    try {
      await task(user);
    } catch (error) {
      if (version === generation && belongsTo(user)) {
        message.textContent = error.name === "AbortError" ? "Verification cancelled." :
          (error.message || "WSC could not confirm your sign-in. Try again.");
      }
    } finally {
      if (version === generation && belongsTo(user)) {
        setBusy(false);
        if (!unlocked && pin.style.display !== "none" && !document.hidden) pin.focus();
      }
    }
  }

  async function request(user, operation, enteredPin) {
    const version = generation;
    const idToken = await user.getIdToken(operation === "acceptSignIn");
    if (version !== generation || !belongsTo(user)) throw new Error("The signed-in account changed.");
    const response = await fetch(window.WSC_ADMIN_URL, {
      method: "POST", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({action:"wscScreenLock", operation, idToken, ...(enteredPin === undefined ? {} : {pin:enteredPin})}),
      signal: AbortSignal.timeout(30000)
    });
    const result = await response.json().catch(() => null);
    if (version !== generation || !belongsTo(user)) throw new Error("The signed-in account changed.");
    if (!response.ok || result?.success !== true) {
      throw new Error(result?.error || "WSC could not check your sign-in. Check your connection and try again.");
    }
    const state = result.screenLock;
    if (!state || !["daily","setPin","pin","unlocked"].includes(state.state) ||
        typeof state.requiresMfa !== "boolean" || typeof state.admin !== "boolean" ||
        typeof state.enabled !== "boolean" || !/^\d{4}-\d{2}-\d{2}$/.test(state.day) ||
        (operation === "status" && state.state === "unlocked")) {
      throw new Error("WSC sign-in service is unavailable. Please try again.");
    }
    return state;
  }

  function finish(user, state) {
    if (!belongsTo(user) || state.state !== "unlocked") return;
    if (todayInLondon() !== state.day) {
      paint("retry");
      throw new Error("Check the device date and time, then try again.");
    }
    verifiedDay = state.day;
    lastActivity = Date.now();
    account = state;
    freshUntil = 0;
    pin.value = confirmation.value = "";
    screen.style.display = "none";
    if (dialog) {
      screenHome.insertBefore(screen, screenNext);
      dialog.close();
      dialog.remove();
      dialog = null;
      unlocked = true;
      if (lastActiveHome) app.refreshHome();
    } else {
      unlocked = true;
      app.openHome();
    }
  }

  function apply(user, state) {
    if (!belongsTo(user)) return;
    account = state;
    if (state.state === "unlocked") finish(user, state);
    else paint(state.state);
  }

  async function verify(user, forSetup = false) {
    await verifyWscDay(auth, user, {admin:forSetup || account?.requiresMfa === true});
    if (!belongsTo(user)) throw new Error("The signed-in account changed.");
    freshUntil = Date.now() + 4 * 60 * 1000;
  }

  async function checkStatus(user, {signedIn = false, prompt = false} = {}) {
    const state = await request(user, "status");
    checkedOn = todayInLondon();
    apply(user, state);
    if (signedIn && state.state !== "daily") {
      freshUntil = Date.now() + 4 * 60 * 1000;
      apply(user, await request(user, "acceptSignIn"));
    } else if (prompt && view === "daily" && !document.hidden) {
      await verify(user);
      apply(user, await request(user, "acceptSignIn"));
    }
  }

  async function submit(user) {
    if (view === "retry") return checkStatus(user, {prompt:true});
    if (view === "daily") {
      await verify(user);
      return apply(user, await request(user, "acceptSignIn"));
    }
    const entered = pin.value;
    const repeat = confirmation.value;
    pin.value = confirmation.value = "";
    if (!/^\d{4}$/.test(entered)) throw new Error("Enter exactly four digits.");
    if (view === "pin") return apply(user, await request(user, "verifyPin", entered));
    if (view !== "setPin" && view !== "resetPin") throw new Error("Please check your sign-in again.");
    if (entered !== repeat) throw new Error("The PINs differ. Please enter them again.");
    if (Date.now() >= freshUntil) await verify(user);
    apply(user, await request(user, view, entered));
  }

  action.addEventListener("click", () => void run(submit));
  for (const field of [pin, confirmation]) {
    field.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      if (field === pin && !confirmation.hidden && !confirmation.value) confirmation.focus();
      else void run(submit);
    });
  }
  forgot.addEventListener("click", () => void run(async user => {
    await verify(user);
    paint("resetPin");
  }));
  setup.addEventListener("click", () => void run(async user => {
    await verify(user, true);
    apply(user, await request(user, "acceptSignIn"));
  }));

  function discardStaff() {
    deviceUnlock.close();
    // These selections belonged to the previous user. Saved stock records stay on the server.
    for (const key of ["activeStockTake","activeStockTakePeriod","activeStockCount","activeTradeShow"]) {
      localStorage.removeItem(key);
    }
    app.clearStaff();
  }
  switchUser.addEventListener("click", async () => {
    if (switching) return;
    switching = true;
    generation++;
    freshUntil = 0;
    unlocked = false;
    setBusy(true);
    try {
      await app.signOut();
      discardStaff();
      window.location.reload();
    } catch (error) {
      switching = false;
      setBusy(false);
      paint("retry", "Unable to change user. Please try again.");
    }
  });

  function showSignedIn(user) {
    byId("loginScreen").style.display = "none";
    byId("welcomeUser").textContent = "Signed in as " + user.email;
    byId("welcomeScreen").style.display = "none";
    screen.style.display = "block";
    app.hideSplash();
    paint("retry");
  }
  app.observeAccount(user => {
    if (switching) return;
    if (uid && uid !== user?.uid) {
      // Firebase propagates account changes across tabs. Drop the previous user's entire UI.
      unlocked = false;
      generation++;
      switching = true;
      screen.style.display = "block";
      if (!dialog) {
        const cover = document.createElement("dialog");
        cover.textContent = "Changing account…";
        document.body.append(cover);
        cover.showModal();
      }
      discardStaff();
      window.location.reload();
      return;
    }
    if (!user) {
      uid = null;
      account = null;
      byId("welcomeUser").textContent = "Not signed in";
      screen.style.display = "none";
      byId("welcomeScreen").style.display = "none";
      byId("loginScreen").style.display = "block";
      app.hideSplash();
      return;
    }
    if (uid === user.uid) return;
    uid = user.uid;
    showSignedIn(user);
    if (!signingIn) void run(current => checkStatus(current, {prompt:true}));
  });

  async function signIn() {
    if (signingIn || switching || auth.currentUser) return;
    signingIn = true;
    login.disabled = true;
    const passwordField = byId("loginPassword");
    const password = passwordField.value;
    passwordField.value = "";
    const email = byId("loginEmail").value.trim();
    const note = byId("loginMessage");
    note.textContent = "Signing in…";
    const version = generation;
    try {
      const {user} = await authenticateWscAccount(auth, email, password);
      if (version !== generation || switching || auth.currentUser?.uid !== user.uid) return;
      if (!uid) { uid = user.uid; showSignedIn(user); }
      if (!belongsTo(user)) return;
      note.textContent = "";
      await run(current => checkStatus(current, {signedIn:true, prompt:true}));
    } catch (error) {
      note.textContent = error.name === "AbortError" ? "Sign-in cancelled." : "Sign-in failed. " + error.message;
    } finally {
      signingIn = false;
      login.disabled = false;
    }
  }
  login.addEventListener("click", signIn);
  byId("loginPassword").addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void signIn(); }
  });

  function wakeDialog(container) {
    const saver = container?.querySelector(".wsc-idle-saver");
    if (!saver) return;
    saver.remove();
    container.append(screen);
    screen.style.display = "block";
    paint("retry");
    void run(user => checkStatus(user, {prompt:true}));
  }

  function lock() {
    if (!unlocked || dialog || switching) return;
    unlocked = false;
    freshUntil = 0;
    account = null;
    const welcome = byId("welcomeScreen");
    lastActiveHome = welcome.style.display !== "none" && !byId("wscHomeNavigation").hidden &&
      !document.querySelector("dialog[open]") && !document.querySelector("input:focus,textarea:focus,select:focus");
    deviceUnlock.close();
    app.onLock();
    dialog = createIdleDialog(wakeDialog);
  }

  function checkActivity(event, record = false) {
    if (!unlocked) {
      if (!document.hidden && !activeRequest && !switching && checkedOn && checkedOn !== todayInLondon()) {
        const saver = dialog?.querySelector(".wsc-idle-saver");
        if (saver) wakeDialog(dialog);
        else if (account) {
          checkedOn = todayInLondon();
          freshUntil = 0;
          paint("retry");
          void run(user => checkStatus(user, {prompt:true}));
        }
      }
      return false;
    }
    if (!hasAccess()) {
      if (event?.cancelable) event.preventDefault();
      event?.stopImmediatePropagation();
      lock();
      if (!document.hidden && verifiedDay !== todayInLondon()) wakeDialog(dialog);
      return false;
    }
    if (record) lastActivity = Date.now();
    return true;
  }
  for (const type of ["pointerdown","keydown","wheel","touchstart","input","click"]) {
    document.addEventListener(type, event => checkActivity(event, true), {capture:true, passive:false});
  }
  window.wscBatchIdleActivity = () => checkActivity(null, true);
  setInterval(() => checkActivity(), 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkActivity(); });
  for (const type of ["pageshow","focus"]) window.addEventListener(type, () => checkActivity());
}
