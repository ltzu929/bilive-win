# 封面制作试验与验收

**封面工作流尚未确定。** 目前试过 GPT 网页制图和本地 ComfyUI 出图。工作台已支持下载原帧、复制提示词和上传封面，制图方式可以自行选择。回传投稿页后，按 960 × 540 检查成图。[投稿封面入口](submission-editor.md#封面选帧与精剪时间)

## 如何比较样图

1. 写出观众看完封面和标题后最想确认的一件事，并在成片里找到能回答它的台词或画面。
2. 把引出这个问题的反差、表情或关键道具集中到同一个瞬间。封面让观众看见最有意思的部分，标题补足人物和情境。
3. 在实际投稿卡片里同时看图和标题。让一位没看过切片的人说说他先看到了什么、点进去想知道什么，再决定要放大哪个细节。

### 呜米「小鸟依人」

用户复听确认原话是「小鸟依人」。约 4.3 秒的「小小的也很可爱」在前文带有尺寸的双关，呜米接着想到「小鸟依人」时，「小鸟」又接上了那层性暗示。前面的铺垫与后面的成语一起构成笑点。机器字幕在约 9.4 和 13.6 秒写成了「小鸟艺人」。

保存的模型看点写成了「小鸟一人」，证据里又写成「小鸟艺人」，最终把笑点归为口误后笑场。工作台优先采用人工看点，其次采用模型建议，因此原话和看点的误判都可能带进封面策划。[工作台取看点的逻辑](../../frontend/cover.js)

2026-12-06 的出图对照沿用了误识别的「小鸟艺人」，因此画成了小鸟上麦。用户评价 A 较差，B 和 C 还行，C 略好。A 使用 INT4，B 和 C 使用同一 INT8 模型的不同种子。当时用户更喜欢 GPT 网页版的样图。这次比较沿用了错误台词，未验证哪种方法更能表现原片的双关。

#### 双关识别对照待验证

1. 取覆盖铺垫和成语的同一段原声，固定上下文和模型设置。分别使用原始字幕和人工校对为「小鸟依人」的字幕，比较模型对原话和笑点的解释。
2. 检查模型能否指出「小小的也很可爱」如何铺垫、成语里的「小鸟」如何回扣。另选一个按普通含义使用「小鸟依人」的片段，检查它能否根据语境区分两种读法。
3. 校对字幕后才讲得通时，优先检查转写及模型对字幕的依赖。听词正确后仍讲不出两句的联系时，优先检查模型如何理解上下文。

## 本地 ComfyUI 实验样例

[下载 Qwen 封面工作流](workflows/qwen-image-21-cover.json)。样例保留了当时的「小鸟艺人」误识别和小鸟上麦的构图，供复查旧实验。它可以在 ComfyUI 中单独运行，未接入 Bilive 的自动切片和投稿流程。

### 试用前准备

本机的三个权重已下载并通过官方 SHA-256 校验，合计约 14.24 GB。ComfyUI 从 `D:\Comfy-Desktop\ComfyUI-Shared\models` 读取下表中的三个子目录，工作流已填好对应的文件名。

| 子目录 | 权重 | 来源 |
|---|---|---|
| `diffusion_models` | `qwen_image_2.1_int8_convrot.safetensors` | [INT8 主模型](https://huggingface.co/Comfy-Org/Qwen-Image-2.1/blob/main/diffusion_models/qwen_image_2.1_int8_convrot.safetensors) |
| `text_encoders` | `qwen3vl_8b_w4a8.safetensors` | [W4A8 图文编码器](https://huggingface.co/Comfy-Org/Qwen-Image-2.1/blob/main/text_encoders/qwen3vl_8b_w4a8.safetensors) |
| `vae` | `qwen_image_2.1_vae_bf16.safetensors` | [VAE](https://huggingface.co/Comfy-Org/Qwen-Image-2.1/blob/main/vae/qwen_image_2.1_vae_bf16.safetensors) |

Qwen-Image-2.1 的本地权重采用 Qwen Research License，许可用途为研究或评估。用于商业场景需要另行取得商业许可。[模型许可证](https://huggingface.co/Qwen/Qwen-Image-2.1/blob/main/LICENSE)

### 换一条切片试做

1. 在 ComfyUI 按 `Ctrl+O` 导入工作流。在「主播参考图」节点选择自己的原帧或形象图。`bilive-character-reference.png` 是占位文件名，仓库未附参考图。
2. 复听原片，核对台词和看点。替换提示词中的角色、动作、构图和画面文字，保留 `<image1>` 指代参考图。只改标题仍会画出旧例的小鸟和话筒。
3. 运行后到 `output/BiliveCover/` 查看 PNG。样例默认随机换种子。比较单个参数时，在「生成封面」节点固定种子，并保持参考图和提示词一致。

样例使用内置节点，参考图分辨率为 512，参考图缓存为 INT8，按 1024 × 576 生成再缩放为 960 × 540。[官方说明](https://docs.comfy.org/tutorials/image/qwen/qwen-image-2-1)

## RTX 4060 8 GB 实测

2026-12-06 用同一张参考图、单幅提示词及两个相同种子，在 ComfyUI 0.47.3 对比了 INT8 和社区 INT4 ConvRot。显存取两次运行中整卡专用显存的采样峰值，内存取 ComfyUI 进程物理工作集峰值。第二张沿用相同提示词和参考图，只换种子。[社区 INT4 权重](https://huggingface.co/toxicdog/Qwen-Image-2.1/commit/8191a8d100f43fc4e77ba6672f6a8dba519b8585)

| 主模型 | 专用显存峰值 | 进程物理内存峰值 | 首张用时 | 第二张用时 |
|---|---:|---:|---:|---:|
| INT8 | 7.27 GiB | 11.40 GiB | 59.7 秒 | 17.1 秒 |
| INT4 | 7.44 GiB | 11.57 GiB | 42.0 秒 | 12.9 秒 |

INT4 出图更快，本轮的显存和内存峰值也略高。两组都做到了一个画面，INT8 的人物边缘和中文字更清楚，因此工作流使用 INT8 主模型。去掉参考图上的已有字样，并指定票面突出「0 元」后，午餐肉样图的笑点更容易辨认。

`--fast-disk` 让部分模型权重按需从磁盘读取，减少对普通内存的占用。`--vram-headroom 1` 让动态显存管理尽量额外留出约 1 GiB 显存。两个参数同时开启后，沿用旧提示词「小鸟艺人」的 INT8 同种子重跑，整卡显存峰值从 7.27 降到 6.33 GiB，进程物理内存从 11.83 降到 9.35 GiB，960 × 540 的成品逐像素一致。「午餐肉免单」优化样片的重跑结果也逐像素一致。[ComfyUI 启动参数](https://docs.comfy.org/development/comfyui-server/startup-flags)

此前的透明图层试验见[合成工作流](workflows/cover-composite.json)。
