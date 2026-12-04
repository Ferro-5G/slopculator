(() => {
  const canvas = document.querySelector("#redline");
  const loading = document.querySelector("#loading");
  const label = document.querySelector("#loading-label");
  const activeKey = "slopculator-redline.sheet.v1";
  const legacyKeys = {
    doc: "slopculator:v1",
    history: "slopculator:history:v1",
    left: "slopculator:left",
    current: "slopculator:current",
  };
  const maxStateBytes = 1024 * 1024;
  const maxInputBytes = 2048;
  const encoder = new TextEncoder();
  const utf8Bytes = s => encoder.encode(s).length;
  let opened = false;
  let ready = false;
  let failed = false;
  let unsaved = false;
  let dragging = false;

  // Messages to the app (src/app/main.rl, WEB_*). They go to its event queue once its C call has returned, and wake it
  // even in a hidden tab, where no animation frame runs.
  const SAVED = 9001, LOAD = 9002, EXPORTED = 9003, ACCESS = 9004, SCHEME = 9005;
  function send(code, text) {
    queueMicrotask(() => {
      if (failed) return;
      // On the heap: a sheet can be as large as the 1 MiB stack ccall would copy it to.
      const pointer = Module.stringToNewUTF8(text);
      Module._rl_web_a11y_action(0, code, pointer);
      Module._free(pointer);
      Module._rlWakeFrame?.();
    });
  }

  // Saving. One tab edits at a time: the one holding the Web Lock below, which the browser frees when that tab closes
  // or crashes. Only the holder writes, so a write can't race another. The other tabs show the stored sheet read-only.
  // Their "Edit here" asks the holder to save, stop editing and let go; the new holder then reads the sheet again
  // before it lets anyone edit. A browser without Web Locks gets an editable sheet that is never stored.
  const lockName = "slopculator-save";
  const locks = navigator.locks?.request ? navigator.locks : null;
  let channel = null;
  try { channel = new BroadcastChannel("slopculator-editor"); } catch {}
  let access = "";       // the last load's: "edit", "read" or "unsaved"
  let release = null;    // lets go of the lock while this tab holds it
  let waiting = null;    // cancels this tab's place in the queue for the lock
  let trying = null;     // a quick try for a free lock, while it runs
  let handingOver = false;
  let base = null;       // the stored bytes the app's sheet came from or last saved
  let attempted = null;  // bytes a failed save may have left in storage
  let archived = null;   // rejected bytes already copied to a backup key

  // The one reader of stored sheets, for startup, reload, handover and the check before a write. Throws when storage
  // can't be read, so a failed read never looks like an empty one.
  function readStored() {
    const raw = localStorage.getItem(activeKey);
    if (raw !== null) return {source: "active", raw};
    const values = Object.entries(legacyKeys).map(([name, key]) => [name, localStorage.getItem(key)]);
    if (values.every(([, value]) => value === null)) return {source: "empty", raw: "null"};
    return {source: "legacy", raw: JSON.stringify(Object.fromEntries(values.map(([name, value]) => [name, value ?? ""])))};
  }
  const same = (a, b) => a.source === b.source && a.raw === b.raw;

  function load(nextAccess) {
    access = nextAccess;
    attempted = null;
    try {
      base = readStored();
    } catch {
      base = null;
      access = "unsaved";
      release?.();
      send(LOAD, "unsaved:unreadable:null");
      return;
    }
    const fits = utf8Bytes(base.raw) <= maxStateBytes && !base.raw.includes("\0");
    send(LOAD, `${access}:${base.source}:${fits ? base.raw : "__rejected__"}`);
  }

  // Resolves to whether this tab now holds the lock, which it keeps until release() or the tab goes away.
  function acquire(options) {
    return new Promise((resolve, reject) => {
      locks.request(lockName, options, lock => {
        if (!lock || failed) return resolve(false);
        return new Promise(done => {
          release = () => {
            release = null;
            done();
          };
          channel?.postMessage({type: "holding"});
          resolve(true);
        });
      }).catch(reject);
    });
  }

  async function openSheet() {
    if (failed) return;
    if (release) return load("edit");
    let holds = false;
    try {
      if (!locks) return load("unsaved");
      holds = await acquire({ifAvailable: true});
    } catch {
      if (failed) return;
      return load("unsaved");
    }
    if (failed) return;
    load(holds ? "edit" : "read");
  }

  async function editHere() {
    if (failed) return;
    await trying;
    if (failed) return;
    if (release || !locks) return openSheet();
    if (waiting) return;
    waiting = new AbortController();
    try {
      const turn = acquire({signal: waiting.signal});
      channel?.postMessage({type: "request"});
      if (await turn && !failed) load("edit");
    } catch {
      // The holder kept the lock; its message has already told the app why.
    }
    waiting = null;
  }

  if (channel) channel.onmessage = ({data}) => {
    if (data.type === "request" && release && !handingOver) {
      handingOver = true;
      send(ACCESS, "release");
    } else if (data.type === "holding" && waiting) {
      // Another tab was first in the queue. Ask it in turn.
      channel.postMessage({type: "request"});
    } else if (data.type === "kept" && waiting) {
      waiting.abort();
      load("read");
      send(ACCESS, `kept:${data.reason}`);
    }
  };

  // The app has stopped editing and has saved everything, or it couldn't save and keeps the sheet.
  function finishHandover(result) {
    handingOver = false;
    if (result === "ok") {
      release?.();
      load("read");
    } else {
      channel?.postMessage({type: "kept", reason: result});
    }
  }

  // Write the app's sheet over the bytes it came from, and nothing else. `replacing` is a sheet the app rejected and
  // the user chose to replace: those exact bytes are copied to a backup key first.
  function save(body, replacing) {
    const cut = body.indexOf(":");
    const id = body.slice(0, cut);
    const payload = body.slice(cut + 1);
    if (!release) return send(SAVED, `err:${id}:another tab is editing`);
    let wrote = false;
    try {
      const now = readStored();
      if (attempted !== null && now.source === "active" && now.raw === attempted) {
        // The last save did land; only reading it back failed.
        base = now;
        replacing = false;
      }
      if (!same(now, base)) return send(SAVED, `changed:${id}:`);
      if (replacing && archived !== base.raw) {
        let key = `${activeKey}.rejected-${Date.now()}`;
        while (localStorage.getItem(key) !== null) key += "x";
        localStorage.setItem(key, base.raw);
        if (localStorage.getItem(key) !== base.raw) throw Error("The backup did not read back");
        archived = base.raw;
      }
      attempted = payload;
      localStorage.setItem(activeKey, payload);
      wrote = true;
      if (localStorage.getItem(activeKey) !== payload) throw Error("The sheet did not read back");
    } catch (error) {
      const why = error?.name === "QuotaExceededError" ? "browser storage is full" : "browser storage failed";
      return send(SAVED, `${wrote ? "uncertain" : "err"}:${id}:${why}`);
    }
    base = {source: "active", raw: payload};
    attempted = null;
    send(SAVED, `ok:${id}:`);
  }

  window.addEventListener("storage", event => {
    if (!opened || (event.key !== null && event.key !== activeKey && !Object.values(legacyKeys).includes(event.key))) return;
    let moved = false;
    try {
      const now = readStored();
      moved = base !== null && !same(now, base) && now.raw !== attempted;
    } catch {}
    if (!moved) return;
    if (access === "read" && !waiting) load("read");
    // Only something that ignores the lock, such as an older version of this page, can write while this tab holds it.
    else if (release) send(ACCESS, "changed");
  });

  // Coming back to a read-only tab after the editing one closed makes it editable without a click.
  async function takeFreeLock() {
    if (failed || document.hidden || access !== "read" || waiting || trying || release) return;
    trying = acquire({ifAvailable: true}).catch(() => false);
    if (await trying && !failed) load("edit");
    trying = null;
  }
  document.addEventListener("visibilitychange", takeFreeLock);
  window.addEventListener("focus", takeFreeLock);

  // A hidden tab draws no frames, so wake the app to let it retry a save that failed.
  setInterval(() => {
    if (unsaved && document.hidden && !failed) Module._rlWakeFrame?.();
  }, 1000);

  // A page restored from the back/forward cache may have lost its lock while it was away.
  window.addEventListener("pageshow", event => {
    if (event.persisted) location.reload();
  });
  window.addEventListener("beforeunload", event => {
    if (unsaved && !failed) event.preventDefault();
  });

  // Copy to the clipboard, or ask for a download when the clipboard isn't available.
  function exportText(text) {
    const download = () => {
      try {
        const url = URL.createObjectURL(new Blob([text], {type: "application/json"}));
        const link = document.createElement("a");
        link.href = url;
        link.download = `slopculator-${Date.now()}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        send(EXPORTED, "download");
      } catch {
        send(EXPORTED, "failed");
      }
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => send(EXPORTED, "copied"), download);
    else download();
  }

  // Save the graph, which arrives as an SVG, as a PNG at twice its size.
  async function savePicture(svg) {
    try {
      const image = new Image();
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth * 2;
      canvas.height = image.naturalHeight * 2;
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      const link = document.createElement("a");
      link.href = canvas.toDataURL("image/png");
      link.download = "slopculator-graph.png";
      link.click();
      send(EXPORTED, "download");
    } catch {
      send(EXPORTED, "failed");
    }
  }

  const dark = matchMedia("(prefers-color-scheme: dark)");
  const sendScheme = () => send(SCHEME, dark.matches ? "dark" : "light");
  dark.addEventListener("change", () => {
    if (opened) sendScheme();
  });

  // What the app prints: a command, or a line for the console.
  const commands = {
    open() {
      opened = true;
      sendScheme();
      openSheet();
    },
    ready() {
      if (failed) return;
      ready = true;
      document.title = "Slopculator Redline · Pre-Alpha";
      loading.classList.add("ready");
    },
    edit: editHere,
    reload: openSheet,
    release: finishHandover,
    save: body => save(body, false),
    replace: body => save(body, true),
    export: text => text ? exportText(text) : send(EXPORTED, "failed"),
    exportrejected: () => base?.raw ? exportText(base.raw) : send(EXPORTED, "failed"),
    picture: savePicture,
    unsaved: value => { unsaved = value === "1"; },
    scheme: value => { document.documentElement.dataset.scheme = value; },
    // The app's page color, for the strip around the canvas and the browser's bar.
    ground(value) {
      if (!/^#[0-9a-f]{6}$/.test(value)) return;
      document.documentElement.style.setProperty("--ground", value);
      document.querySelector('meta[name="theme-color"]').content = value;
    },
  };

  // Replace the loading badge, or cover a stopped canvas, with a plain message.
  function fail(message) {
    if (failed) return;
    failed = true;
    ready = false;
    waiting?.abort();
    release?.();
    label.textContent = message;
    loading.classList.remove("ready");
    loading.classList.add("failed");
  }
  function crash() {
    fail(ready
      ? "Slopculator Redline stopped. Reload the page to continue."
      : "Slopculator Redline could not load. Reload the page to try again.");
  }

  // Redline draws canvas text in "system-ui" and "monospace". Here those are the original app's typefaces, and the
  // weight 501 asks for its math face. The system's fonts stay behind them for the glyphs they lack.
  const text = document.createElement("canvas").getContext("2d", {willReadFrequently: true});
  const fontOf = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, "font");
  const FACES = {
    math: '"STIX Two Text", "Times New Roman", "Schibsted Grotesk", serif',
    mono: 'Superscripts, "Geist Mono", ui-monospace, Consolas, monospace',
    sans: 'Superscripts, "Schibsted Grotesk", system-ui, sans-serif',
  };
  Object.defineProperty(text, "font", {
    get: () => fontOf.get.call(text),
    set(value) {
      const [, style, weight, size, face] = /^(italic )?(\d+) ([\d.e+-]+px) (.+)$/.exec(value);
      const math = weight === "501";
      const family = FACES[math ? "math" : face === "monospace" ? "mono" : "sans"];
      fontOf.set.call(text, `${style ?? ""}${math ? 500 : weight} ${size} ${family}`);
      // The original sets its answers a little tighter than the face does.
      text.letterSpacing = !math && face === "monospace" && weight === "500" ? `${parseFloat(size) * -0.02}px` : "0px";
    },
  });
  // Text is measured once and cached, so the app waits for the faces. One that does not load falls back to the next.
  function loadFonts(module) {
    module.addRunDependency("fonts");
    Promise.allSettled([...document.fonts].map(face => face.load())).then(() => module.removeRunDependency("fonts"));
  }

  globalThis.Module = {
    rlTextContext: text,
    preRun: [module => { module.ENV.SLOPCULATOR_WEB = "1"; }, loadFonts],
    print(line) {
      const [, name, body] = /^slopculator:([a-z]+):?([^]*)$/.exec(line) ?? [];
      if (Object.hasOwn(commands, name ?? "")) commands[name](body);
      else console.log(line);
    },
    printErr(line) {
      if (!ready && line.startsWith("Could not open")) {
        fail("Slopculator Redline needs WebGL 2, which this browser did not provide.");
      }
      console.error(line);
    },
    onAbort: crash,
  };
  document.querySelector('script[src="app.js"]').addEventListener("error", crash);
  window.addEventListener("error", crash);
  window.addEventListener("unhandledrejection", crash);
  canvas.addEventListener("webglcontextlost", crash);

  canvas.addEventListener("pointerdown", event => {
    canvas.focus({preventScroll: true});
    if (event.pointerType === "mouse" && event.button === 0) dragging = true;
  });
  window.addEventListener("pointerup", event => {
    if (event.button === 0) dragging = false;
  });
  window.addEventListener("pointercancel", () => { dragging = false; });
  window.addEventListener("blur", () => { dragging = false; });
  document.addEventListener("selectstart", event => {
    if (dragging) event.preventDefault();
  });

  // Forward clipboard paste into the Redline runtime using the unified 2,048-byte limit.
  window.addEventListener("paste", event => {
    if (!ready) return;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;
    event.preventDefault();
    const cleaned = text.replace(/\r\n?/g, " ").replace(/\n/g, " ");
    const toSend = utf8Bytes(cleaned) > maxInputBytes ? cleaned.slice(0, maxInputBytes + 16) : cleaned;
    try {
      Module.ccall("rl_web_ime_commit", null, ["string"], [toSend]);
    } catch {
      // Runtime not ready or shutting down.
    }
  });
})();
