# 开发与验收计划

更新于 2026-12-15。

## 当前重点是让 MiMo 解释看点

日常切片沿用原版判断。新录播的[看点盲测](../usage/README.md#看点盲测)比较优化提示与精选弹幕、纯文本复核。先看原片并记录人工判断，再用投票和纠正检查同音词、前后关联、无依据的解释及切点。留一组新样本不参与提示词调整，单独检查普通对话有没有被强行解读。封面已确定使用 GPT 网页制作，暂停本地出图方向。

12 月 15 日用 12 月 4 日呜米第 3 个候选的历史转写和弹幕做了三轮 MiMo 文本复核。带入旧标题时仍怀疑口误。去掉标题、只提供切点和附近材料后找到了大小对比，但仍沿用「艺人」。用词典给出同音候选后识别出「小鸟依人」与前句的联系，但又把弹幕延伸误写成已确定的含义。三轮依次用了 2941、1815、1711 个 token，未重传视频。多项输入有变化，结果只作为开发案例，不计入新片盲评。记录在本机 `artifacts/research/blind-pilot-20261215/`。

## 后续对照开源 VTuber 切片项目

参考仓库是 **`MelanLee-shadow/bilibili-vtuber-clip`**。它按台词、表情和动作匹配表情包的适用情境，规避同场或近期重复，并比较原帧、贴图、抠图等候选。先把素材适用情境和候选对照方法用于 Bilive 封面准备。该项目的抠图分支使用 CPA 图像服务。[项目](https://github.com/MelanLee-shadow/bilibili-vtuber-clip) · [贴图选择](https://github.com/MelanLee-shadow/bilibili-vtuber-clip/blob/main/src/autoslice/manual_lane/cover_emote_pick.py) · [候选生成](https://github.com/MelanLee-shadow/bilibili-vtuber-clip/blob/main/assets/manual_lane/remote/cover_candidates.py)

封面流程跑通后，用同一批 Bilive 录播对照它的整场转写选片和字幕疑点复听。选片记录弹幕较少时补到了哪些值得切的片段，字幕记录减少了哪些人工修改及增加的处理时间，再决定是否接入。[上游流水线说明](https://github.com/MelanLee-shadow/bilibili-vtuber-clip/blob/main/docs/pipeline/manual-lane-supervision.md)

## 日常维护

夜间 MiMo 批量已稳定用于日常选片。选段、聊天精剪和字幕在平时审片时抽看。漏选、错切或字幕错误反复出现时，保留对应的原片位置与人工改法，沿用现有反馈记录定位问题。[使用说明](../usage/README.md) · [人工反馈记录](../history/20261105-feedback-learning.md)

此前的收益复盘、模型对照和封面实验保存在[历史索引](../history/README.md)。
