"use strict";

const PREF = "extensions.zotero.itemListWordWrap.settings";
const MENU_ID = "zotero-item-list-word-wrap";
const WRAP_CLASS = "zotero-item-list-wrap-text";
const ACTIVE_CLASS = "zotero-item-list-wrap-active";
const REMARK_CELL_CLASS = "zotero-item-list-wrap-remark";
const LINES_PROPERTY = "--zotero-item-list-wrap-lines";
const MIN_LINES = 1;
const MAX_LINES = 20;
const DEFAULT_LINES = 3;

const windows = new Map();
let settings;

function readSettings() {
  try {
    const value = JSON.parse(Services.prefs.getStringPref(PREF, "{}"));
    return {
      all: value.all === true,
      columns: new Set(Array.isArray(value.columns)
        ? value.columns.filter(key => typeof key === "string")
        : ["title"]),
      lines: validLineCount(value.lines) ? value.lines : DEFAULT_LINES
    };
  }
  catch (error) {
    Zotero.logError(error);
    return { all: false, columns: new Set(["title"]), lines: DEFAULT_LINES };
  }
}

function validLineCount(number) {
  return Number.isInteger(number) && number >= MIN_LINES && number <= MAX_LINES;
}

function saveSettings(changes) {
  const next = { ...settings, ...changes };
  Services.prefs.setStringPref(PREF, JSON.stringify({
    ...next,
    columns: [...next.columns]
  }));
  settings = next;

  for (const state of windows.values()) {
    state.refresh?.();
  }
}

function isTextColumn(column) {
  return column.dataKey !== "hasAttachment" && column.type !== "button";
}

function wrapCell(cell) {
  const remark = cell.querySelector(":scope > .remark-span, :scope > .cell-text > .remark-span");
  let text = remark || cell.querySelector(`:scope > .${WRAP_CLASS}, :scope > .cell-text`);
  if (!text) {
    // Plain text and simple inline formatting can share one wrapping box.
    // Leave interactive or icon-rendered cells to their original renderer.
    if (cell.querySelector(":scope > :not(b, strong, i, em, sub, sup, span, wbr, br)")
      || cell.querySelector("img, svg, button, input, a, [role], [tabindex], [is], .icon")) {
      return;
    }
    if (!cell.textContent.trim()) return;

    text = cell.ownerDocument.createElement("span");
    text.append(...cell.childNodes);
    cell.append(text);
  }
  if (!text.textContent.trim()) return;

  text.classList.add(WRAP_CLASS);
  if (remark) cell.classList.add(REMARK_CELL_CLASS);
  if (!cell.hasAttribute("title") && !text.hasAttribute("title")) {
    text.title = text.textContent.trim();
  }
  return text;
}

function patchMethod(object, name, wrap) {
  const original = object[name];
  const hadOwnMethod = Object.hasOwn(object, name);
  const replacement = wrap(original);
  object[name] = replacement;
  return () => {
    if (object[name] !== replacement) return;
    if (hadOwnMethod) object[name] = original;
    else delete object[name];
  };
}

