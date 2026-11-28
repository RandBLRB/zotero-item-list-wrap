# Zotero 条目列表换行

为 Zotero 桌面端主窗口中间的条目列表添加按列换行。当前版本为 1.1.1，适配 Zotero 9.0.2。

## 安装和使用

1. 下载 `Zotero-Item-List-Wrap-1.1.1.xpi`，或用下方命令从源码打包。
2. 在 Zotero 中打开 **工具 → 插件**，将 `.xpi` 文件拖入插件窗口。
3. 打开 **工具 → 条目列表换行 / Item List Wrap**，勾选要换行的可见列，或勾选 **全部文本列**。
4. 在 **最多显示** 中选择 1–20 行。默认标题列最多显示 3 行，选 1 行可关闭换行。

每条条目按已勾选的可见列中占用行数最多的单元格调整高度。自适应行高适用于所有 2–20 行的上限。例如，选择 6 行时，短内容仍占 1 行，实际需要 4 行的内容占 4 行，更长的内容最多显示 6 行。未进入可视区域的条目在滚动到附近时按实际排版计算高度。调整列宽、字号或显示行数上限时，插件会重新计算行高。升级安装沿用已有的设置。

安装 Ethereal Style 后，可在列标题的右键菜单显示「简记」列，再在换行插件中勾选它。保存简记后，行高会随内容长度更新。已和 Ethereal Style 6.0.8 一起验证。

## 源码

- `manifest.json` 声明插件 ID、版本和 Zotero 兼容范围。
- `bootstrap.js` 包含完整运行代码，包括设置菜单、列换行、行高调整及 Ethereal Style 简记适配。

## 从源码打包

在包含 `manifest.json` 和 `bootstrap.js` 的目录中运行以下命令。Windows 可以使用 Python 3 的 `py -3` 命令。

```sh
python3 -m zipfile -c Zotero-Item-List-Wrap-1.1.1.xpi manifest.json bootstrap.js
```

打包只需要 Python 3 的标准库。`manifest.json` 和 `bootstrap.js` 会放在 XPI 根目录。

## 发布到 GitHub

将解压后的 `bootstrap.js`、`manifest.json` 和 `README.md` 放入仓库根目录。发布安装包时，可创建 `v1.1.1` Release 并上传打包生成的 `.xpi`。

插件当前的 `update_url` 使用预留地址 `example.invalid`，因此此版本通过手动下载 XPI 更新。如果后续启用自动更新，需要把该地址换成实际托管更新清单的 HTTPS 地址。延续同一插件时，请保留 `applications.zotero.id`，让 Zotero 识别覆盖安装。
