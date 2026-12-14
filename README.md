# 画室 3.0 · ComfyUI Desktop Studio

在同一个 ComfyUI 服务中使用三栏绘图工作区。访问 `/studio` 打开画室，`/` 仍可使用原有节点画布。

## 安装

在 ComfyUI 目录下运行

```bash
cd custom_nodes
git clone https://github.com/wujimol/ComfyUI-Desktop-Studio.git
```

重启 ComfyUI 后打开 [本机画室](http://127.0.0.1:8188/studio)。升级时请同步 Python 和 web 文件，重启后刷新浏览器。已有安装使用 ComfyUI 自带的 Pillow 和 aiohttp。完整补全词库由 ComfyUI-Custom-Scripts 提供，缺少该插件时使用内置简表。参考图需要 SnapRef 节点和对应权重。

## 操作

- 拖动左侧分栏线调宽度，双击重置。点击画面上方的专注按钮收起两侧。在画布区域可用 Tab 切换，在编辑器内 Tab 保留给补全。按 Esc 退出看图或收起面板。
- 正负提示词分开编辑。点击固定词设置正面前后缀。最近记录保留提交时的正文。词库支持中文、别名及最近选词。标签分类、重复词和括号提示为辅助判断，Token 条为估算值。
- Ctrl+F 搜索，Ctrl+↑↓ 或 Ctrl+滚轮调整选中内容或光标所在标签的权重。Alt+点击用 ⦸ 标记停用，再点恢复。停用标签不会进入生成内容。右键可复制、删除和调整权重。
- 在底部 LoRA 面板下拉选择模型并点击「添加」，每个模型可单独启停、调节强度或移除。更换风格时，先停用旧模型以免叠加。提示词内的 LoRA 指令优先。模型类型在底模面板内选择。
- Ctrl+Enter 提交，Shift+Enter 换行。可选回车生图。生成中继续提交会排队。×1 菜单选择下一次生成 1 至 64 张，多张时独立随机种子并逐张提交。单次任务仍遵循采样面板的批量与锁种设置。
- 左下角队列可调整后续顺序、删除、暂停、清空和重试。停止当前任务会暂停后续任务。任务快照存入当前标签页的 sessionStorage，同一地址刷新可恢复。浏览器关闭、存储不足或更换域名时未提交的任务可能丢失。提交结果未知时先检查图库，再决定是否重试。
- 左右键翻图，单击图片加载原图，滚轮缩放、拖动平移、双击适应。浏览旧图时，点击新图提示回到最新结果。按 Ctrl 多选下载，浏览器可能要求允许多文件下载。
- 点击主图顶部或全屏工具栏的「复制原图」，也可以在看图时按 Ctrl+C（Mac 上按 Cmd+C）。悬停历史缩略图，点击左上角复制按钮可直接复制那张原图。
- 图片右键使用浏览器菜单，可能复制的是预览尺寸。要复制提示词或复用参数，打开主图下方的「•••」。
- 最近图库最多读取 300 张。缩略图和预览限制最长边为 256 和 1280 像素。主画布默认显示已完成图片的高清 WebP，空闲时预载相邻图片。全屏查看和下载始终使用原图。如需在主画布检查原始细节，可在偏好中开启「主画布直接显示 PNG 原图」。
- 偏好中可减少动效、关闭高亮、开启提示音或导出配置。更换 Colab 网址前请自行导出，再在新地址导入。导出包含提示词和参数，不包括图片、参考图、收藏、历史或等待队列。

服务使用 ComfyUI 现有权限。请妥善保管公网入口和包含个人提示词的配置文件。

## MOSS SFT 角色参考

安装 [CharRef v2](https://huggingface.co/pleiades7/moss-image-edit-charref-v2) 的
`custom_nodes/moss_image_charref` 及 `models/loras/moss_image_edit_charref_v2.safetensors`，
需要带 `TextEncodeMOSSImageEdit` 的 ComfyUI。重启后选择 SFT，点击提示词上方的「角色参考」，上传单人图或选用当前图。参考图片保存在 ComfyUI 的 `input/studio-charref` 目录。移除只解除当前选择，刷新页面后需重新选择。

- 极速使用 SFT Turbo，8 步，CFG 1。标准与加强使用普通 SFT，50 步，CFG 3。加强使用 2.5 参考引导。
- 画风、画幅、批量和种子沿用画室设置。参考模式临时跳过外置加速 LoRA，负面词留空，关闭后恢复。
- 推荐作者提供的 `moss_image_sft_turbo_int8_convrot.safetensors`、`qwen3.5_9b_int8_convrot.safetensors` 和 `flux2-vae.safetensors`。可用模式取决于实际安装的底模和节点。