function installAdaptiveHeights(win, view, table) {
  const list = table._jsWindow;
  const body = list.targetElement;
  const header = body.parentElement.querySelector(".virtualized-table-header");
  const observer = new win.ResizeObserver(schedule);
  // Measure the final rendered cells, including changes made by other add-ons.
  const cellObserver = new win.MutationObserver(schedule);
  let observed = new Set([body]);
  let measured = new Map();
  let rowMap = view._rowMap;
  let appliedHeights = list.customRowHeights;
  let layoutKey;
  let frame = null;

  observer.observe(body);

  function schedule() {
    if (frame === null && body.classList.contains(ACTIVE_CLASS)) {
      frame = win.requestAnimationFrame(measureRows);
    }
  }

  function measureRows() {
    frame = null;
    if (!body.clientWidth || !body.clientHeight) return;

    const headerCells = [...header.querySelectorAll(".cell")];
    const nextObserved = new Set([body, ...headerCells]);
    const nextLayoutKey = JSON.stringify([
      body.clientWidth, list.itemHeight,
      ...headerCells.map(cell => [cell.className, cell.getBoundingClientRect().width])
    ]);
    let heightsChanged = false;
    if (layoutKey !== nextLayoutKey) {
      measured.clear();
      layoutKey = nextLayoutKey;
      heightsChanged = true;
    }
    if (rowMap !== view._rowMap) {
      // Indexes change when the list is sorted, filtered or expanded.
      rowMap = view._rowMap;
      const remapped = new Map();
      for (const entry of measured.values()) {
        const index = rowMap[entry.row.id];
        if (index !== undefined && view.getRow(index) === entry.row) {
          remapped.set(index, entry);
        }
      }
      measured = remapped;
      heightsChanged = true;
    }

    const columnKeys = new Set(table._getVisibleColumns()
      .filter(column => isTextColumn(column) && (settings.all || settings.columns.has(column.dataKey)))
      .map(column => column.dataKey));
    const visibleRows = [];
    for (const [index, rowNode] of list._renderedRows) {
      const row = view.getRow(index);
      if (!row) continue;
      const cells = [...rowNode.children].filter(cell =>
        cell.classList.contains("cell") && [...cell.classList].some(key => columnKeys.has(key)));
      const texts = cells.map(wrapCell).filter(Boolean);
      visibleRows.push({ index, row, cells, texts });
    }

    for (const { index, row, cells, texts } of visibleRows) {
      let extra = 0;
      for (const text of texts) {
        nextObserved.add(text);
        // Read the clamped text box inside the cell. The cell itself can be
        // clipped to the current row height until the new height is applied.
        const textHeight = text.getBoundingClientRect().height;
        const lineHeight = Number.parseFloat(win.getComputedStyle(text).lineHeight);
        if (textHeight >= lineHeight * 1.5) {
          extra = Math.max(extra, Math.ceil(textHeight - lineHeight - 0.02));
        }
      }
      // Keep the row stable while Style swaps its remark label for an editor.
      const previous = measured.get(index);
      if (previous?.row === row && cells.some(cell =>
        cell.classList.contains(REMARK_CELL_CLASS)
        && cell.querySelector(".remark-text")?.getClientRects().length)) {
        extra = Math.max(extra, previous.height - list.itemHeight);
      }
      if (extra > 0) {
        const height = list.itemHeight + extra;
        if (previous?.height !== height || previous.row !== row) {
          measured.set(index, { row, height });
          heightsChanged = true;
        }
      }
      else if (measured.delete(index)) {
        heightsChanged = true;
      }
    }

    for (const node of observed) {
      if (!nextObserved.has(node)) observer.unobserve(node);
    }
    for (const node of nextObserved) {
      if (!observed.has(node)) observer.observe(node);
    }
    observed = nextObserved;

    if (!heightsChanged && list.customRowHeights === appliedHeights) return;

    const heights = new Map(table.props.customRowHeights ?? []);
    for (const [index, { height }] of measured) {
      heights.set(index, Math.max(heights.get(index) ?? 0, height));
    }
    applyHeights([...heights].sort(([a], [b]) => a - b));
  }

  function applyHeights(heights) {
    const current = list.customRowHeights;
    if (current === appliedHeights && heights.length === current.length && heights.every(([index, height], i) =>
      index === current[i][0] && height === current[i][1])) {
      return;
    }

    const anchor = list.getFirstVisibleRow();
    const offset = Math.max(0, body.scrollTop - list._getItemPosition(anchor));
    const count = list.getItemCount();
    const atEnd = body.scrollTop > 0
      && body.scrollTop + list.getWindowHeight() >= list._getItemPosition(count) - 1;
    table.updateCustomRowHeights(heights);
    appliedHeights = list.customRowHeights;
    // Move existing rows in place so an active editor or selection can survive.
    for (const [index, row] of list._renderedRows) {
      row.style.height = (table._customRowHeightMap[index] ?? list.itemHeight) + "px";
      row.style.top = list._getItemPosition(index) + "px";
    }
    if (atEnd) {
      body.scrollTop = body.scrollHeight;
    }
    else if (anchor < count) {
      const top = list._getItemPosition(anchor);
      const height = list._getItemPosition(anchor + 1) - top;
      body.scrollTop = top + Math.min(offset, height - 1);
    }
    list.scrollOffset = body.scrollTop;
    list.render();
    table._updateWidth();
  }

  function rowAtOffset(model, offset) {
    const offsets = model._rowOffsets;
    const i = model._binarySearchOffsets(offsets, Math.max(0, offset), true);
    const [index, top] = offsets[i];
    // A tall row occupies the entire gap before its end offset.
    const last = (offsets[i + 1]?.[0] ?? model.getItemCount()) - 1;
    return Math.max(0, Math.min(last, index + Math.floor((offset - top) / model.itemHeight)));
  }

  const restore = [
    patchMethod(list, "update", original => function (options) {
      const heights = options?.customRowHeights ?? this.customRowHeights;
      const count = this.getItemCount();
      if (heights.length && heights.at(-1)[0] >= count) {
        options = { ...options, customRowHeights: heights.filter(([index]) => index < count) };
      }
      original.call(this, options);
      // In Zotero 9.0.2 update() sets the scroll extent with the old offsets.
      this.innerElem.style.height = this._getItemPosition(count) + "px";
      this.scrollOffset = this.targetElement.scrollTop;
    }),
    patchMethod(list, "_binarySearchOffsets", () => function (offsets, value, byOffset) {
      // Keep lookup logarithmic as measured rows accumulate.
      const column = byOffset ? 1 : 0;
      let low = 0;
      let high = offsets.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (offsets[mid][column] <= value) low = mid + 1;
        else high = mid;
      }
      return low - 1;
    }),
    patchMethod(list, "getFirstVisibleRow", original => function () {
      return this._rowOffsets.length > 1
        ? rowAtOffset(this, this.scrollOffset)
        : original.call(this);
    }),
    patchMethod(list, "getLastVisibleRow", original => function () {
      return this._rowOffsets.length > 1
        ? rowAtOffset(this, Math.ceil(this.scrollOffset + this.getWindowHeight()) - 1)
        : original.call(this);
    })
  ];

  function clearMeasurements() {
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = null;
    measured.clear();
    layoutKey = undefined;
    for (const node of observed) {
      if (node !== body) observer.unobserve(node);
    }
    observed = new Set([body]);
    applyHeights(table.props.customRowHeights ?? []);
  }

  return {
    refresh() {
      const active = settings.lines > 1 && (settings.all || settings.columns.size > 0);
      body.classList.toggle(ACTIVE_CLASS, active);
      if (active) {
        body.style.setProperty(LINES_PROPERTY, settings.lines);
        layoutKey = undefined;
        cellObserver.observe(list.innerElem, { childList: true, characterData: true, subtree: true });
      }
      else {
        cellObserver.disconnect();
        body.style.removeProperty(LINES_PROPERTY);
        clearMeasurements();
      }
      table.invalidate();
      schedule();
    },
    cleanup(redraw) {
      body.classList.remove(ACTIVE_CLASS);
      body.style.removeProperty(LINES_PROPERTY);
      cellObserver.disconnect();
      if (frame !== null) win.cancelAnimationFrame(frame);
      observer.disconnect();
      if (redraw) clearMeasurements();
      for (const restoreMethod of restore.reverse()) restoreMethod();
      if (redraw) table.invalidate();
    }
  };
}

