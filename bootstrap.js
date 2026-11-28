"use strict";

const PREF = "extensions.zotero.itemListWordWrap.settings";
const MENU_ID = "zotero-item-list-word-wrap";
const WRAP_CLASS = "zotero-item-list-wrap-text";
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
    if (state.table) {
      refreshRows(state.table);
    }
  }
}

function isTextColumn(column) {
  return column.dataKey !== "hasAttachment" && column.type !== "button";
}

function wrapCell(cell) {
  // Style's Remark cell contains both a display span and an inline editor.
  // Wrap the display span directly so Style can still switch to its editor.
  let text = cell.querySelector(":scope > .remark-span, :scope > .cell-text > .remark-span")
    || cell.querySelector(":scope > .cell-text");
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
  text.style.setProperty("--zotero-item-list-wrap-lines", settings.lines);
  if (!cell.hasAttribute("title") && !text.hasAttribute("title")) {
    text.title = text.textContent.trim();
  }
}

function refreshRows(table) {
  const list = table._jsWindow;
  if (!list) return;
  const originalHeight = table._rowHeight;
  const firstRow = Math.max(0, list.getFirstVisibleRow());

  table.updateFontSize();
  if (table._rowHeight !== originalHeight && firstRow < table.props.getRowCount()) {
    list.scrollTo(list._getItemPosition(firstRow));
  }
  table._updateWidth();
}

function setUpWindow(win, state, view) {
  const doc = win.document;
  const table = view.tree;
  const originalRenderCell = view._renderCell;
  const originalGetRowHeight = table._getRowHeight;
  const hadOwnRenderCell = Object.hasOwn(view, "_renderCell");
  const hadOwnGetRowHeight = Object.hasOwn(table, "_getRowHeight");

  function renderCell(index, data, column, isFirstColumn) {
    const cell = originalRenderCell.call(this, index, data, column, isFirstColumn);
    if (settings.lines > 1 && isTextColumn(column)
      && (settings.all || settings.columns.has(column.dataKey))) {
      wrapCell(cell);
    }
    return cell;
  }

  function getRowHeight() {
    const base = originalGetRowHeight.call(this);
    if (settings.lines === 1 || (!settings.all && !settings.columns.size)) return base;

    const fontSize = this.props.disableFontSizeScaling ? 1 : Zotero.Prefs.get("fontSize");
    return base + Math.ceil((settings.lines - 1) * this._renderedTextHeight * fontSize);
  }

  const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
  style.textContent = `
    #zotero-items-tree .virtualized-table-body .${WRAP_CLASS} {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: var(--zotero-item-list-wrap-lines);
      min-width: 0;
      overflow: hidden;
      overflow-wrap: anywhere;
      text-overflow: clip;
      white-space: normal;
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

  view._renderCell = renderCell;
  table._getRowHeight = getRowHeight;
  state.table = table;
  state.cleanup = (redraw) => {
    if (view._renderCell === renderCell) {
      if (hadOwnRenderCell) view._renderCell = originalRenderCell;
      else delete view._renderCell;
    }
    if (table._getRowHeight === getRowHeight) {
      if (hadOwnGetRowHeight) table._getRowHeight = originalGetRowHeight;
      else delete table._getRowHeight;
    }
    style.remove();
    menu.remove();
    if (redraw) refreshRows(table);
  };

  refreshRows(table);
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
