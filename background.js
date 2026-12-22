/* ==========================================
   CONFIG & STATE
   ========================================== */
const MAX_SLOTS = 3;

let restoring = false;
let restorePromise = null;
let syncPromise = null;
let hasLoggedInit = false;
let stateQueue = Promise.resolve();

const log = (label, message) => {
  const timestamp = new Date().toLocaleTimeString();
  console.log(
    `%c[${timestamp}] %c${label.toUpperCase()}: %c${message}`,
    "color: gray",
    "color: #F44336; font-weight: bold",
    "color: #4CAF50",
  );
};

/* ==========================================
   HELPERS
   ========================================== */

function getNodeType(node) {
  return node.type || (node.url ? "bookmark" : "folder");
}

function normalizeNode(node) {
  return {
    type: getNodeType(node),
    title: node.title || "",
    url: node.url || "",
    children: node.children ? node.children.map(normalizeNode) : [],
  };
}

function nodesMatch(cur, want) {
  return (
    getNodeType(cur) === getNodeType(want) &&
    (cur.title || "") === (want.title || "") &&
    (cur.url || "") === (want.url || "")
  );
}

function normalizeSlots(rawSlots) {
  if (!Array.isArray(rawSlots)) return [];
  return rawSlots
    .filter(
      (slot) => slot && slot.snapshot && typeof slot.savedAt === "number",
    )
    .slice(0, MAX_SLOTS)
    .map((slot) => ({
      name: typeof slot.name === "string" ? slot.name : "",
      savedAt: slot.savedAt,
      snapshot: slot.snapshot,
    }));
}

function findOldestSlotIndex(slots) {
  let oldestIdx = 0;
  for (let i = 1; i < slots.length; i++) {
    if (slots[i].savedAt < slots[oldestIdx].savedAt) {
      oldestIdx = i;
    }
  }
  return oldestIdx;
}

function formatStateResponse(data) {
  const locked = data.locked ?? false;
  const lockedAt = locked ? (data.lockedAt ?? null) : null;
  const slots = normalizeSlots(data.slots).map((slot) => ({
    name: slot.name,
    savedAt: slot.savedAt,
  }));
  return { locked, lockedAt, slots };
}

async function updateBadge(isLocked) {
  await browser.action.setBadgeText({ text: isLocked ? "🔒" : "" });
}

/* ==========================================
   SNAPSHOT & RESTORE LOGIC
   ========================================== */

async function buildSnapshot() {
  log("storage", "Capturing layout snapshot...");
  const tree = await browser.bookmarks.getTree();
  const roots = tree?.[0]?.children ?? [];

  const snapshot = {};
  for (const root of roots) {
    snapshot[root.id] = root.children ? root.children.map(normalizeNode) : [];
  }

  return snapshot;
}

async function applySnapshotToRoots(snapshot, checkLockWhileApplying = false) {
  for (const rootId of Object.keys(snapshot)) {
    if (checkLockWhileApplying) {
      const { locked } = await browser.storage.local.get("locked");
      if (!locked) {
        log("guard", "Protection disabled during restore. Aborting.");
        return false;
      }
    }

    try {
      const currentItems = await browser.bookmarks.getChildren(rootId);
      await diffAndFix(rootId, currentItems, snapshot[rootId]);
    } catch (err) {
      log("error", `Failed to restore root ${rootId}: ${err.message}`);
    }
  }
  return true;
}

async function restoreSnapshot() {
  if (restoring) return;

  restoring = true;
  restorePromise = (async () => {
    try {
      const data = await browser.storage.local.get(["locked", "snapshot"]);
      const isLocked = data.locked ?? false;
      const currentSnapshot = data.snapshot ?? {};

      if (!isLocked) return;

      log("guard", "Unauthorized change detected. Reverting...");
      const completed = await applySnapshotToRoots(currentSnapshot, true);
      if (completed) {
        log("guard", "Layout verified and restored.");
      }
    } finally {
      restoring = false;
      restorePromise = null;
    }
  })();

  return restorePromise;
}