function setUpWindow(win, state, view) {
  const doc = win.document;
  const table = view.tree;
  const heights = installAdaptiveHeights(win, view, table);

  const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
  style.textContent = `
    #zotero-items-tree .${ACTIVE_CLASS} {
      overflow-anchor: none;
    }

    #zotero-items-tree .${ACTIVE_CLASS} .${WRAP_CLASS} {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: var(${LINES_PROPERTY});
      min-width: 0;
      line-height: 1.3333333333333333;
      overflow: hidden;
      overflow-wrap: anywhere;
      text-overflow: clip;
      white-space: normal;
    }

    #zotero-items-tree .${ACTIVE_CLASS} .${REMARK_CELL_CLASS} {
      align-self: stretch;
      height: auto !important;
    }
  `;
  doc.documentElement.append(style);

  const menu = doc.createXULElement("menu");
  menu.id = MENU_ID;
  menu.setAttribute("label", "条目列表换行 / Item List Wrap");
  menu.classList.add("menu-type-library");
  const popup = doc.createXULElement("menupopup");
  popup.addEventListener("popupshowing", event => {
    if (event.target === popup) buildMenu(win, popup, view);
  });
  menu.append(popup);
  doc.getElementById("menu_ToolsPopup").append(menu);

  state.refresh = heights.refresh;
  state.cleanup = (redraw) => {
    style.remove();
    menu.remove();
    heights.cleanup(redraw);
  };

  state.refresh();
}

