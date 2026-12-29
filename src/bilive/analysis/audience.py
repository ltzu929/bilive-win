"""统计弹幕峰值，识别集中告别，核对候选中的反应与台词。"""
from __future__ import annotations

import re
from collections import Counter


_TIMED = re.compile(r'^(\d+(?:\.\d+)?)(?:[–-]\d+(?:\.\d+)?)?s\s+(.+)$')
_GOODBYE = re.compile(r'晚安|辛苦[啦了哩惹啊呀]|拜拜|掰掰|再见|(?:明天|明晚|晚上|下次|今晚|回头)见')
_GREETING = re.compile(r'早安|午安|早上好|晚上好|中午好|下午好|大家好|打卡|签到|' + _GOODBYE.pattern)
_TEST = re.compile(r'测试|试[试下].{0,5}(?:麦|弹幕)|(?:发|刷|扣|打).{0,4}(?:弹幕|个一|个1)|听得[见到]吗|看得[见到]吗')
_CHECK_IN = re.compile(r'[1１一]+|测试(?:一下)?|能?(?:听|看)(?:得)?(?:见|到)[了啦]?|有[了的]?')
_LAUGH = re.compile(r'哈{2,}|kusa|hhh|笑死|2333', re.I)
_QUESTION = re.compile(r'[?？]+|\[.{0,30}?[?？]+\]')
_VOICE = re.compile(r'音色|声音|音效|变声|声线|口音|电音|夹子|夹着|高音|破音|嗓子|唱腔|调音|尖叫|哨子|开水壶|颤音|弹簧音|什么动静')

_SOUND_REVIEW = (
    '本段有人集中讨论声音。按时间分开听每次变调，对齐当时说的话。'
    '礼物通知和付费留言分开核对，感谢、欢迎不等于读留言。'
    '转写空白不代表无声。只描述听感，滤镜名称、技术原因和观众动机一律省略。'
    '标题和看点只写人正在做的事、发声方式与观众反应。'
    '用尖细、发颤、拖腔等朴素词描述确实听到的特点，别照搬弹幕外号。'
    '唱歌要听是认真演唱还是故意用力挤出怪调，问号可能在吐槽唱腔。'
    '夸张的事后解释放在简介里注明是本人打趣，标题、角度和封面短句不用这种解释。'
)


def _timed_lines(text):
    for line in (text or '').splitlines():
        match = _TIMED.match(line)
        if match:
            yield float(match[1]), match[2].strip()


def is_farewell(messages):
    return sum(len(v) <= 18 and bool(_GOODBYE.search(v)) for v in messages) > len(messages) / 2


def comparison_score(messages):
    """同一场只加一次音画对照。优先有多样讨论或明显反应的峰，降低例行刷屏优先级。"""
    useful = [v for v in messages if not _CHECK_IN.fullmatch(v)
              and not (len(v) <= 18 and _GREETING.search(v))]
    reactions = sum(bool(_LAUGH.search(v) or _QUESTION.fullmatch(v) or _VOICE.search(v)) for v in useful)
    return (len(set(useful)) + min(reactions, 20)) / max(1, len(messages)) ** .5


def checked_evidence(evidence, transcript):
    """仅在引语唯一匹配一行字幕时标出明显错位，保留原始判断与切点。"""
    if not isinstance(evidence, str) or not transcript:
        return evidence
    cues = list(_timed_lines(transcript))
    notes = []
    # 兼容早期输出的 01:06-01:08 主播说「…」及当前的 106.90s「…」。
    clock = r'(?<![\d.:])(?:(\d+):(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)s)'
    def seconds(m):
        return float(m[3]) if m[3] else 60 * int(m[1]) + float(m[2])

    for clause in re.split(r'[。；;\n]', evidence):
        stamps = list(re.finditer(clock, clause))
        if not stamps:
            continue
        for quote in re.finditer(r'[「“"]([^」”"\n]+)[」”"]', clause):
            text = quote[1].strip()
            if not 4 <= len(text) <= 40:
                continue
            before = [m for m in stamps if m.end() <= quote.start()]
            if not before:
                continue
            start = end = seconds(before[-1])
            if len(before) >= 2 and clause[before[-2].end():before[-1].start()].strip() in ('-', '–', '至'):
                start = seconds(before[-2])
            times = [t for t, line in cues if text in line]
            if len(times) == 1 and not start - 3 <= times[0] <= end + 3:
                notes.append(f'「{text}」对应字幕起点 {times[0]:.2f}s')
    return evidence + ('（时间待核对：' + '，'.join(notes) + '）' if notes else '')


def peak_evidence(chat, transcript, start, end, *, has_audio=True):
    """时间相对候选开头。用去重前的核心区间计数，前后文只作解释。"""
    if start is None or end is None or end <= start:
        return ''
    nearby = [(t, v) for t, v in _timed_lines(chat) if start - 25 <= t < end + 35]
    core = [v for t, v in nearby if start <= t < end]
    if not core:
        return ''
    total = len(core)
    greetings = sum(len(v) <= 18 and bool(_GREETING.search(v)) for v in core)
    checks = sum(bool(_CHECK_IN.fullmatch(v)) for v in core)
    laughter = sum(bool(_LAUGH.search(v)) for v in core)
    questions = sum(bool(_QUESTION.fullmatch(v)) for v in core)
    notes = [f'峰内原始弹幕共{total}条，其中短问候/告别/打卡{greetings}条，'
             f'数字1或简短确认{checks}条，含笑声{laughter}条，问号反应{questions}条。']
    frequent = [f'「{v[:32]}」×{n}' for v, n in Counter(core).most_common(6) if n >= 2]
    if frequent:
        notes.append('峰内重复原文（按实际次数）' + '、'.join(frequent) + '。判断多数反应以原始计数为准，勿按摘录占比推断。')
    if greetings >= 5 and greetings * 2 > total:
        notes.append('问候或告别占多数。先剔除礼节性回应，再判断是否有独立事件。')
    if checks >= 5 and checks * 2 > total:
        if any(_TEST.search(v) for t, v in _timed_lines(transcript) if start - 25 <= t < end):
            notes.append('附近有测试或征集回应的台词，大量确认很可能是按要求配合。')
        else:
            notes.append('大量相同确认，核实是否为例行操作，也可能是在回答有内容的问题。')
    # 「哈哈哈」「？」被精选弹幕过滤，计数仍须保留。延迟比喻只能提示复听位置。
    voices = {}
    for t, v in nearby:
        if _VOICE.search(v) and not v.startswith(('感谢', '申请', '想听', '能不能')):
            voices.setdefault(v, t)
    if voices:
        # 优先峰内和稍晚的反应，避免把观众对前一次表演的评价套给本次。
        examples = sorted(voices, key=lambda v: (voices[v] < start, abs(voices[v] - start)))[:5]
        label = '声音相关观众留言（可能夸张，核对原声） ' if has_audio else '声音相关观众留言（可能夸张） '
        notes.append(label +
                     ' / '.join(f'{voices[v]:.2f}s {v[:48]}' for v in sorted(examples, key=voices.get)))
        if has_audio and len(voices) >= 2:
            notes.append(_SOUND_REVIEW)
    return '\n'.join(notes)
