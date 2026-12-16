# 开发与验收计划

更新于 2026-12-16。

## 当前重点是让 MiMo 解释看点

日常选片和[看点盲测](../usage/README.md#看点盲测)共用音画判断。先核对观众为何集中回应，再判断候选里是否有独立事件。保留召回的候选，统计峰内去重前的问候、简短确认、笑声和问号，结合临近台词与延迟弹幕判断。声音表演要对照前后音色、唱法与反应，区分主播自嘲、观众比喻和实际发生的事。纯文本复核不冒充听过原声。日常每个候选仍只发一次音画判断。

12 月 16 日盲评共 7 条，5 条选「都不对」，1 条认为两版都应放弃，1 条选择文本复核。不能把「都不对」当成弃片标签。两条是看点在声音上，另有一条未写原因。针对这批开发样本，用原候选和当时的转写、弹幕做了 MiMo 实时回放。首轮放弃测试刷屏、晚安、午场抽卡和开场例行互动。随后只复测两段声音表演和做礼物的故事，修正了把夸张自嘲写成设备故障、倒叙切点颠倒等问题。谢舰长的质量分为 0.78，按现有门槛需人工复核。另一个未进入盲评的候选在回放时被服务端过滤，未计入判断。原始输出和选段预览在本机 `artifacts/research/feedback-20261216/`，未改写投票或审核稿。

下一轮使用未参与调参的新录播。重点检查真实故事是否被礼节性弹幕掩盖、声音表演是否被误解、是否遗漏必要开头。封面继续使用 GPT 网页制作。

12 月 15 日用 12 月 4 日呜米第 3 个候选的历史转写和弹幕做了三轮 MiMo 文本复核。带入旧标题时仍怀疑口误。去掉标题、只提供切点和附近材料后找到了大小对比，但仍沿用「艺人」。用词典给出同音候选后识别出「小鸟依人」与前句的联系，但又把弹幕延伸误写成已确定的含义。三轮依次用了 2941、1815、1711 个 token，未重传视频。多项输入有变化，结果只作为开发案例，不计入新片盲评。记录在本机 `artifacts/research/blind-pilot-20261215/`。

## 后续对照开源 VTuber 切片项目

参考仓库是 **`MelanLee-shadow/bilibili-vtuber-clip`**。它按台词、表情和动作匹配表情包的适用情境，规避同场或近期重复，并比较原帧、贴图、抠图等候选。先把素材适用情境和候选对照方法用于 Bilive 封面准备。该项目的抠图分支使用 CPA 图像服务。[项目](https://github.com/MelanLee-shadow/bilibili-vtuber-clip) · [贴图选择](https://github.com/MelanLee-shadow/bilibili-vtuber-clip/blob/main/src/autoslice/manual_lane/cover_emote_pick.py) · [候选生成](https://github.com/MelanLee-shadow/bilibili-vtuber-clip/blob/main/assets/manual_lane/remote/cover_candidates.py)

封面流程跑通后，用同一批 Bilive 录播对照它的整场转写选片和字幕疑点复听。选片记录弹幕较少时补到了哪些值得切的片段，字幕记录减少了哪些人工修改及增加的处理时间，再决定是否接入。[上游流水线说明](https://github.com/MelanLee-shadow/bilibili-vtuber-clip/blob/main/docs/pipeline/manual-lane-supervision.md)

## 日常维护

夜间 MiMo 批量已稳定用于日常选片。选段、聊天精剪和字幕在平时审片时抽看。漏选、错切或字幕错误反复出现时，保留对应的原片位置与人工改法，沿用现有反馈记录定位问题。[使用说明](../usage/README.md) · [人工反馈记录](../history/20261105-feedback-learning.md)

此前的收益复盘、模型对照和封面实验保存在[历史索引](../history/README.md)。
