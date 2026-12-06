# ComfyUI-Desktop-Studio

专为电脑宽屏设计的 **ComfyUI 原生极简三栏画室界面插件**（左栏提示词/生成按钮/参数 + 可拖拽调宽，中栏高清大图展示 + 实时进度，右栏竖排历史记录）。装入 `custom_nodes` 后访问 ComfyUI 地址 + `/studio` 即可使用。

## 核心功能 / Features

- **左/中/右三栏布局 + 左栏宽度自由拖拽**：拖动左中分割线可在 `320px ~ 760px` 间自由调节宽度并自动记忆。
- **仿 NAI 淡紫暗黑提示词工作台**：
  - `正面提示词` / `负面提示词` 分段切换；
  - 支持 **中英双语 Danbooru 自动补全弹窗**（自动对接 `ComfyUI-Custom-Scripts`，支持 `↑/↓`、`Tab/Enter` 选词，内置常用词库兜底）；
  - 底部近似 Token 计数、`Ctrl+Enter` 一键生成。
- **全宽淡紫 `✨ 生成` 大按钮 + 下方完整调参区**：
  - 多槽位 LoRA 开关、关键词筛选与强度滑块；
  - 一键画幅预设（竖图/方图/横图/壁纸）、自定义宽高与互换、Steps、CFG、Sampler、Scheduler、Batch、Seed 锁定；
  - 自动兼容 **分体模式（Anima / Flux / Qwen）** 与 **Checkpoint 整合包模式**。
- **中栏大图 + 右栏竖排历史**：支持 `←/→` 键盘切图、点击全屏灯箱、保存原图、收藏星标筛选、WS + HTTP 双保险实时进度卡片。

## 安装方式 / Installation

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/wujimol/ComfyUI-Desktop-Studio.git
```
重启 ComfyUI 后访问 `http://你的ComfyUI地址/studio`（或点击原版界面右下角的 `💻 极简画室`）。
