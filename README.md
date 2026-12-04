# 博尔盖塞放票监控（GitHub Actions 版）

只读取购票页的日历和场次余票，有票就发微信提醒。不登录、不下单。

## 一次性设置（电脑上操作）

### 1. 拿微信通知的 Key（Server酱）
1. 打开 https://sct.ftqq.com ，用微信扫码登录。
2. 进入「SendKey」页面，复制你的 SendKey（以 SCT 开头）。

### 2. 建 GitHub 仓库
1. 登录 github.com，右上角 `+` → `New repository`。
2. 名字随便填，如 `borghese-monitor`，选 **Public**（公开仓库跑 Actions 不限时长；私有仓库每月只有 2000 分钟，本脚本会超）。
3. 勾选 `Add a README` 无所谓，点 `Create repository`。

### 3. 上传文件
1. 把本压缩包解压，打开解压出来的文件夹（里面没有隐藏文件夹，可以直接全选）。
2. 在仓库页面点 `uploading an existing file`，把文件夹里的**全部文件**拖进去，点 `Commit changes`。
3. **把 monitor.yml 移到指定位置**（GitHub 只认 `.github/workflows/` 里的任务文件）：
   - 点仓库里的 `monitor.yml` → 右上角铅笔图标。
   - 点上方的文件名输入框，按键盘 Home 键回到最前面，输入 `.github/workflows/`，让整个名字变成 `.github/workflows/monitor.yml`。
   - 点 `Commit changes`。
4. 回仓库首页，应能看到 `.github/workflows` 文件夹，外面不再有 `monitor.yml`。

### 4. 填密钥和权限
1. 仓库 `Settings` → `Secrets and variables` → `Actions` → `New repository secret`：
   - Name 填 `SCT_KEY`，Secret 粘贴刚才的 SendKey。
2. `Settings` → `Actions` → `General` → 拉到最下面 `Workflow permissions` → 选 `Read and write permissions` → Save。

### 5. 改配置
点仓库里的 `config.json` → 右上角铅笔图标：
- `url`：对照你浏览器地址栏确认链接完全一致（我是从照片里抄的）。
- `dates`：要盯的日期，格式 `2027-04-27`。
- `slotFrom` / `slotTo`：只关心的时段，比如只要上午场就写 `09:00` 和 `13:00`。

### 6. 首次测试
1. 仓库顶部 `Actions` 标签 → 左侧点 `Borghese monitor` → `Run workflow`。
2. `debug` 保持 true，`test_notify` 改成 true → 点绿色按钮运行。
3. 约 2 分钟后点进这次运行：
   - 微信收到“测试通知”说明推送成功。
   - 点 `Run monitor` 步骤看日志，每个日期会有一行结果。
   - 页面最下方 `Artifacts` 里的 `debug` 可下载（有截图、网页源码、网络请求）。
4. **想确认脚本真能读到余票**：把 `dates` 临时改成购票页上现在能点的蓝色日期（比如 `2026-12-09`），再运行一次，日志里应能看到各场次的余票数。确认后改回目标日期。

## 之后
- 自动按计划运行，不用开电脑。
- 同一个余票状态只提醒一次；余票变化或没票后又出现会再次提醒。
- 运行失败 GitHub 会给你发邮件。
- 目标日期还没放出时，日志会写“日历翻不到该月/日期不可选”，这是正常的；放出后（`notifyWhenDateOpens`）会提醒你日期已开放。

## 注意
- 频率别再调高：评论区有人 1 分钟 1 次被封，10 分钟 1 次可以。本脚本放票时段（北京时间 18:00–20:00）每 5 分钟，其他时间 15 分钟。
- GitHub 的定时任务有延迟，几分钟误差是正常的。
- 有票只代表“此刻有”，需要你自己手动下单，且票很快会被抢。
- 如果被网站拦截（日志出现 403 / 无法加载），把 debug 里的 `screen.png` 和 `body.txt` 发给我。