async function diffAndFix(parentId, current, desired) {
  const live = [...current].sort((a, b) => a.index - b.index);
  const keptIds = new Set();

  for (const want of desired) {
    const match = live.find(
      (cur) => !keptIds.has(cur.id) && nodesMatch(cur, want),
    );
    if (match) keptIds.add(match.id);
  }

  for (let idx = live.length - 1; idx >= 0; idx--) {
    if (!keptIds.has(live[idx].id)) {
      await browser.bookmarks.removeTree(live[idx].id);
      live.splice(idx, 1);
    }
  }

  for (let i = 0; i < desired.length; i++) {
    const want = desired[i];
    let liveIdx = -1;

    for (let j = i; j < live.length; j++) {
      if (nodesMatch(live[j], want)) {
        liveIdx = j;
        break;
      }
    }

    let node;
    if (liveIdx === -1) {
      node = await createNode(parentId, want, i);
      live.splice(i, 0, node);
    } else {
      node = live[liveIdx];
      if (liveIdx !== i) {
        await browser.bookmarks.move(node.id, { index: i });
        live.splice(liveIdx, 1);
        live.splice(i, 0, node);
      }
    }

    if (getNodeType(want) === "folder") {
      const kids = await browser.bookmarks.getChildren(node.id);
      await diffAndFix(node.id, kids, want.children || []);
    }
  }
}

async function createNode(parentId, node, index) {
  const type = getNodeType(node);
  const data = { parentId };
  if (index !== undefined) data.index = index;

  if (type === "separator") {
    data.type = "separator";
    return browser.bookmarks.create(data);
  }

  data.title = node.title || "";
  if (type === "folder") {
    data.type = "folder";
    const folder = await browser.bookmarks.create(data);
    const children = node.children || [];
    for (let idx = 0; idx < children.length; idx++) {
      await createNode(folder.id, children[idx], idx);
    }
    return folder;
  }

  data.type = "bookmark";
  data.url = node.url || "";
  return browser.bookmarks.create(data);
}

/* ==========================================
   STATE & LIFECYCLE
   ========================================== */

