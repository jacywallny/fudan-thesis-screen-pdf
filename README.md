# 复旦论文阅读器截图保存 PDF

在 Chrome 中打开已获授权的复旦论文阅读器。脚本按页码范围截图，保留页面显示的水印，并在浏览器中生成图片型 PDF。

## 安装与更新

用 Tampermonkey 打开 [安装地址](https://raw.githubusercontent.com/jacywallny/fudan-thesis-screen-pdf/main/fudan-thesis-screen-pdf.user.js)。已装本地旧版时，检查油猴提示中的脚本名称和版本，再确认更新。

刷新论文页，点右上角「截图保存 PDF」，设置页码范围，并在 Chrome 中共享当前论文标签页。首次建议只试 1–3 页，以确认清晰度。

Tampermonkey 从同一安装地址检查 `@version`。发布更新时提高脚本版本号，并提交到 `main` 分支的原有文件路径。
