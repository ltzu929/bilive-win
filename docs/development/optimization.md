# 开发与验收计划

更新于 2026-12-05。

## 当前重点是自动封面

目标是让夜间选片产出的成片在次日早上带有可挑选的封面。当前已准备 ComfyUI 图层合成工作流，首批实片需要验证推荐帧能否表现看点、贴图是否合适、文字缩小后是否清楚。自动准备输入和投稿页候选仍待接入。[流程与验收步骤](automatic-cover.md)

## 后续对照开源 VTuber 切片项目

参考仓库是 **`MelanLee-shadow/bilibili-vtuber-clip`**。它按台词、表情和动作匹配表情包的适用情境，规避同场或近期重复，并比较原帧、贴图、抠图等候选。先把素材适用情境和候选对照方法用于 Bilive 封面准备。该项目的抠图分支使用 CPA 图像服务。[项目](https://github.com/MelanLee-shadow/bilibili-vtuber-clip) · [贴图选择](https://github.com/MelanLee-shadow/bilibili-vtuber-clip/blob/main/src/autoslice/manual_lane/cover_emote_pick.py) · [候选生成](https://github.com/MelanLee-shadow/bilibili-vtuber-clip/blob/main/assets/manual_lane/remote/cover_candidates.py)

封面流程跑通后，用同一批 Bilive 录播对照它的整场转写选片和字幕疑点复听。选片记录弹幕较少时补到了哪些值得切的片段，字幕记录减少了哪些人工修改及增加的处理时间，再决定是否接入。[上游流水线说明](https://github.com/MelanLee-shadow/bilibili-vtuber-clip/blob/main/docs/pipeline/manual-lane-supervision.md)

## 日常维护

夜间 MiMo 批量已稳定用于日常选片。选段、聊天精剪和字幕在平时审片时抽看。漏选、错切或字幕错误反复出现时，保留对应的原片位置与人工改法，沿用现有反馈记录定位问题。[使用说明](../usage/README.md) · [人工反馈记录](../history/20261105-feedback-learning.md)

此前的收益复盘、模型对照和封面实验保存在[历史索引](../history/README.md)。
