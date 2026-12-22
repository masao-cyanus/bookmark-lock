const MAX_SLOTS = 3;

const lockToggle = document.getElementById("lockToggle");
const lockTime = document.getElementById("lockTime");
const saveBtn = document.getElementById("saveBtn");
const slotList = document.getElementById("slotList");
const warningBanner = document.getElementById("warningBanner");
const warningText = document.getElementById("warningText");
const cancelReplaceBtn = document.getElementById("cancelReplaceBtn");
const confirmReplaceBtn = document.getElementById("confirmReplaceBtn");

let busy = false;
const renameTimers = new Map();
const pendingRenames = new Map();

function formatTime(timestamp) {
  if (!timestamp) return "";
  return new Date(timestamp).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function setBusy(isBusy) {
  busy = isBusy;
  lockToggle.disabled = isBusy;
  saveBtn.disabled = isBusy;
  cancelReplaceBtn.disabled = isBusy;
  confirmReplaceBtn.disabled = isBusy;
  for (const el of slotList.querySelectorAll("button, input.slot-name")) {
    el.disabled = isBusy;
  }
}

function hideWarning() {
  warningBanner.classList.remove("visible");
  warningText.textContent = "";
}

function showWarning(oldestIndex, oldestName, oldestSavedAt) {
  const label = oldestName
    ? `Slot ${oldestIndex + 1} ("${oldestName}")`
    : `Slot ${oldestIndex + 1}`;
  warningText.textContent = `All 3 slots are occupied. Saving will replace the oldest layout (${label}, saved ${formatTime(oldestSavedAt)}).`;
  warningBanner.classList.add("visible");
}

function commitRename(index, name) {
  const timer = renameTimers.get(index);
  if (timer) {
    clearTimeout(timer);
    renameTimers.delete(index);
  }
  pendingRenames.delete(index);

  return browser.runtime
    .sendMessage({ action: "renameSlot", index, name })
    .catch((err) => {
      console.error("Failed to rename slot:", err);
    });
}

function scheduleRename(index, name) {
  pendingRenames.set(index, name);
  const prevTimer = renameTimers.get(index);
  if (prevTimer) clearTimeout(prevTimer);

  const timer = setTimeout(() => {
    renameTimers.delete(index);
    const latestName = pendingRenames.get(index);
    if (latestName !== undefined) {
      commitRename(index, latestName);
    }
  }, 250);

  renameTimers.set(index, timer);
}

async function flushPendingRenames() {
  const tasks = [];
  for (const [index, name] of [...pendingRenames.entries()]) {
    tasks.push(commitRename(index, name));
  }
  await Promise.all(tasks);
}

function cancelRename(index) {
  const timer = renameTimers.get(index);
  if (timer) {
    clearTimeout(timer);
    renameTimers.delete(index);
  }
  pendingRenames.delete(index);
}

function renderSlots(slots) {
  slotList.textContent = "";

  for (let index = 0; index < MAX_SLOTS; index++) {
    const slot = slots[index] ?? null;
    const row = document.createElement("div");
    row.className = "slot";

    const info = document.createElement("div");
    info.className = "slot-info";

    if (slot) {
      const nameRow = document.createElement("div");
      nameRow.className = "slot-name-row";

      const idxLabel = document.createElement("span");
      idxLabel.className = "slot-index";
      idxLabel.textContent = `#${index + 1}`;

      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.className = "slot-name";
      nameInput.maxLength = 60;
      nameInput.placeholder = `Slot ${index + 1}`;
      nameInput.value = slot.name || "";
      nameInput.disabled = busy;
      nameInput.setAttribute("aria-label", `Slot ${index + 1} name`);

      nameInput.addEventListener("input", () => {
        scheduleRename(index, nameInput.value);
      });
      nameInput.addEventListener("change", () => {
        const trimmed = nameInput.value.trim();
        nameInput.value = trimmed;
        commitRename(index, trimmed);
      });
      nameInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          nameInput.blur();
        }
      });

      nameRow.append(idxLabel, nameInput);

      const time = document.createElement("span");
      time.className = "slot-time";
      time.textContent = formatTime(slot.savedAt);

      info.append(nameRow, time);
      row.appendChild(info);

      const actions = document.createElement("div");
      actions.className = "slot-actions";

      const applyBtn = document.createElement("button");
      applyBtn.type = "button";
      applyBtn.textContent = "Apply";
      applyBtn.disabled = busy;
      applyBtn.addEventListener("click", () => handleApplySlot(index));

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "btn-danger";
      deleteBtn.textContent = "Delete";
      deleteBtn.disabled = busy;
      deleteBtn.addEventListener("click", () => handleDeleteSlot(index));

      actions.append(applyBtn, deleteBtn);
      row.appendChild(actions);
    } else {
      const title = document.createElement("span");
      title.className = "slot-title";
      title.textContent = `Slot ${index + 1}`;

      const time = document.createElement("span");
      time.className = "slot-time";
      time.textContent = "Empty";

      info.append(title, time);
      row.appendChild(info);
    }

    slotList.appendChild(row);
  }
}