function buildMenu(win, popup, view) {
  const doc = win.document;
  const zh = Zotero.locale.startsWith("zh");
  const label = (chinese, english) => zh ? chinese : english;
  popup.replaceChildren();

  function addItem(parent, title, command, attributes) {
    const item = doc.createXULElement("menuitem");
    item.setAttribute("label", title);
    for (const [key, value] of Object.entries(attributes)) item.setAttribute(key, value);
    item.addEventListener("command", command);
    parent.append(item);
  }

  const lineMenu = doc.createXULElement("menu");
  const choices = doc.createXULElement("menupopup");
  lineMenu.setAttribute("label", label(
    `最多显示 ${settings.lines} 行`,
    `Maximum lines: ${settings.lines}`
  ));
  lineMenu.append(choices);
  popup.append(lineMenu);

  for (let lines = MIN_LINES; lines <= MAX_LINES; lines++) {
    const name = lines === 1 ? label("1 行（关闭换行）", "1 line (wrapping off)") : String(lines);
    addItem(choices, name, () => saveSettings({ lines }), {
      type: "radio",
      checked: settings.lines === lines,
      autocheck: "false"
    });
  }

  popup.append(doc.createXULElement("menuseparator"));
  addItem(popup, label("全部文本列", "All text columns"), () => {
    saveSettings({ all: !settings.all });
  }, { type: "checkbox", checked: settings.all, autocheck: "false" });

  const visibleColumns = view.tree._getColumns().filter(column => !column.hidden && isTextColumn(column));
  for (const column of visibleColumns) {
    const attrs = {
      type: "checkbox",
      checked: settings.all || settings.columns.has(column.dataKey),
      autocheck: "false"
    };
    if (settings.all) attrs.disabled = "true";

    const name = view.tree.constructor.formatColumnName(column);
    addItem(popup, name, () => {
      const columns = new Set(settings.columns);
      if (columns.has(column.dataKey)) columns.delete(column.dataKey);
      else columns.add(column.dataKey);
      saveSettings({ columns });
    }, attrs);
  }
}

function watchWindow(win) {
  if (windows.has(win)) return;
  const state = {};
  windows.set(win, state);

  function connect(retries) {
    if (win.closed || !windows.has(win)) return;
    const view = win.ZoteroPane?.itemsView;
    if (view?.tree?._jsWindow && win.document.getElementById("menu_ToolsPopup")) {
      setUpWindow(win, state, view);
    }
    else if (retries > 0) {
      state.timer = win.setTimeout(() => connect(retries - 1), 200);
    }
  }

  Promise.resolve(Zotero.uiReadyPromise)
    .then(() => connect(150))
    .catch(error => Zotero.logError(error));
}

function startup() {
  settings = readSettings();
  for (const win of Zotero.getMainWindows()) watchWindow(win);
}

function onMainWindowLoad({ window }) {
  watchWindow(window);
}

function onMainWindowUnload({ window }) {
  const state = windows.get(window);
  if (!state) return;
  window.clearTimeout(state.timer);
  state.cleanup?.(false);
  windows.delete(window);
}

function shutdown(data, reason) {
  if (reason === APP_SHUTDOWN) return;
  for (const [win, state] of windows) {
    win.clearTimeout(state.timer);
    state.cleanup?.(!win.closed);
  }
  windows.clear();
}