function syncState() {
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    try {
      const data = await browser.storage.local.get(["locked"]);
      let isLocked = data.locked;

      if (isLocked === undefined) {
        log("init", "First run detected. Initializing to Unlocked.");
        isLocked = false;
        await browser.storage.local.set({ locked: false, lockedAt: null });
      }

      await updateBadge(isLocked);
      if (!hasLoggedInit) {
        hasLoggedInit = true;
        log("init", `Session started. Mode: ${isLocked ? "Locked" : "Unlocked"}`);
      }
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

function enqueueStateTask(task) {
  const next = stateQueue.then(async () => {
    if (syncPromise) await syncPromise;
    return task();
  });

  stateQueue = next.catch(() => {});
  return next;
}

function setLockState(shouldLock) {
  return enqueueStateTask(async () => {
    const locked = Boolean(shouldLock);
    if (locked) {
      if (restorePromise) await restorePromise;
      const snapshot = await buildSnapshot();
      const lockedAt = Date.now();
      await browser.storage.local.set({ locked: true, snapshot, lockedAt });
      log("storage", "Snapshot synchronized.");
    } else {
      await browser.storage.local.set({ locked: false, lockedAt: null });
    }

    await updateBadge(locked);
    log("event", `Protection ${locked ? "Enabled" : "Disabled"}`);

    const data = await browser.storage.local.get(["locked", "lockedAt", "slots"]);
    return formatStateResponse(data);
  });
}

function saveSlot(confirmReplace = false) {
  return enqueueStateTask(async () => {
    const data = await browser.storage.local.get(["locked", "lockedAt", "slots"]);
    const slots = normalizeSlots(data.slots);
    let targetIndex = slots.length;

    if (slots.length >= MAX_SLOTS) {
      const oldestIndex = findOldestSlotIndex(slots);
      if (!confirmReplace) {
        return {
          needsConfirm: true,
          oldestIndex,
          oldestName: slots[oldestIndex].name,
          oldestSavedAt: slots[oldestIndex].savedAt,
          ...formatStateResponse(data),
        };
      }
      targetIndex = oldestIndex;
    }

    if (restorePromise) await restorePromise;
    const snapshot = await buildSnapshot();
    const savedAt = Date.now();
    const newSlot = { name: "", savedAt, snapshot };

    if (targetIndex < slots.length) {
      slots[targetIndex] = newSlot;
    } else {
      slots.push(newSlot);
    }

    await browser.storage.local.set({ slots });
    log("storage", `Saved layout to slot ${targetIndex + 1}.`);

    return {
      needsConfirm: false,
      savedIndex: targetIndex,
      ...formatStateResponse({ ...data, slots }),
    };
  });
}

function renameSlot(index, name) {
  return enqueueStateTask(async () => {
    const data = await browser.storage.local.get(["locked", "lockedAt", "slots"]);
    const slots = normalizeSlots(data.slots);

    if (!Number.isInteger(index) || index < 0 || index >= slots.length) {
      throw new Error(`Invalid slot index: ${index}`);
    }

    slots[index].name =
      typeof name === "string" ? name.trim().slice(0, 60) : "";
    await browser.storage.local.set({ slots });
    log("storage", `Renamed slot ${index + 1}.`);

    return formatStateResponse({ ...data, slots });
  });
}

function applySlot(index) {
  return enqueueStateTask(async () => {
    const data = await browser.storage.local.get(["locked", "lockedAt", "slots"]);
    const slots = normalizeSlots(data.slots);
    const slot =
      Number.isInteger(index) && index >= 0 && index < slots.length
        ? slots[index]
        : null;

    if (!slot) {
      throw new Error(`Slot ${index + 1} is empty.`);
    }

    if (restorePromise) await restorePromise;

    restoring = true;
    try {
      log("guard", `Applying saved layout from slot ${index + 1}...`);
      await applySnapshotToRoots(slot.snapshot, false);

      if (data.locked) {
        const lockedAt = Date.now();
        await browser.storage.local.set({
          snapshot: slot.snapshot,
          lockedAt,
        });
        data.lockedAt = lockedAt;
      }

      log("guard", `Applied slot ${index + 1}.`);
    } finally {
      restoring = false;
    }

    return formatStateResponse(data);
  });
}

function deleteSlot(index) {
  return enqueueStateTask(async () => {
    const data = await browser.storage.local.get(["locked", "lockedAt", "slots"]);
    const slots = normalizeSlots(data.slots);

    if (!Number.isInteger(index) || index < 0 || index >= slots.length) {
      throw new Error(`Invalid slot index: ${index}`);
    }

    slots.splice(index, 1);
    await browser.storage.local.set({ slots });
    log("storage", `Deleted slot ${index + 1}.`);

    return formatStateResponse({ ...data, slots });
  });
}

/* ==========================================
   LISTENERS
   ========================================== */

browser.bookmarks.onCreated.addListener(restoreSnapshot);
browser.bookmarks.onMoved.addListener(restoreSnapshot);
browser.bookmarks.onChanged.addListener(restoreSnapshot);
browser.bookmarks.onRemoved.addListener(restoreSnapshot);

browser.runtime.onStartup.addListener(syncState);
browser.runtime.onInstalled.addListener(syncState);

browser.runtime.onMessage.addListener(async (msg) => {
  if (msg?.action === "updateLock") {
    return setLockState(msg.value);
  }

  if (msg?.action === "saveSlot") {
    return saveSlot(Boolean(msg.confirmReplace));
  }

  if (msg?.action === "renameSlot") {
    return renameSlot(msg.index, msg.name);
  }

  if (msg?.action === "applySlot") {
    return applySlot(msg.index);
  }

  if (msg?.action === "deleteSlot") {
    return deleteSlot(msg.index);
  }

  if (msg?.action === "getState") {
    return enqueueStateTask(async () => {
      const data = await browser.storage.local.get([
        "locked",
        "lockedAt",
        "slots",
      ]);
      return formatStateResponse(data);
    });
  }
});

/* ==========================================
   INITIALIZATION & STARTUP
   ========================================== */

syncState();