function renderState(state) {
  const isLocked = state?.locked ?? false;
  lockToggle.checked = isLocked;

  if (isLocked) {
    lockTime.textContent = state?.lockedAt
      ? `Kept: ${formatTime(state.lockedAt)}`
      : "Kept: Active";
  } else {
    lockTime.textContent = "Unlocked";
  }

  const slots = Array.isArray(state?.slots) ? state.slots : [];
  renderSlots(slots);
}

async function initPopup() {
  setBusy(true);
  try {
    const state = await browser.runtime.sendMessage({ action: "getState" });
    renderState(state);
  } catch (err) {
    console.error("Failed to load lock state:", err);
    lockTime.textContent = "Failed to load state";
  } finally {
    setBusy(false);
  }
}

async function handleSaveSlot(confirmReplace = false) {
  setBusy(true);
  try {
    await flushPendingRenames();
    const res = await browser.runtime.sendMessage({
      action: "saveSlot",
      confirmReplace,
    });
    renderState(res);

    if (res?.needsConfirm) {
      showWarning(res.oldestIndex, res.oldestName, res.oldestSavedAt);
    } else {
      hideWarning();
    }
  } catch (err) {
    console.error("Failed to save slot:", err);
  } finally {
    setBusy(false);
  }
}

async function handleApplySlot(index) {
  hideWarning();
  setBusy(true);
  try {
    await flushPendingRenames();
    const state = await browser.runtime.sendMessage({
      action: "applySlot",
      index,
    });
    renderState(state);
  } catch (err) {
    console.error("Failed to apply slot:", err);
  } finally {
    setBusy(false);
  }
}

async function handleDeleteSlot(index) {
  hideWarning();
  setBusy(true);
  try {
    cancelRename(index);
    await flushPendingRenames();
    const state = await browser.runtime.sendMessage({
      action: "deleteSlot",
      index,
    });
    renderState(state);
  } catch (err) {
    console.error("Failed to delete slot:", err);
  } finally {
    setBusy(false);
  }
}

lockToggle.addEventListener("change", async () => {
  const targetState = lockToggle.checked;
  hideWarning();
  setBusy(true);

  try {
    await flushPendingRenames();
    const state = await browser.runtime.sendMessage({
      action: "updateLock",
      value: targetState,
    });
    renderState(state);
  } catch (err) {
    console.error("Failed to update lock state:", err);
    lockToggle.checked = !targetState;
  } finally {
    setBusy(false);
  }
});

saveBtn.addEventListener("click", () => handleSaveSlot(false));
cancelReplaceBtn.addEventListener("click", hideWarning);
confirmReplaceBtn.addEventListener("click", () => handleSaveSlot(true));

window.addEventListener("pagehide", () => {
  flushPendingRenames();
});

initPopup();
