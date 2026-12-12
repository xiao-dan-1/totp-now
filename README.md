# 此刻 · TOTP 计算器

此刻（`totp-now`）是一个在浏览器内临时生成动态验证码的工具。输入 Base32 绑定密钥，即可获取当前的 6 位 TOTP 验证码。验证码每 30 秒更新，页面显示剩余时间，并支持一键复制。

## 本地运行

安装 Python 3 后，在仓库根目录运行以下命令。

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

打开 [http://127.0.0.1:8000/](http://127.0.0.1:8000/)。粘贴绑定密钥后，页面会自动生成验证码。点击“清空”或删空密钥输入框，即可清除密钥和当前验证码。

## 切换主题

点击标题旁的调色板，选择原版、精密仪表、光谱圆环或像素车站。首次打开默认使用原版。切换时会保留当前输入和操作反馈，验证码仍按原来的 30 秒周期更新。四套主题都遮挡密钥，支持键盘操作和系统的“减少动态效果”偏好。

页面仅将所选主题的标识写入 `localStorage` 的 `totp-now.theme`。浏览器禁用存储时仍可切换，下次打开使用原版。偏好无效或样式加载失败时，页面会选用第一个可用主题。

## 计算与隐私

计算使用浏览器的 Web Crypto API，参数为 HMAC-SHA1、30 秒周期和 6 位输出。密钥只在当前页面内处理，页面不会上传密钥或将其写入持久化存储。

项目无需构建或业务后端。部署时，用 HTTPS 静态托管 `index.html`、`styles.css` 和 `src/`，并保留它们的相对路径。

每次发布页面改动时，更新 `index.html` 页脚中的版本号，部署后可在页面底部核对。

## 项目结构

- `index.html`、`styles.css` — 四套主题共用的表单、主题选择器和基础样式
- `src/config.js` — 配置与校验
- `src/totp.js` — Base32 解码与 TOTP 计算
- `src/app.js` — 输入、倒计时和复制交互
- `src/themes.js` — 内置主题注册、偏好和切换逻辑
- `src/themes/<id>/` — 各主题的样式、本地字体、图片和绘制代码

## 新增内置主题

1. 在 `src/themes/<id>/theme.css` 中用 `:where(html[data-theme="<id>"])` 限定样式范围，给字体和关键帧使用独立名称。在 `index.html` 中添加带 `data-style="<id>"` 的本地样式表。
2. 在 `src/themes.js` 中注册主题名称与浏览器主题色。优先复用表单和 `.readout` 的 `--life`、`.is-active`、`.is-expiring` 状态。如需在读数区显示错误，设置 `errorInDisplay`。
3. 需要动效时可提供 `mount()`，返回 `update(time)`、`reset()` 和可选的 `destroy()`。时间参数中的 `fraction` 和 `step` 分别表示精确和按整秒计算的剩余比例，`continuous` 和 `rollover` 标识连续走时和自然换码。清空时重置画面，切出时释放监听器和绘图资源。主题不读取密钥，也不另设计时器。

## 回归测试

运行应用无需安装测试工具。算法测试使用 Node.js 24 内置的测试运行器，覆盖公开 RFC 向量、前导零、换码边界和 Base32 校验。

```bash
node --test tests/totp.mjs
```

浏览器测试需要 Python 3、Playwright 和已安装的 Chrome。测试会自行启动临时本地服务，用公开测试密钥验证连续切换、复制内容、清空和偏好恢复。剪贴板写入会被拦截，不覆盖系统剪贴板。

```bash
python -m pip install playwright
python tests/themes.py
```
