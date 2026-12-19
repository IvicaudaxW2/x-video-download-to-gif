# LoopPerch · Chrome 扩展

**在 X 播放器的右键菜单选「转为 GIF」**（英文界面为 **Convert to GIF**），即可把普通短视频转成动图。可以直接转换短视频，也可以只选取想分享的几秒，按需调整宽度和帧率。转换在浏览器本机完成，关闭弹窗后仍会继续，完成后保存到指定文件夹。

## 从 Chrome 应用商店安装

[安装 LoopPerch](https://chromewebstore.google.com/detail/loopperch/ekfmhmcefdbbapkgfnnjchkcicmkdfoc)，点击「添加至 Chrome」，然后刷新已打开的 X 页面。使用商店版无需开启开发者模式。如果之前加载过开发版，请先停用它，避免出现重复菜单。

## 安装开发版（可选）

1. 解压 `loopperch-chrome.zip`。
2. 在 Chrome 地址栏输入 `chrome://extensions`，开启右上角“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择包含 `manifest.json` 的文件夹。
4. 刷新已经打开的 X 页面。若已加载旧版，在 `chrome://extensions` 点本扩展卡片的“重新加载”，再刷新 X 页面。

开发版在本地加载，运行时不需要 Node、Python、EXE 或转换服务器。

## 使用

- 视频可选 **转为 GIF** 或 **下载 MP4**。超过 30 秒的视频可在面板中截取片段。
- 动图显示 **下载 GIF**，保存可播放的 `.gif` 文件。
- 静态图片显示 **下载图片**。默认保留 X 提供的原图，可在设置中限制最长边。
- **下载本帖全部媒体** 按帖内顺序保存，图片按设置尺寸下载，动图用 GIF，视频用 MP4。
- 点击扩展图标可查看进度、取消任务，或粘贴链接读取媒体。
- 不需要手动导出 Cookie。扩展读取 X 页面已加载的媒体信息，X 页面按浏览器原有登录会话工作。安装前就打开的页面需刷新。
- 界面跟随 Chrome 语言，支持英语、简体中文、繁体中文，其他语言使用英文。
- 设置支持调整 GIF 最大宽度和帧率、图片最长边、源文件大小上限和面板默认格式。视频和图片超过上限时，会显示大小和调整入口。
- 关闭弹窗后转换仍会继续。可以重新打开面板查看进度或取消任务；浏览器本身需要保持运行。

默认保存在 Chrome 下载目录下的 `LoopPerch` 文件夹。设置中可指定文件夹，或让 Chrome 每次询问。指定文件夹通过 Chrome 选择器授权，重启后可能需要恢复访问。直接写入指定文件夹的任务可在 LoopPerch 面板中查看。

## 当前范围

- Chrome 116 或更新版本，Manifest V3。
- 支持 X 页面媒体信息中提供的 HTTPS MP4 源。只有 HLS、直播、DRM 或不可访问媒体时，不承诺下载。
- GIF 最长 30 秒，最高 20 fps，输出上限 100 MiB。源文件默认上限 80 MiB，可调为 1–256 MiB。源尺寸 GIF 模式也会限制最长边为 1280 px。
- GIF 重新编码可能改变颜色、帧时序和体积，不能恢复上传前的原始 GIF 或承诺无损。
- 批量操作以单条帖子为范围。图片原尺寸与格式取决于 X 媒体服务器可提供的版本。
- 如果媒体明确标记禁止下载，会跳过该媒体。没有这个字段不代表已获授权；仍应遵守平台条款与内容权利。
- X 页面或响应结构变化可能需要更新插件。

## 隐私与权限

运行时代码、编码器均随包附带，不从 CDN 执行脚本。媒体不上传到第三方转换网站。没有广告或遥测，不直接读取 Cookie、密码或认证头。

权限为 `storage`、`downloads`、`offscreen`、`contextMenus`，主机权限限于 X 页面和 X 媒体域名。右键菜单仅出现在 X 页面。设置存储在本地，媒体缓存和任务状态只在当前浏览器会话中保留。

独立第三方项目，与 X Corp 无隶属关系。能访问媒体不等于获得下载或再分发许可。本扩展未获 X 授权。

## 开发与验证

源码包含已准备的 `extension`，其中编码器为随包附带的 MIT 组件 gifenc。修改共享代码后执行：

```powershell
npm ci
node scripts/prepare.cjs
npm test
```

浏览器集成测试需要 Playwright Chromium 和 FFmpeg（仅用于生成、解码测试素材，扩展运行不需要它）：

```powershell
npx playwright install chromium
$env:FFMPEG_PATH = "PATH_TO_FFMPEG_EXE"
npm run test:browser
```

自动化浏览器测试使用合成的帖子响应、图片与短视频。它触发页面右键事件，检查站点菜单原有操作、分类下载、混合批量下载和输出文件。

`npm run package` 生成可加载的 Chrome 扩展 ZIP 与开发源码 ZIP。使用说明中的帖子链接使用占位示例。

## 许可

本项目代码沿用根目录 MIT 许可证。gifenc 的许可证和源码位于 `extension/vendor`。扩展本身不打包 FFmpeg 或 Python 依赖。
